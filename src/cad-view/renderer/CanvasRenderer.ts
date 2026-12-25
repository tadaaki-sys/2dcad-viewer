import type { CadDimension, CadEntity, CadInsert, CadLayer, CadPoint, CadPointStyle, CadText, LineDash, Measurement, Point2D } from "../../types/cad";
import { dimensionTextEntity, layoutDimension } from "../../core/dimension/dimensionGeometry";
import type { DimensionLayout } from "../../core/dimension/dimensionGeometry";
import { computeMeasurementDistances } from "../../core/measurement/Measurement";
import { formatMm } from "../../utils/format";
import { normalizeArcSpan, pointOnEllipse } from "../../core/geometry/geometry";
import { lineWeightToScreenWidthPx } from "../../core/style/lineWeight";
import type { Camera } from "../../core/view/Camera";
import type { PreviewShape } from "../../core/commands";
import type { DragSelectionBox, OverlayLine, Renderer, RenderParams } from "./Renderer";
import { drawGrid, drawSnapMarker } from "./snapMarker";
import { drawGrips } from "./gripRender";
import { drawTracking } from "./trackingRender";
import { layoutTextLines, TEXT_LINE_HEIGHT_FACTOR } from "../../core/text/textLayout";
import { cssFontFamily } from "../../core/text/textStyle";
import { BOUNDS_STRIDE } from "../../core/spatial/entityBounds";
import { isLockedXref, visibleLeaves } from "../../core/block/blockGeometry";
import type { DiffGhost } from "../../core/diff/diffMarks";
import type { ConstraintMark } from "../../core/constraint/constraintMarks";

const LINE_WIDTH_PX = 1;
const HIGHLIGHT_LINE_WIDTH_PX = 2.5;
const HIGHLIGHT_COLOR = "#ffff00";
const WINDOW_BOX_COLOR = "#4a90e2";
const CROSSING_BOX_COLOR = "#50c878";
const MEASUREMENT_COLOR = "#ff8c00";
/** 参照が切れた連動寸法の色(警告) */
const BROKEN_REFERENCE_COLOR = "#ff3b30";
const MEASUREMENT_MARKER_RADIUS_PX = 4;
const PREVIEW_COLOR = "#ffffff";
const MEASUREMENT_FONT = "11px sans-serif";

// 画面上でこれより小さいフォントサイズになったTEXTは、視認できず描画コストだけかかるため省略する
const MIN_TEXT_RENDER_PX = 3;

// 画面上の大きさ(縦横とも)がこれ未満の図形は、ほとんど見えず描画コストだけかかるため描画しない
const MIN_ENTITY_SCREEN_SIZE_PX = 0.5;

// 破線の1周期(線+空き)が画面上でこれより短いと、縮小表示では点の集まりにしか見えず描画も重いので実線で描く
const MIN_DASH_PERIOD_PX = 4;
// 長さ0の「点」は、画面上でこの長さの短い線として描く
const DOT_LENGTH_PX = 1;

type StrokeBatch = { color: string; screenDash: number[] | null; widthPx: number; path: Path2D };

/** 描くときの図形(ブロックの参照は、中身へ展開してから描くので、ここには来ない) */
type DrawnEntity = Exclude<CadEntity, CadInsert>;

/** 図形の線幅(px)。太線の指定が無ければ標準の1px */
function strokeWidthOf(entity: Exclude<DrawnEntity, CadText | CadDimension>): number {
  return entity.lineWeight === undefined ? LINE_WIDTH_PX : lineWeightToScreenWidthPx(entity.lineWeight);
}

/** ワールド座標の破線パターンを、現在の拡大率での画面上のpx長へ換算する。実線扱いにする場合はnull */
function toScreenDashPattern(dash: LineDash, k: number): number[] | null {
  let period = 0;
  for (const value of dash.pattern) period += value;
  if (period * k < MIN_DASH_PERIOD_PX) return null;
  return dash.pattern.map((value, index) => (index % 2 === 0 && value === 0 ? DOT_LENGTH_PX : value * k));
}

// ズーム倍率に応じた楕円の分割数(画面上で1segmentがおおよそこのpx幅に収まるようにする)。円/弧はブラウザ標準のarcで描く。
const ARC_SEGMENT_TARGET_PX = 3;
const MIN_ARC_SEGMENTS_PER_FULL_CIRCLE = 12;
const MAX_ARC_SEGMENTS_PER_FULL_CIRCLE = 128;

function computeAdaptiveSegmentCount(radiusWorld: number, spanRadians: number, scale: number): number {
  const screenRadius = Math.abs(radiusWorld * scale);
  const fullCircleSegments = Math.min(
    MAX_ARC_SEGMENTS_PER_FULL_CIRCLE,
    Math.max(MIN_ARC_SEGMENTS_PER_FULL_CIRCLE, Math.ceil((2 * Math.PI * screenRadius) / ARC_SEGMENT_TARGET_PX)),
  );
  const fraction = Math.min(1, spanRadians / (Math.PI * 2));
  return Math.max(2, Math.round(fullCircleSegments * fraction));
}

// 以下のパス構築関数は、ワールド→スクリーン変換(Y反転)を数値のまま展開して書く。
// 点ごとにオブジェクトを作ると、数十万点の描画でGCが支配的になるため。
//   screenX = worldX * k + ox,  screenY = oy - worldY * k

