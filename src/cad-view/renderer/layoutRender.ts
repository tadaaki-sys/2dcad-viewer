// レイアウト(Phase 24)の描画: 用紙(外形・印刷できる範囲)と、ビューポート(モデルを尺度で映し、枠で切り取る)。
// モデルの描画は、モデルのタブと同じ CanvasRenderer を、ビューポートごとに、枠の中だけで使う(画面に映る範囲だけを描く絞り込みも同じ)。
// paperCamera は、用紙の座標(mm)と画面の座標(px)の換算。
import { Camera } from "../../core/view/Camera";
import { PAPER_MARGIN, paperDimensions, viewportPaperBounds } from "../../core/layout/layoutRules";
import { frameRect } from "../../core/layout/paperContent";
import { lineWeightToScreenWidthPx } from "../../core/style/lineWeight";
import type { SpatialIndex } from "../../core/spatial/SpatialIndex";
import type { CadLayout, CadModel, CadViewport, Point2D } from "../../types/cad";
import type { PreviewShape } from "../../core/commands";
import { CanvasRenderer } from "./CanvasRenderer";

export type LayoutRenderParams = {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  layout: CadLayout;
  /** 用紙の座標(mm) → 画面(px) */
  paperCamera: Camera;
  model: CadModel | null;
  spatialIndex: SpatialIndex | null;
  /** 用紙の上に描くもの(表題欄。用紙の mm で置いた図形。Phase 26)。無ければ null */
  paper?: CadModel | null;
  /** モデルで表示中のレイヤー(ビューポートでは、さらに hiddenLayers を除く) */
  visibleLayerNames: ReadonlySet<string>;
  lockedLayerNames?: ReadonlySet<string>;
  /** 選んでいるビューポート(枠を太く描く)・中を操作しているビューポート(枠を強い色で描く) */
  selectedViewportId: string | null;
  activeViewportId: string | null;
  /** 中を操作している間の、まだ図面に入れていないビューポートの表示(移動・拡大縮小の途中) */
  liveViewport?: CadViewport | null;
  /** 作図中の仮表示(MVIEW の枠など。用紙の座標) */
  previewShapes?: readonly PreviewShape[];
};

const OUTSIDE_PAPER = "#3a3a3a";
const PAPER_FILL = "#000000";
const PAPER_EDGE = "#d0d0d0";
const MARGIN_LINE = "#6a6a6a";
const VIEWPORT_EDGE = "#9a9a9a";
const VIEWPORT_SELECTED = "#4fc3f7";
const VIEWPORT_ACTIVE = "#ffb300";
const PREVIEW = "#4fc3f7";
const FRAME_COLOR = "#ffffff";
/** 図枠を画面に描く太さ(1/100mm。印刷では、印刷スタイルの外形線の太さ) */
const FRAME_SCREEN_WEIGHT = 50;

/** ビューポートの中のモデルを、画面に写すカメラ(ビューポートの左上を原点とした、ビューポートの中の座標) */
export function viewportModelCamera(viewport: CadViewport, paperCamera: Camera): Camera {
  const camera = new Camera();
  camera.scale = paperCamera.scale / viewport.scale;
  const screenWidth = viewport.width * paperCamera.scale;
  const screenHeight = viewport.height * paperCamera.scale;
  camera.offsetX = screenWidth / 2 - viewport.viewCenter.x * camera.scale;
  camera.offsetY = screenHeight / 2 + viewport.viewCenter.y * camera.scale;
  return camera;
}

/** ビューポートの、画面の上の長方形(左上・幅・高さ。px) */
export function viewportScreenRect(viewport: CadViewport, paperCamera: Camera): { x: number; y: number; width: number; height: number } {
  const bounds = viewportPaperBounds(viewport);
  const topLeft = paperCamera.worldToScreen({ x: bounds.min.x, y: bounds.max.y });
  return { x: topLeft.x, y: topLeft.y, width: viewport.width * paperCamera.scale, height: viewport.height * paperCamera.scale };
}

const modelRenderer = new CanvasRenderer();
const NO_IDS: ReadonlySet<string> = new Set();

