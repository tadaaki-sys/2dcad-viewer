// レイアウトのタブ(Phase 24)の画面: 用紙と、ビューポート。モデルのタブの画面(CadCanvas)の上に重ねて表示する
// (CadCanvas は消さないので、モデルのタブに戻ると、元の表示のまま)。
//
// 操作:
//   - ホイール: 用紙の拡大縮小。中ボタン・Space+ドラッグ・用紙の何も無い所のドラッグ: 用紙の移動
//   - クリック: ビューポートを選ぶ(コマンドが点を待っているときは、用紙の座標の点を指示する)
//   - ビューポートのダブルクリック: ビューポートの中を操作する(ホイール: 尺度、ドラッグ: 映す範囲)。ロック中は入れない。
//     外のダブルクリック・Esc で戻る。中の操作は、ドラッグ1回・ホイールのひと続き(少し止まるまで)ごとに、Undo の1段階
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Camera } from "../core/view/Camera";
import { panViewport, paperDimensions, viewportAt, zoomViewportAt } from "../core/layout/layoutRules";
import { spatialIndexFor } from "../core/spatial/SpatialIndex";
import type { PreviewShape } from "../core/commands";
import type { CadLayer, CadLayout, CadModel, CadViewport, Point2D } from "../types/cad";
import { renderLayout } from "./renderer/layoutRender";

export type LayoutCanvasHandle = {
  /** まだ図面に入れていない、ビューポートの中の操作(ホイールのひと続き)を、図面に入れる(保存・Undo の前に呼ぶ) */
  flush: () => void;
  /** 用紙の全体を表示する */
  fitPaper: () => void;
};

type LayoutCanvasProps = {
  layout: CadLayout;
  model: CadModel | null;
  /** 用紙の上に描くもの(表題欄。Phase 26)。無ければ null */
  paper?: CadModel | null;
  layers: readonly CadLayer[];
  selectedViewportId: string | null;
  onSelectViewport: (id: string | null) => void;
  /**
   * ビューポートの中の操作(尺度・映す範囲)を、図面に入れる。操作のひと続きごとに1回。layout・base は、操作を始めたときのレイアウトの名前と、
   * 図面のビューポート(受け取る側は、図面のそのレイアウトに、いまも同じビューポートがあるときだけ入れる。別の図面・別のレイアウトに入れないため)
   */
  onViewportViewChange: (layout: string, base: CadViewport, view: { viewCenter: Point2D; scale: number }) => void;
  onMessage: (message: string) => void;
  pointPickEnabled: boolean;
  onPointPick: (paperPoint: Point2D, toleranceMm: number) => void;
  getPreview: (paperPoint: Point2D) => readonly PreviewShape[];
  previewRevision: number;
  onCursorMove?: (paperPoint: Point2D | null, screenPoint: Point2D | null) => void;
};

const WHEEL_ZOOM_INTENSITY = 0.0015;
/** ホイールが止まってから、ビューポートの中の操作を図面に入れるまで(ms) */
const WHEEL_COMMIT_DELAY = 400;
const CLICK_TOLERANCE_PX = 4;
const PICK_TOLERANCE_PX = 5;

/** まだ図面に入れていない、ビューポートの中の操作。layout・base は、操作を始めたときのレイアウトの名前と、図面のビューポート */
type Live = { layout: string; base: CadViewport; viewport: CadViewport };