function appendPolyline(
  path: CanvasPath,
  vertices: readonly Point2D[],
  closed: boolean,
  k: number,
  ox: number,
  oy: number,
): void {
  for (let i = 0; i < vertices.length; i++) {
    const x = vertices[i].x * k + ox;
    const y = oy - vertices[i].y * k;
    if (i === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  }
  if (closed) path.closePath();
}

function appendEllipse(
  path: CanvasPath,
  entity: Extract<CadEntity, { type: "ELLIPSE" }>,
  k: number,
  ox: number,
  oy: number,
): void {
  const span = normalizeArcSpan(entity.startParam, entity.endParam);
  const segmentCount = computeAdaptiveSegmentCount(Math.max(entity.majorRadius, entity.minorRadius), span, k);
  for (let i = 0; i <= segmentCount; i++) {
    const p = pointOnEllipse(
      entity.center,
      entity.majorRadius,
      entity.minorRadius,
      entity.rotation,
      entity.startParam + (span * i) / segmentCount,
    );
    const x = p.x * k + ox;
    const y = oy - p.y * k;
    if (i === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  }
}

// 点(POINT)の表示。大きさが指定されていない場合の、画面上の記号の大きさ(半径、px)と、点(PDMODE 0)の大きさ
const POINT_DEFAULT_HALF_SIZE_PX = 4;
const POINT_MIN_HALF_SIZE_PX = 2;
const POINT_MAX_HALF_SIZE_PX = 200;
const POINT_DOT_HALF_SIZE_PX = 1;
const POINT_HIGHLIGHT_HALF_SIZE_PX = 6;

const DEFAULT_POINT_STYLE: CadPointStyle = { mode: 0, size: 0 };

/** 記号の半径(px)。$PDSIZEが正なら図面上の大きさ(拡大に追従)、0以下なら画面上で一定 */
function pointHalfSizePx(style: CadPointStyle, k: number): number {
  if (!(style.size > 0)) return POINT_DEFAULT_HALF_SIZE_PX;
  return Math.min(POINT_MAX_HALF_SIZE_PX, Math.max(POINT_MIN_HALF_SIZE_PX, (style.size * k) / 2));
}

/** 点を表示しない設定か($PDMODEが1で、円・四角の重ね描きも無い場合) */
function isPointHidden(style: CadPointStyle): boolean {
  return style.mode === 1;
}

/**
 * 点1つの記号を、画面座標(x, y)にstrokePath(線)とfillPath(塗りつぶし)へ追加する。
 * $PDMODE: 0=点、1=なし、2=+、3=×、4=上向きの縦線。32を足すと円、64を足すと四角が重なる。
 */
function appendPointMarker(strokePath: Path2D, fillPath: Path2D, x: number, y: number, mode: number, half: number): void {
  const shape = mode % 32;
  if (shape === 0) {
    fillPath.rect(x - POINT_DOT_HALF_SIZE_PX, y - POINT_DOT_HALF_SIZE_PX, POINT_DOT_HALF_SIZE_PX * 2, POINT_DOT_HALF_SIZE_PX * 2);
  } else if (shape === 2) {
    strokePath.moveTo(x - half, y);
    strokePath.lineTo(x + half, y);
    strokePath.moveTo(x, y - half);
    strokePath.lineTo(x, y + half);
  } else if (shape === 3) {
    strokePath.moveTo(x - half, y - half);
    strokePath.lineTo(x + half, y + half);
    strokePath.moveTo(x - half, y + half);
    strokePath.lineTo(x + half, y - half);
  } else if (shape === 4) {
    strokePath.moveTo(x, y);
    strokePath.lineTo(x, y - half);
  }
  if (mode & 32) {
    strokePath.moveTo(x + half, y);
    strokePath.arc(x, y, half, 0, Math.PI * 2);
  }
  if (mode & 64) strokePath.rect(x - half, y - half, half * 2, half * 2);
}

/** 図形1つ分のパスをpath(CanvasRenderingContext2DまたはPath2D)へ追加する */
function appendEntity(path: CanvasPath, entity: Exclude<DrawnEntity, CadText | CadDimension>, k: number, ox: number, oy: number): void {
  switch (entity.type) {
    case "LINE":
      path.moveTo(entity.start.x * k + ox, oy - entity.start.y * k);
      path.lineTo(entity.end.x * k + ox, oy - entity.end.y * k);
      return;
    case "CIRCLE": {
      const x = entity.center.x * k + ox;
      const y = oy - entity.center.y * k;
      const r = entity.radius * k;
      path.moveTo(x + r, y);
      path.arc(x, y, r, 0, Math.PI * 2);
      return;
    }
    case "ARC": {
      const x = entity.center.x * k + ox;
      const y = oy - entity.center.y * k;
      const r = entity.radius * k;
      const span = normalizeArcSpan(entity.startAngle, entity.endAngle);
      // Y軸が反転しているため、ワールドのCCW(角度増加)はcanvasの角度では符号が逆で、反時計回り指定になる
      path.moveTo(x + r * Math.cos(entity.startAngle), y - r * Math.sin(entity.startAngle));
      path.arc(x, y, r, -entity.startAngle, -(entity.startAngle + span), true);
      return;
    }
    case "ELLIPSE":
      appendEllipse(path, entity, k, ox, oy);
      return;
    case "SPLINE":
      appendPolyline(path, entity.points, entity.closed, k, ox, oy);
      return;
    case "LWPOLYLINE":
    case "POLYLINE":
      appendPolyline(path, entity.vertices, entity.closed, k, ox, oy);
      return;
  }
}

/** 選択ハイライトなど、図形を個別にctxへ描くためのパス作成 */
function traceEntityPath(ctx: CanvasRenderingContext2D, camera: Camera, entity: Exclude<DrawnEntity, CadText | CadDimension>): void {
  ctx.beginPath();
  appendEntity(ctx, entity, camera.scale, camera.offsetX, camera.offsetY);
}

/** ワールド座標系(Y-up)の位置・回転をスクリーン座標系(Y-down)へ変換してTEXT/MTEXTを描画する */
function drawTextEntity(ctx: CanvasRenderingContext2D, camera: Camera, entity: CadText, color: string): void {
  const fontSizePx = entity.height * camera.scale;
  if (!(fontSizePx >= MIN_TEXT_RENDER_PX)) return;

  const screenPosition = camera.worldToScreen(entity.position);
  // 行の分け方は、選択範囲の計算と同じ関数(MTEXT の枠の幅で折り返す)
  const lines = layoutTextLines(entity);
  const lineHeightPx = fontSizePx * TEXT_LINE_HEIGHT_FACTOR;

  ctx.save();
  ctx.translate(screenPosition.x, screenPosition.y);
  // worldToScreenはY軸を反転するため、ワールドでのCCW回転(entity.rotation)はスクリーン上では逆向きになる
  ctx.rotate(-entity.rotation);
  // 幅係数は文字の進行方向(回転後のX方向)だけを伸縮する。基準点は原点なので配置は変わらない
  if (entity.widthFactor !== undefined && entity.widthFactor !== 1) ctx.scale(entity.widthFactor, 1);
  ctx.fillStyle = color;
  ctx.font = `${entity.italic === true ? "italic " : ""}${fontSizePx}px ${cssFontFamily(entity.fontFamily)}`;
  ctx.textAlign = entity.horizontalAlign;

  if (entity.verticalAlign === "baseline") {
    ctx.textBaseline = "alphabetic";
    lines.forEach((line, index) => ctx.fillText(line, 0, index * lineHeightPx));
  } else {
    ctx.textBaseline = "top";
    const blockHeightPx = lineHeightPx * lines.length;
    const startY =
      entity.verticalAlign === "top" ? 0 : entity.verticalAlign === "middle" ? -blockHeightPx / 2 : -blockHeightPx;
    lines.forEach((line, index) => ctx.fillText(line, 0, startY + index * lineHeightPx));
  }

  ctx.restore();
}

// 寸法の形は、図形が変わらない限り同じなので、図形ごとに覚えておく(図形は、変更のたびに新しいオブジェクトになる)
const dimensionLayoutCache = new WeakMap<CadDimension, DimensionLayout | null>();

function layoutOf(entity: CadDimension): DimensionLayout | null {
  let layout = dimensionLayoutCache.get(entity);
  if (layout === undefined) {
    layout = layoutDimension(entity);
    dimensionLayoutCache.set(entity, layout);
  }
  return layout;
}

type DimensionBatch = { color: string; screenDash: number[] | null; lines: Path2D; arrows: Path2D };

/**
 * 寸法を描く。線(寸法線・補助線・弧)は、色と線種ごとにまとめて、矢印は塗りつぶして、数値は文字として描く。
 * colorOverride を渡すと、その色で(選択のハイライトとして)描く。
 */
function drawDimensions(ctx: CanvasRenderingContext2D, camera: Camera, dimensions: readonly CadDimension[], colorOverride?: string): void {
  const k = camera.scale;
  const ox = camera.offsetX;
  const oy = camera.offsetY;
  const batches = new Map<string, DimensionBatch>();
  const texts: Array<{ text: CadText; color: string }> = [];
  const dashByKey = new Map<string, number[] | null>();
  for (const entity of dimensions) {
    const layout = layoutOf(entity);
    if (layout === null) continue;
    // 参照が切れた寸法(Broken Reference)は、警告として、赤で描く(選択のハイライトの色が、優先)
    const color = colorOverride ?? (entity.refs?.some((ref) => ref.broken === true) ? BROKEN_REFERENCE_COLOR : entity.color);
    let screenDash: number[] | null = null;
    if (entity.lineDash && colorOverride === undefined) {
      if (!dashByKey.has(entity.lineDash.key)) dashByKey.set(entity.lineDash.key, toScreenDashPattern(entity.lineDash, k));
      screenDash = dashByKey.get(entity.lineDash.key) ?? null;
    }
    const key = `${color}|${screenDash === null ? "" : (entity.lineDash as LineDash).key}`;
    let batch = batches.get(key);
    if (!batch) {
      batch = { color, screenDash, lines: new Path2D(), arrows: new Path2D() };
      batches.set(key, batch);
    }
    for (const [a, b] of layout.segments) {
      batch.lines.moveTo(a.x * k + ox, oy - a.y * k);
      batch.lines.lineTo(b.x * k + ox, oy - b.y * k);
    }
    if (layout.arc !== null) {
      const { center, radius, startAngle, sweep } = layout.arc;
      const x = center.x * k + ox;
      const y = oy - center.y * k;
      const r = radius * k;
      batch.lines.moveTo(x + r * Math.cos(startAngle), y - r * Math.sin(startAngle));
      batch.lines.arc(x, y, r, -startAngle, -(startAngle + sweep), true);
    }
    for (const [p, q, s] of layout.arrows) {
      batch.arrows.moveTo(p.x * k + ox, oy - p.y * k);
      batch.arrows.lineTo(q.x * k + ox, oy - q.y * k);
      batch.arrows.lineTo(s.x * k + ox, oy - s.y * k);
      batch.arrows.closePath();
    }
    texts.push({ text: dimensionTextEntity(entity, layout), color });
  }
  ctx.save();
  ctx.lineWidth = colorOverride === undefined ? LINE_WIDTH_PX : HIGHLIGHT_LINE_WIDTH_PX;
  for (const key of Array.from(batches.keys()).sort()) {
    const batch = batches.get(key) as DimensionBatch;
    ctx.strokeStyle = batch.color;
    ctx.fillStyle = batch.color;
    ctx.setLineDash(batch.screenDash ?? []);
    ctx.stroke(batch.lines);
    // 矢印は、線種に関わらず、実線で塗りつぶす
    ctx.setLineDash([]);
    ctx.fill(batch.arrows);
    ctx.stroke(batch.arrows);
  }
  ctx.restore();
  for (const { text, color } of texts) drawTextEntity(ctx, camera, text, color);
}

/** 点を色ごとにまとめて描く(点の数だけstrokeすると、点が多い図面で遅くなるため) */
function drawPoints(ctx: CanvasRenderingContext2D, camera: Camera, points: readonly CadPoint[], style: CadPointStyle): void {
  const k = camera.scale;
  const half = pointHalfSizePx(style, k);
  const byColor = new Map<string, { stroke: Path2D; fill: Path2D }>();
  for (const point of points) {
    let paths = byColor.get(point.color);
    if (!paths) {
      paths = { stroke: new Path2D(), fill: new Path2D() };
      byColor.set(point.color, paths);
    }
    appendPointMarker(paths.stroke, paths.fill, point.position.x * k + camera.offsetX, camera.offsetY - point.position.y * k, style.mode, half);
  }
  ctx.lineWidth = LINE_WIDTH_PX;
  ctx.setLineDash([]);
  for (const color of Array.from(byColor.keys()).sort()) {
    const paths = byColor.get(color) as { stroke: Path2D; fill: Path2D };
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.stroke(paths.stroke);
    ctx.fill(paths.fill);
  }
}

function drawDragSelectionBox(ctx: CanvasRenderingContext2D, box: DragSelectionBox): void {
  const { screenMin, screenMax, mode } = box;
  const width = screenMax.x - screenMin.x;
  const height = screenMax.y - screenMin.y;
  const color = mode === "window" ? WINDOW_BOX_COLOR : CROSSING_BOX_COLOR;

  ctx.save();
  ctx.fillStyle = `${color}26`; // ~15% alpha
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.setLineDash(mode === "window" ? [] : [4, 3]);
  ctx.fillRect(screenMin.x, screenMin.y, width, height);
  ctx.strokeRect(screenMin.x, screenMin.y, width, height);
  ctx.restore();
}

function drawMeasurementMarker(ctx: CanvasRenderingContext2D, screenPoint: Point2D): void {
  const r = MEASUREMENT_MARKER_RADIUS_PX;
  ctx.beginPath();
  ctx.moveTo(screenPoint.x - r, screenPoint.y);
  ctx.lineTo(screenPoint.x + r, screenPoint.y);
  ctx.moveTo(screenPoint.x, screenPoint.y - r);
  ctx.lineTo(screenPoint.x, screenPoint.y + r);
  ctx.stroke();
}

/** 作図中のゴム紐。白い破線で、図面の線と区別できるようにする */
/** ゴム紐の円・円弧。円弧は、図面の円弧(ARC)と同じ向き(Y軸が反転しているため、角度の符号が逆)で描く */
function drawPreviewRound(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  shape: Extract<PreviewShape, { kind: "circle" | "arc" }>,
): void {
  const center = camera.worldToScreen(shape.center);
  const radius = shape.radius * camera.scale;
  if (!Number.isFinite(center.x + center.y + radius) || radius <= 0) return;
  ctx.beginPath();
  if (shape.kind === "circle") {
    ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
  } else {
    const span = normalizeArcSpan(shape.startAngle, shape.endAngle);
    ctx.moveTo(center.x + radius * Math.cos(shape.startAngle), center.y - radius * Math.sin(shape.startAngle));
    ctx.arc(center.x, center.y, radius, -shape.startAngle, -(shape.startAngle + span), true);
  }
  ctx.stroke();
}

/** 表示専用の補助線(機械の投影基準線。Phase 28b): 細い破線。図面のデータではなく、印刷にも出ない */
function drawOverlayLines(ctx: CanvasRenderingContext2D, camera: Camera, lines: readonly OverlayLine[]): void {
  ctx.save();
  ctx.strokeStyle = "#5fb3ff";
  ctx.lineWidth = 1;
  ctx.setLineDash([10, 5]);
  ctx.beginPath();
  for (const line of lines) {
    const a = camera.worldToScreen(line.a);
    const b = camera.worldToScreen(line.b);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawPreviewShapes(ctx: CanvasRenderingContext2D, camera: Camera, shapes: readonly PreviewShape[]): void {
  ctx.save();
  ctx.strokeStyle = PREVIEW_COLOR;
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 4]);
  for (const shape of shapes) {
    if (shape.kind === "circle" || shape.kind === "arc") {
      drawPreviewRound(ctx, camera, shape);
      continue;
    }
    if (shape.points.length < 2) continue;
    ctx.beginPath();
    shape.points.forEach((point, index) => {
      const screen = camera.worldToScreen(point);
      if (index === 0) ctx.moveTo(screen.x, screen.y);
      else ctx.lineTo(screen.x, screen.y);
    });
    if (shape.closed) ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}

function drawMeasurementLabel(ctx: CanvasRenderingContext2D, screenPoint: Point2D, text: string): void {
  ctx.fillText(text, screenPoint.x + 4, screenPoint.y - 4);
}

function midpoint(a: Point2D, b: Point2D): Point2D {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function drawMeasurement(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  measurement: Measurement,
  isSelected: boolean,
): void {
  const { pointA, pointB } = measurement;
  const distances = computeMeasurementDistances(pointA, pointB);
  const screenA = camera.worldToScreen(pointA);
  const screenB = camera.worldToScreen(pointB);
  const screenCorner = camera.worldToScreen({ x: pointB.x, y: pointA.y });

  ctx.save();
  ctx.strokeStyle = MEASUREMENT_COLOR;
  ctx.fillStyle = MEASUREMENT_COLOR;
  ctx.font = MEASUREMENT_FONT;
  ctx.lineWidth = isSelected ? HIGHLIGHT_LINE_WIDTH_PX : LINE_WIDTH_PX;

  // 水平・垂直の補助線(破線)
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(screenA.x, screenA.y);
  ctx.lineTo(screenCorner.x, screenCorner.y);
  ctx.moveTo(screenCorner.x, screenCorner.y);
  ctx.lineTo(screenB.x, screenB.y);
  ctx.stroke();
  ctx.setLineDash([]);

  // 直線距離(実線)
  ctx.beginPath();
  ctx.moveTo(screenA.x, screenA.y);
  ctx.lineTo(screenB.x, screenB.y);
  ctx.stroke();

  drawMeasurementMarker(ctx, screenA);
  drawMeasurementMarker(ctx, screenB);

  drawMeasurementLabel(ctx, midpoint(screenA, screenCorner), formatMm(distances.horizontal));
  drawMeasurementLabel(ctx, midpoint(screenCorner, screenB), formatMm(distances.vertical));
  drawMeasurementLabel(ctx, midpoint(screenA, screenB), formatMm(distances.direct));

  ctx.restore();
}

/** ロックされたレイヤーの図形の色: 背景(黒)へ半分寄せる(AutoCAD の既定のロックの薄さ 50% と同じ) */
export function fadeColor(color: string): string {
  const match = /^#([0-9a-fA-F]{6})$/.exec(color);
  if (match === null) return color;
  const value = parseInt(match[1], 16);
  const half = (shift: number) => Math.round(((value >> shift) & 0xff) / 2);
  return `#${((half(16) << 16) | (half(8) << 8) | half(0)).toString(16).padStart(6, "0")}`;
}

const fadedCache = new WeakMap<CadEntity, CadEntity>();

/** 色だけを薄くした図形の写し(同じ図形には、同じ写しを使う。寸法の形の計算の結果を、使い回せるように) */
function fadedCopy(entity: CadEntity): CadEntity {
  let copy = fadedCache.get(entity);
  if (copy === undefined) {
    copy = { ...entity, color: fadeColor(entity.color) } as CadEntity;
    fadedCache.set(entity, copy);
  }
  return copy;
}

/**
 * 図形を、強調の色で描き直す(選択のハイライト。図面差分の印。Phase 33 で、選択の描き方を関数にした)。
 * 線は、元より少し太く。文字・寸法は、その色で。点は、記号と、見つけやすい四角
 */
function drawHighlightedEntities(ctx: CanvasRenderingContext2D, camera: Camera, entities: readonly DrawnEntity[], color: string, pointStyle: CadPointStyle, k: number): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = HIGHLIGHT_LINE_WIDTH_PX;
  for (const entity of entities) {
    if (entity.type === "TEXT") {
      drawTextEntity(ctx, camera, entity, color);
      continue;
    }
    if (entity.type === "DIMENSION") {
      drawDimensions(ctx, camera, [entity], color);
      ctx.lineWidth = HIGHLIGHT_LINE_WIDTH_PX;
      continue;
    }
    if (entity.type === "POINT") {
      // 選択した点は、本来の記号を強調色で描き直し、表示設定に関わらず見つけやすい大きさの四角で囲む
      const screen = camera.worldToScreen(entity.position);
      ctx.lineWidth = HIGHLIGHT_LINE_WIDTH_PX;
      if (!isPointHidden(pointStyle)) {
        const strokePath = new Path2D();
        const fillPath = new Path2D();
        appendPointMarker(strokePath, fillPath, screen.x, screen.y, pointStyle.mode, pointHalfSizePx(pointStyle, k));
        ctx.fillStyle = color;
        ctx.stroke(strokePath);
        ctx.fill(fillPath);
      }
      ctx.strokeRect(
        screen.x - POINT_HIGHLIGHT_HALF_SIZE_PX,
        screen.y - POINT_HIGHLIGHT_HALF_SIZE_PX,
        POINT_HIGHLIGHT_HALF_SIZE_PX * 2,
        POINT_HIGHLIGHT_HALF_SIZE_PX * 2,
      );
      continue;
    }
    // 元の線が太いときも、ハイライトが細くならないよう元より少し太く描く
    ctx.lineWidth = Math.max(HIGHLIGHT_LINE_WIDTH_PX, strokeWidthOf(entity) + 1);
    traceEntityPath(ctx, camera, entity);
    ctx.stroke();
  }
  ctx.lineWidth = LINE_WIDTH_PX;
}

/** 図面差分の印を描く(Phase 33)。今の図面の図形は、その色で描き直す。相手の図形(削除・変更する前)は、薄い破線で描く(画面の外は省く) */
function drawDiffMarks(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  marked: readonly { entity: CadEntity; color: string }[],
  ghosts: readonly DiffGhost[],
  view: { minX: number; minY: number; maxX: number; maxY: number },
  visibleLayerNames: ReadonlySet<string>,
  layers: readonly CadLayer[],
  pointStyle: CadPointStyle,
  k: number,
): void {
  const byColor = new Map<string, DrawnEntity[]>();
  // 参照は中身にして、図面と同じく、非表示のレイヤーの図形を除く
  const push = (color: string, entity: CadEntity, shown: Pick<ReadonlySet<string>, "has">) => {
    if (!shown.has(entity.layer)) return;
    let list = byColor.get(color);
    if (list === undefined) {
      list = [];
      byColor.set(color, list);
    }
    if (entity.type !== "INSERT") list.push(entity);
    else for (const leaf of visibleLeaves(entity, shown)) if (leaf.type !== "INSERT" && shown.has(leaf.layer)) list.push(leaf);
  };
  for (const { entity, color } of marked) push(color, entity, visibleLayerNames);
  for (const [color, entities] of byColor) drawHighlightedEntities(ctx, camera, entities, color, pointStyle, k);
  if (ghosts.length === 0) return;
  // 相手の図形は、今の図面で非表示にしているレイヤーなら描かない(今の図面に無いレイヤーは描く)
  const knownLayers = new Set(layers.map((layer) => layer.name));
  const ghostShown = { has: (name: string) => visibleLayerNames.has(name) || !knownLayers.has(name) };
  ctx.save();
  ctx.globalAlpha = 0.6;
  ctx.setLineDash([6, 4]);
  byColor.clear();
  for (const ghost of ghosts) {
    const [x0, y0, x1, y1] = ghost.bounds;
    // 範囲が無い(求められない)ものは、省かずに描く
    if (Number.isFinite(x0) && (x1 < view.minX || x0 > view.maxX || y1 < view.minY || y0 > view.maxY)) continue;
    push(ghost.color, ghost.entity, ghostShown);
  }
  for (const [color, entities] of byColor) drawHighlightedEntities(ctx, camera, entities, color, pointStyle, k);
  ctx.restore();
}

/** 拘束の記号の色・文字の大きさ・線からの離れ(画面の px) */
const CONSTRAINT_MARK_COLOR = "#8ab4ff";
/** 食い違う拘束の記号の色(Phase 37) */
const CONSTRAINT_CONFLICT_COLOR = "#ff5a5a";
const CONSTRAINT_MARK_FONT_PX = 11;
const CONSTRAINT_MARK_OFFSET_PX = 12;

/** 拘束の記号(Phase 34)を、線の中点の横に描く(画面の大きさは一定。画面の外・非表示のレイヤーの線は描かない) */
function drawConstraintMarks(ctx: CanvasRenderingContext2D, camera: Camera, marks: readonly ConstraintMark[], visibleLayerNames: ReadonlySet<string>, width: number, height: number): void {
  ctx.save();
  ctx.font = `${CONSTRAINT_MARK_FONT_PX}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const mark of marks) {
    if (!visibleLayerNames.has(mark.layer) && (mark.otherLayer === undefined || !visibleLayerNames.has(mark.otherLayer))) continue;
    const a = camera.worldToScreen(mark.start);
    const b = camera.worldToScreen(mark.end);
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (!(length > 0)) continue;
    // 線の左側(画面で)へ離す
    const nx = -(b.y - a.y) / length;
    const ny = (b.x - a.x) / length;
    const x = (a.x + b.x) / 2 + nx * CONSTRAINT_MARK_OFFSET_PX;
    const y = (a.y + b.y) / 2 + ny * CONSTRAINT_MARK_OFFSET_PX;
    if (x < -50 || y < -50 || x > width + 50 || y > height + 50) continue;
    const textWidth = ctx.measureText(mark.text).width;
    ctx.fillStyle = "rgba(20, 24, 32, 0.85)";
    ctx.fillRect(x - textWidth / 2 - 3, y - CONSTRAINT_MARK_FONT_PX / 2 - 2, textWidth + 6, CONSTRAINT_MARK_FONT_PX + 4);
    ctx.strokeStyle = mark.conflict === true ? CONSTRAINT_CONFLICT_COLOR : CONSTRAINT_MARK_COLOR;
    ctx.lineWidth = mark.conflict === true ? 2 : 1;
    ctx.strokeRect(x - textWidth / 2 - 3, y - CONSTRAINT_MARK_FONT_PX / 2 - 2, textWidth + 6, CONSTRAINT_MARK_FONT_PX + 4);
    if (mark.segments === undefined) {
      ctx.fillStyle = mark.conflict === true ? CONSTRAINT_CONFLICT_COLOR : CONSTRAINT_MARK_COLOR;
      ctx.fillText(mark.text, x, y);
    } else {
      // 記号ごとに色を変える(食い違う拘束の記号だけ赤)
      ctx.textAlign = "left";
      let cursor = x - textWidth / 2;
      mark.segments.forEach((segment, i) => {
        const text = i === 0 ? segment.text : ` ${segment.text}`;
        ctx.fillStyle = segment.conflict ? CONSTRAINT_CONFLICT_COLOR : CONSTRAINT_MARK_COLOR;
        ctx.fillText(text, cursor, y);
        cursor += ctx.measureText(text).width;
      });
      ctx.textAlign = "center";
    }
  }
  ctx.restore();
}

export class CanvasRenderer implements Renderer {
  render({
    ctx,
    viewportWidth,
    viewportHeight,
    model,
    camera,
    visibleLayerNames,
    selectedEntityIds,
    dragSelectionBox,
    measurements,
    selectedMeasurementId,
    pendingMeasurementPoint,
    snapMarker,
    gridSpacing,
    trackingGuides,
    acquiredPoints,
    trackingLabel,
    previewShapes,
    overlayLines,
    spatialIndex,
    grips,
    hoverGripKey,
    hotGrip,
    lockedLayerNames,
    keepBackground,
    diffMarks,
    constraintMarks,
  }: RenderParams): void {
    if (keepBackground !== true) {
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, viewportWidth, viewportHeight);
    }

    // 格子点(図形より下)
    if (gridSpacing) drawGrid(ctx, camera, viewportWidth, viewportHeight, gridSpacing);

    ctx.lineWidth = LINE_WIDTH_PX;

    const { entities } = model;
    const entityBounds = spatialIndex?.entityBounds ?? model.entityBounds;
    const k = camera.scale;
    const minWorldSize = MIN_ENTITY_SCREEN_SIZE_PX / k;
    const hasSelection = selectedEntityIds.size > 0;

    // 画面に映る範囲(ワールド座標)。太い線や選択ハイライトの幅(画面上で数px)が画面端でも欠けないよう余白を持たせる。
    // 画面が図面全体を含むなら絞り込み不要。
    const margin = 6 / k;
    const viewMinX = (0 - camera.offsetX) / k - margin;
    const viewMaxX = (viewportWidth - camera.offsetX) / k + margin;
    const viewMinY = (camera.offsetY - viewportHeight) / k - margin;
    const viewMaxY = camera.offsetY / k + margin;
    const world = spatialIndex?.worldBounds ?? null;
    const viewCoversWorld =
      world !== null &&
      viewMinX <= world.min.x &&
      viewMaxX >= world.max.x &&
      viewMinY <= world.min.y &&
      viewMaxY >= world.max.y;
    const candidateIndices =
      spatialIndex && !viewCoversWorld ? spatialIndex.grid.queryRect(viewMinX, viewMinY, viewMaxX, viewMaxY, false) : null;
    const candidateCount = candidateIndices ? candidateIndices.length : entities.length;

    // 同じ色・同じ線種の図形は1本のパスにまとめて1回のstrokeで描く(図形ごとにstrokeするとEntity数に比例して遅くなる)
    const batches = new Map<string, StrokeBatch>();
    const screenDashByKey = new Map<string, number[] | null>();
    const texts: CadText[] = [];
    const dimensions: CadDimension[] = [];
    const points: CadPoint[] = [];
    const selectedEntities: DrawnEntity[] = [];
    const pointStyle = model.pointStyle ?? DEFAULT_POINT_STYLE;
    // 図面差分の印(Phase 33)を付ける図形(画面に映るものだけ)
    const diffColorById = diffMarks !== undefined && diffMarks !== null && diffMarks.colorById.size > 0 ? diffMarks.colorById : null;
    const diffMarked: { entity: CadEntity; color: string }[] = [];

    const isLocked = (layer: string): boolean => lockedLayerNames !== undefined && lockedLayerNames.size > 0 && lockedLayerNames.has(layer);
    /**
     * 図形1つを、描く種類ごとに振り分ける。boundsAt は、範囲の配列での位置(小さすぎる図形を省く判定に使う。ブロックの中身は -1 = 省かない)。
     * ブロックの参照は、中身(入れ子を含む。非表示のレイヤーの入れ子の参照は、中身ごと除く)へ展開して振り分ける。参照を選んでいれば、中身をすべてハイライトする。参照のレイヤーがロックなら、中身をすべて薄く描く。
     */
    const place = (original: CadEntity, boundsAt: number, selected: boolean, faded: boolean): void => {
      if (!visibleLayerNames.has(original.layer)) return;
      if (original.type === "INSERT") {
        // ロックされた外部参照(Phase 23)も、ロックされたレイヤーと同じく、薄く描く
        const fadeChildren = faded || isLocked(original.layer) || isLockedXref(original);
        for (const leaf of visibleLeaves(original, visibleLayerNames)) place(leaf, -1, selected, fadeChildren);
        return;
      }
      // ロックされたレイヤーの図形は、薄い色で描く(色を変えた写しを使う。図面のデータは変えない)
      const entity = (faded || isLocked(original.layer) ? fadedCopy(original) : original) as DrawnEntity;
      if (selected) {
        selectedEntities.push(entity);
        return;
      }

      // 点は大きさを持たないので、小さい図形を省く判定の前に別扱いにする
      if (entity.type === "POINT") {
        points.push(entity);
        return;
      }

      if (boundsAt >= 0) {
        const o = boundsAt * BOUNDS_STRIDE;
        if (entityBounds[o + 2] - entityBounds[o] < minWorldSize && entityBounds[o + 3] - entityBounds[o + 1] < minWorldSize) return;
      }

      if (entity.type === "TEXT") {
        texts.push(entity);
        return;
      }
      // 寸法は、通常の図形・文字より上に描く(別にためておく)
      if (entity.type === "DIMENSION") {
        dimensions.push(entity);
        return;
      }
      let batchKey = entity.color;
      let screenDash: number[] | null = null;
      if (entity.lineDash) {
        const dash = entity.lineDash;
        if (!screenDashByKey.has(dash.key)) screenDashByKey.set(dash.key, toScreenDashPattern(dash, k));
        screenDash = screenDashByKey.get(dash.key) ?? null;
        if (screenDash) batchKey = `${entity.color}|${dash.key}`;
      }
      const widthPx = strokeWidthOf(entity);
      if (widthPx !== LINE_WIDTH_PX) batchKey = `${batchKey}|w${widthPx}`;
      let batch = batches.get(batchKey);
      if (!batch) {
        batch = { color: entity.color, screenDash, widthPx, path: new Path2D() };
        batches.set(batchKey, batch);
      }
      appendEntity(batch.path, entity, k, camera.offsetX, camera.offsetY);
    };

    for (let n = 0; n < candidateCount; n++) {
      const i = candidateIndices ? candidateIndices[n] : n;
      const original = entities[i];
      place(original, i, hasSelection && selectedEntityIds.has(original.id), false);
      if (diffColorById !== null) {
        const color = diffColorById.get(original.id);
        if (color !== undefined && visibleLayerNames.has(original.layer)) diffMarked.push({ entity: original, color });
      }
    }

    // 重なったときの上下関係が、拡大縮小や索引の使用有無で入れ替わらないよう、キーの順に固定して描く
    const orderedKeys = Array.from(batches.keys()).sort();
    for (const key of orderedKeys) {
      const batch = batches.get(key) as StrokeBatch;
      ctx.strokeStyle = batch.color;
      ctx.lineWidth = batch.widthPx;
      ctx.setLineDash(batch.screenDash ?? []);
      ctx.stroke(batch.path);
    }
    ctx.setLineDash([]);
    ctx.lineWidth = LINE_WIDTH_PX;
    for (const text of texts) {
      drawTextEntity(ctx, camera, text, text.color);
    }
    if (dimensions.length > 0) drawDimensions(ctx, camera, dimensions);

    if (points.length > 0 && !isPointHidden(pointStyle)) {
      drawPoints(ctx, camera, points, pointStyle);
    }

    // 図面差分の印(選択のハイライトより下)
    if (diffMarks !== undefined && diffMarks !== null) {
      drawDiffMarks(ctx, camera, diffMarked, diffMarks.ghosts, { minX: viewMinX, minY: viewMinY, maxX: viewMaxX, maxY: viewMaxY }, visibleLayerNames, model.layers, pointStyle, k);
    }

    if (selectedEntities.length > 0) drawHighlightedEntities(ctx, camera, selectedEntities, HIGHLIGHT_COLOR, pointStyle, k);

    if (constraintMarks !== undefined && constraintMarks !== null && constraintMarks.length > 0) drawConstraintMarks(ctx, camera, constraintMarks, visibleLayerNames, viewportWidth, viewportHeight);

    if (dragSelectionBox) {
      drawDragSelectionBox(ctx, dragSelectionBox);
    }

    for (const measurement of measurements) {
      drawMeasurement(ctx, camera, measurement, measurement.id === selectedMeasurementId);
    }

    if (pendingMeasurementPoint) {
      ctx.save();
      ctx.strokeStyle = MEASUREMENT_COLOR;
      drawMeasurementMarker(ctx, camera.worldToScreen(pendingMeasurementPoint));
      ctx.restore();
    }

    // トラッキングの補助線(ゴム紐より下)
    drawTracking(ctx, camera, viewportWidth, viewportHeight, trackingGuides ?? [], acquiredPoints ?? [], trackingLabel ?? null);

    if (overlayLines !== undefined && overlayLines.length > 0) drawOverlayLines(ctx, camera, overlayLines);

    if (previewShapes && previewShapes.length > 0) {
      drawPreviewShapes(ctx, camera, previewShapes);
    }

    if (snapMarker) drawSnapMarker(ctx, camera, snapMarker);

    // グリップ(いちばん上)
    if ((grips !== undefined && grips.length > 0) || (hotGrip !== undefined && hotGrip !== null)) drawGrips(ctx, camera, grips ?? [], hoverGripKey ?? null, hotGrip ?? null);
  }
}