export function renderLayout(params: LayoutRenderParams): void {
  const { ctx, width, height, layout, paperCamera } = params;
  ctx.fillStyle = OUTSIDE_PAPER;
  ctx.fillRect(0, 0, width, height);

  // 用紙
  const paper = paperDimensions(layout.paper, layout.orientation);
  const corner = paperCamera.worldToScreen({ x: 0, y: paper.height });
  const paperWidthPx = paper.width * paperCamera.scale;
  const paperHeightPx = paper.height * paperCamera.scale;
  ctx.fillStyle = PAPER_FILL;
  ctx.fillRect(corner.x, corner.y, paperWidthPx, paperHeightPx);
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.strokeStyle = PAPER_EDGE;
  ctx.strokeRect(corner.x, corner.y, paperWidthPx, paperHeightPx);
  // 印刷できる範囲(余白の内側)
  const margin = PAPER_MARGIN * paperCamera.scale;
  ctx.strokeStyle = MARGIN_LINE;
  ctx.setLineDash([4, 4]);
  ctx.strokeRect(corner.x + margin, corner.y + margin, paperWidthPx - margin * 2, paperHeightPx - margin * 2);
  ctx.setLineDash([]);

  // ビューポート(配列の順。後ろほど上)
  for (const stored of layout.viewports) {
    const viewport = params.liveViewport !== undefined && params.liveViewport !== null && params.liveViewport.id === stored.id ? params.liveViewport : stored;
    const rect = viewportScreenRect(viewport, paperCamera);
    if (rect.x > width || rect.y > height || rect.x + rect.width < 0 || rect.y + rect.height < 0) continue;
    if (params.model !== null && rect.width >= 1 && rect.height >= 1) {
      const hidden = new Set(viewport.hiddenLayers);
      const visible = hidden.size === 0 ? params.visibleLayerNames : new Set([...params.visibleLayerNames].filter((name) => !hidden.has(name)));
      ctx.save();
      ctx.beginPath();
      ctx.rect(rect.x, rect.y, rect.width, rect.height);
      ctx.clip();
      ctx.translate(rect.x, rect.y);
      modelRenderer.render({
        ctx,
        viewportWidth: rect.width,
        viewportHeight: rect.height,
        model: params.model,
        camera: viewportModelCamera(viewport, paperCamera),
        visibleLayerNames: visible,
        selectedEntityIds: NO_IDS,
        dragSelectionBox: null,
        measurements: [],
        selectedMeasurementId: null,
        pendingMeasurementPoint: null,
        spatialIndex: params.spatialIndex,
        lockedLayerNames: params.lockedLayerNames,
      });
      ctx.restore();
    }
    const active = viewport.id === params.activeViewportId;
    const selected = viewport.id === params.selectedViewportId;
    ctx.strokeStyle = active ? VIEWPORT_ACTIVE : selected ? VIEWPORT_SELECTED : VIEWPORT_EDGE;
    ctx.lineWidth = active || selected ? 2 : 1;
    ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
    if (viewport.locked) drawLockMark(ctx, rect.x + rect.width - 14, rect.y + 4);
  }
  ctx.lineWidth = 1;

  // 図枠(Phase 26。用紙の大きさから決まる長方形。太線)
  if (layout.frame !== undefined) {
    const rect = frameRect(layout);
    const topLeft = paperCamera.worldToScreen({ x: rect.min.x, y: rect.max.y });
    ctx.strokeStyle = FRAME_COLOR;
    ctx.lineWidth = lineWeightToScreenWidthPx(FRAME_SCREEN_WEIGHT);
    ctx.strokeRect(topLeft.x, topLeft.y, (rect.max.x - rect.min.x) * paperCamera.scale, (rect.max.y - rect.min.y) * paperCamera.scale);
    ctx.lineWidth = 1;
  }
  // 表題欄(用紙の mm で置いたブロックの参照。モデルのレイヤーの表示とは関係なく描く)
  if (params.paper !== undefined && params.paper !== null) {
    modelRenderer.render({
      ctx,
      viewportWidth: width,
      viewportHeight: height,
      model: params.paper,
      camera: paperCamera,
      visibleLayerNames: new Set(params.paper.layers.map((layer) => layer.name)),
      selectedEntityIds: NO_IDS,
      dragSelectionBox: null,
      measurements: [],
      selectedMeasurementId: null,
      pendingMeasurementPoint: null,
      spatialIndex: null,
      keepBackground: true,
    });
    ctx.lineWidth = 1;
  }

  // 作図中の仮表示(用紙の座標)
  if (params.previewShapes !== undefined && params.previewShapes.length > 0) {
    ctx.strokeStyle = PREVIEW;
    ctx.setLineDash([6, 4]);
    for (const shape of params.previewShapes) {
      if (shape.kind !== "polyline" || shape.points.length < 2) continue;
      ctx.beginPath();
      shape.points.forEach((point: Point2D, i: number) => {
        const p = paperCamera.worldToScreen(point);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      if (shape.closed) ctx.closePath();
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
}

/** ロック中のビューポートの印(小さな錠前) */
function drawLockMark(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.save();
  ctx.strokeStyle = VIEWPORT_ACTIVE;
  ctx.fillStyle = VIEWPORT_ACTIVE;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x + 5, y + 5, 3, Math.PI, 0);
  ctx.stroke();
  ctx.fillRect(x + 1, y + 5, 8, 6);
  ctx.restore();
}