export const LayoutCanvas = forwardRef<LayoutCanvasHandle, LayoutCanvasProps>(function LayoutCanvas(props, ref) {
  const { layout, model, layers, selectedViewportId } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cameraRef = useRef(new Camera());
  const sizeRef = useRef({ width: 0, height: 0 });
  const liveRef = useRef<Live | null>(null);
  const wheelTimerRef = useRef<number | null>(null);
  const cursorRef = useRef<Point2D | null>(null);
  const [activeViewportId, setActiveViewportId] = useState<string | null>(null);
  // 図面(Undo・パネル)で、中を操作しているビューポートが無くなった・ロックされたら、中の操作を終える
  const [seenLayout, setSeenLayout] = useState(layout);
  if (seenLayout !== layout) {
    setSeenLayout(layout);
    const viewport = activeViewportId === null ? undefined : layout.viewports.find((item) => item.id === activeViewportId);
    if (activeViewportId !== null && (viewport === undefined || viewport.locked)) setActiveViewportId(null);
  }
  // 別のビューポートを選んだら(パネル・クリック)、中の操作を終える(選んだものと、操作する先が食い違わないように)
  const [seenSelected, setSeenSelected] = useState(selectedViewportId);
  if (seenSelected !== selectedViewportId) {
    setSeenSelected(selectedViewportId);
    if (activeViewportId !== null && selectedViewportId !== activeViewportId) setActiveViewportId(null);
  }

  const visibleLayerNames = useMemo(() => new Set(layers.filter((layer) => layer.visible).map((layer) => layer.name)), [layers]);
  const lockedLayerNames = useMemo(() => new Set(layers.filter((layer) => layer.locked === true).map((layer) => layer.name)), [layers]);
  const spatialIndex = useMemo(() => (model === null ? null : spatialIndexFor(model)), [model]);

  // 描画と操作は、最新の props を ref から読む(イベントの登録をやり直さないため)
  const stateRef = useRef({ props, visibleLayerNames, lockedLayerNames, spatialIndex, activeViewportId });
  useLayoutEffect(() => {
    stateRef.current = { props, visibleLayerNames, lockedLayerNames, spatialIndex, activeViewportId };
  });

  const rafRef = useRef<number | null>(null);
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const { props: current, visibleLayerNames: visible, lockedLayerNames: locked, spatialIndex: index, activeViewportId: active } = stateRef.current;
    const cursor = cursorRef.current;
    renderLayout({
      ctx,
      width: sizeRef.current.width,
      height: sizeRef.current.height,
      layout: current.layout,
      paperCamera: cameraRef.current,
      model: current.model,
      paper: current.paper ?? null,
      spatialIndex: index,
      visibleLayerNames: visible,
      lockedLayerNames: locked,
      selectedViewportId: current.selectedViewportId,
      activeViewportId: active,
      liveViewport: liveRef.current?.viewport ?? null,
      previewShapes: current.pointPickEnabled && cursor !== null ? current.getPreview(cursor) : undefined,
    });
  }, []);
  const requestDraw = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      draw();
    });
  }, [draw]);

  const fitPaper = useCallback(() => {
    const { width, height } = sizeRef.current;
    if (width <= 0 || height <= 0) return;
    const paper = paperDimensions(stateRef.current.props.layout.paper, stateRef.current.props.layout.orientation);
    cameraRef.current.fit({ min: { x: 0, y: 0 }, max: { x: paper.width, y: paper.height } }, width, height);
    requestDraw();
  }, [requestDraw]);

  /** ビューポートの中の操作を、図面に入れる */
  const flush = useCallback(() => {
    if (wheelTimerRef.current !== null) {
      window.clearTimeout(wheelTimerRef.current);
      wheelTimerRef.current = null;
    }
    const live = liveRef.current;
    liveRef.current = null;
    if (live === null) return;
    const { viewport, base } = live;
    if (viewport.scale === base.scale && viewport.viewCenter.x === base.viewCenter.x && viewport.viewCenter.y === base.viewCenter.y) return;
    stateRef.current.props.onViewportViewChange(live.layout, base, { viewCenter: viewport.viewCenter, scale: viewport.scale });
  }, []);

  useImperativeHandle(ref, () => ({ flush, fitPaper }), [flush, fitPaper]);

  // 大きさ: 入れ物に合わせる
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    let first = true;
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const { clientWidth, clientHeight } = container;
      canvas.width = clientWidth * dpr;
      canvas.height = clientHeight * dpr;
      canvas.style.width = `${clientWidth}px`;
      canvas.style.height = `${clientHeight}px`;
      canvas.getContext("2d")?.setTransform(dpr, 0, 0, dpr, 0, 0);
      sizeRef.current = { width: clientWidth, height: clientHeight };
      if (first && clientWidth > 0 && clientHeight > 0) {
        first = false;
        fitPaper();
      }
      draw();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    return () => observer.disconnect();
  }, [draw, fitPaper]);

  // レイアウト・用紙が変わったら、用紙の全体を表示する
  useEffect(() => {
    fitPaper();
  }, [layout.name, layout.paper, layout.orientation, fitPaper]);

  // 図面(Undo など)で、操作中のビューポートが変わった・無くなったら、まだ図面に入れていない途中の操作は捨てる
  useEffect(() => {
    const live = liveRef.current;
    if (live !== null && !layout.viewports.includes(live.base)) liveRef.current = null;
  }, [layout]);

  // 終わるとき・別のレイアウトに移るときに、途中の操作を図面に入れる
  useEffect(() => () => flush(), [flush, layout.name]);

  useEffect(() => {
    requestDraw();
  }, [requestDraw, layout, model, props.paper, visibleLayerNames, selectedViewportId, activeViewportId, props.previewRevision, props.pointPickEnabled]);

  // マウス・キーボード
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const camera = cameraRef.current;
    const relative = (event: MouseEvent): Point2D => {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    /** 操作中のビューポート(まだ図面に入れていない操作を含む) */
    const activeViewport = (): CadViewport | null => {
      const { props: current, activeViewportId: active } = stateRef.current;
      if (active === null) return null;
      if (liveRef.current !== null && liveRef.current.viewport.id === active) return liveRef.current.viewport;
      return current.layout.viewports.find((viewport) => viewport.id === active) ?? null;
    };
    const setLive = (next: CadViewport) => {
      const { layout } = stateRef.current.props;
      const stored = layout.viewports.find((viewport) => viewport.id === next.id);
      if (stored === undefined) return;
      const previous = liveRef.current;
      liveRef.current = previous !== null && previous.base.id === next.id ? { ...previous, viewport: next } : { layout: layout.name, base: stored, viewport: next };
      requestDraw();
    };
    const insideViewport = (viewport: CadViewport, paper: Point2D): boolean =>
      Math.abs(paper.x - viewport.center.x) <= viewport.width / 2 && Math.abs(paper.y - viewport.center.y) <= viewport.height / 2;

    function handleWheel(event: WheelEvent) {
      event.preventDefault();
      const screen = relative(event);
      const paper = camera.screenToWorld(screen);
      const factor = Math.exp(-event.deltaY * WHEEL_ZOOM_INTENSITY);
      const viewport = activeViewport();
      if (viewport !== null && insideViewport(viewport, paper)) {
        // 用紙の拡大縮小と同じ向き(奥へ回すと拡大 = 尺度の値が小さくなる)
        setLive(zoomViewportAt(viewport, paper, 1 / factor));
        if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current);
        wheelTimerRef.current = window.setTimeout(commitWheel, WHEEL_COMMIT_DELAY);
        return;
      }
      camera.zoomAt(screen, factor);
      requestDraw();
    }

    type Drag = { kind: "paper" | "viewport"; last: Point2D; start: Point2D; moved: boolean; button: number };
    let drag: Drag | null = null;
    let spaceHeld = false;

    /** ホイールが止まったら、図面に入れる(ドラッグの途中なら、ドラッグが終わってから。1回のドラッグを2つの段階に分けないため) */
    function commitWheel() {
      if (drag !== null) {
        wheelTimerRef.current = window.setTimeout(commitWheel, WHEEL_COMMIT_DELAY);
        return;
      }
      wheelTimerRef.current = null;
      flush();
    }

    function handleMouseDown(event: MouseEvent) {
      if (event.button !== 0 && event.button !== 1) return;
      const screen = relative(event);
      const paper = camera.screenToWorld(screen);
      const viewport = activeViewport();
      const inActive = viewport !== null && insideViewport(viewport, paper);
      if (event.button === 1 || spaceHeld) {
        event.preventDefault();
        drag = { kind: "paper", last: screen, start: screen, moved: false, button: event.button };
      } else if (inActive && !stateRef.current.props.pointPickEnabled) {
        // 前のホイールの操作は、ここで図面に入れる(ドラッグは、別の Undo の段階にする)
        flush();
        drag = { kind: "viewport", last: screen, start: screen, moved: false, button: 0 };
      } else {
        // 左ボタン: 動かなければクリック、用紙の上を動かせば用紙の移動
        drag = { kind: "paper", last: screen, start: screen, moved: false, button: 0 };
      }
    }

    function handleMouseMove(event: MouseEvent) {
      // ドラッグの途中でなければ、キャンバスの上の動きだけを見る(パネルの上などでマウスを動かすたびに、描き直さない)
      if (drag === null && event.target !== canvas) return;
      const screen = relative(event);
      const paper = camera.screenToWorld(screen);
      cursorRef.current = paper;
      stateRef.current.props.onCursorMove?.(paper, screen);
      let changed = false;
      if (drag !== null) {
        const dx = screen.x - drag.last.x;
        const dy = screen.y - drag.last.y;
        if (!drag.moved && Math.hypot(screen.x - drag.start.x, screen.y - drag.start.y) > CLICK_TOLERANCE_PX) drag.moved = true;
        // 点を待っているときは、左ボタンのドラッグで用紙を動かさない(クリックの指示を、少しのぶれで失わない)
        const pointMode = drag.button === 0 && !spaceHeld && stateRef.current.props.pointPickEnabled;
        if (drag.moved && !pointMode) {
          changed = true;
          if (drag.kind === "paper") camera.pan(dx, dy);
          else {
            const viewport = activeViewport();
            if (viewport !== null) {
              // 画面の動き(px) → 用紙(mm)。モデルは、カーソルと一緒に動く(画面の y は下向き)
              setLive(panViewport(viewport, dx / camera.scale, -dy / camera.scale));
            }
          }
          drag.last = screen;
        }
      }
      // 描き直すのは、動かしたときと、点の指示の仮の形(カーソルについて動く)を出すときだけ
      if (changed || stateRef.current.props.pointPickEnabled) requestDraw();
    }

    function handleMouseUp(event: MouseEvent) {
      const current = drag;
      drag = null;
      if (current === null) return;
      if (current.kind === "viewport" && current.moved) {
        flush();
        return;
      }
      if (current.moved || current.button !== 0 || spaceHeld) return;
      const paper = camera.screenToWorld(relative(event));
      const { props: latest } = stateRef.current;
      if (latest.pointPickEnabled) {
        latest.onPointPick(paper, PICK_TOLERANCE_PX / camera.scale);
        return;
      }
      const hit = viewportAt(latest.layout, paper, PICK_TOLERANCE_PX / camera.scale);
      // 中を操作しているビューポートの外を選んだら、中の操作を終える
      const active = stateRef.current.activeViewportId;
      if (active !== null && hit?.id !== active) {
        flush();
        setActiveViewportId(null);
      }
      latest.onSelectViewport(hit?.id ?? null);
    }

    function handleDoubleClick(event: MouseEvent) {
      const { props: latest, activeViewportId: active } = stateRef.current;
      if (latest.pointPickEnabled) return;
      const paper = camera.screenToWorld(relative(event));
      const hit = viewportAt(latest.layout, paper, PICK_TOLERANCE_PX / camera.scale);
      if (hit === undefined || (active !== null && hit.id !== active)) {
        if (active !== null) {
          flush();
          setActiveViewportId(null);
        }
        return;
      }
      if (hit.id === active) return;
      if (hit.locked) {
        latest.onMessage(`ビューポート ${hit.id} はロックされています(中の尺度・映す範囲は変えられません。ロックを解除してから操作してください)`);
        return;
      }
      flush();
      latest.onSelectViewport(hit.id);
      setActiveViewportId(hit.id);
    }

    function handleMouseLeave() {
      cursorRef.current = null;
      stateRef.current.props.onCursorMove?.(null, null);
      requestDraw();
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.code === "Space" && !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLTextAreaElement)) spaceHeld = true;
      if (event.key === "Escape" && stateRef.current.activeViewportId !== null) {
        flush();
        setActiveViewportId(null);
      }
    }
    function handleKeyUp(event: KeyboardEvent) {
      if (event.code === "Space") spaceHeld = false;
    }

    canvas.addEventListener("wheel", handleWheel, { passive: false });
    canvas.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    canvas.addEventListener("dblclick", handleDoubleClick);
    canvas.addEventListener("mouseleave", handleMouseLeave);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      canvas.removeEventListener("wheel", handleWheel);
      canvas.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      canvas.removeEventListener("dblclick", handleDoubleClick);
      canvas.removeEventListener("mouseleave", handleMouseLeave);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, [flush, requestDraw]);

  useEffect(
    () => () => {
      // 予約を消したら、印も消す(開発時の StrictMode は、効果を1回やり直すので、印が残ると、二度と描かれない)
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    },
    [],
  );

  return (
    <div className="layout-canvas" ref={containerRef} data-testid="layout-canvas">
      <canvas ref={canvasRef} className="layout-canvas__canvas" data-testid="layout-canvas-element" />
      {activeViewportId !== null && (
        <div className="layout-canvas__banner" role="status" data-testid="viewport-active-banner">
          ビューポート {activeViewportId} の中を操作中(ホイール: 拡大縮小、ドラッグ: 移動)。外をダブルクリックするか Esc で戻ります
        </div>
      )}
    </div>
  );
});
