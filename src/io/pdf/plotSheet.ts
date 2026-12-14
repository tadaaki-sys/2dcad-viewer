// 1 枚の用紙(PDF の 1 ページ)の中身を作る(Phase 25。要件 55・56)。
// 用紙の座標は mm(左下が原点)。ページの最初に mm → pt の変換(72 / 25.4)を置き、あとはすべて mm で書く。
// ビューポートごとに、枠で切り抜き(clip)、モデルの座標を用紙の座標へ換算して、図形をベクターで描く(円・円弧・楕円は曲線、文字は文字)。
// 線の色と太さは、印刷スタイル(core/print)で決める。描く順は、図面の描画順のまま(画面のように、色ごとにまとめ直さない)。
import { visibleLeaves } from "../../core/block/blockGeometry";
import { dimensionTextEntity, layoutDimension } from "../../core/dimension/dimensionGeometry";
import { normalizeArcSpan } from "../../core/geometry/geometry";
import { paperDimensions } from "../../core/layout/layoutRules";
import { createPrintStyleResolver, printColor } from "../../core/print/printStyle";
import type { PrintStyleResolver } from "../../core/print/printStyle";
import { BOUNDS_STRIDE } from "../../core/spatial/entityBounds";
import { layoutTextLines, TEXT_LINE_HEIGHT_FACTOR } from "../../core/text/textLayout";
import type { CadBounds, CadEntity, CadLayer, CadPointStyle, CadText, CadViewport, LineDash, PaperOrientation, PaperSize, PrintStyle } from "../../types/cad";
import { pdfNumber } from "./pdfWriter";
import type { PdfFontUsage, PdfPage } from "./pdfWriter";

/** 1 mm を pt(1/72 インチ)に */
export const PT_PER_MM = 72 / 25.4;

/** 印刷に使う、描画用モデルの一部 */
export type PlotModel = {
  entities: readonly CadEntity[];
  /** entities[i] の範囲 [minX, minY, maxX, maxY] を 4 つずつ並べたもの */
  entityBounds: Float64Array;
  layers: readonly CadLayer[];
  pointStyle?: CadPointStyle;
};

/** 1 枚の用紙(レイアウト、またはモデルを用紙に置いたもの) */
export type PlotSheet = {
  name: string;
  paper: PaperSize;
  orientation: PaperOrientation;
  viewports: readonly CadViewport[];
  style: PrintStyle;
  /** ビューポートの枠を描くか */
  drawViewportFrames: boolean;
  /** 図枠(用紙の mm。Phase 26)。印刷スタイルの外形線の太さで描く。無ければ描かない */
  frame?: CadBounds | null;
  /** 用紙の上に描くもの(表題欄。用紙の mm。Phase 26)。線の太さは、図形の太さ → 寸法・文字の太さ(細線)。無ければ描かない */
  paperModel?: PlotModel | null;
};

export type PlotCounts = {
  /** 描いた図形(ブロックの中身を含む。ビューポートごとに数える) */
  entities: number;
  /** 描いた文字の行 */
  textLines: number;
  /** フォントに無い文字(空白以外)の数 */
  missingGlyphs: number;
};

/** 曲線を 90° 以下に分けて 3 次ベジェで近似する(誤差は半径の 0.03% 以下) */
const MAX_CURVE_STEP = Math.PI / 2;
/** 破線の 1 周期が、用紙の上でこれより短ければ、実線で描く(mm) */
const MIN_DASH_PERIOD_MM = 0.5;
/** 点(破線の長さ 0 の要素)の長さ(mm) */
const DOT_LENGTH_MM = 0.1;
/** 点(POINT)の記号の大きさが決まっていないときの、半分の大きさ(mm) */
const POINT_DEFAULT_HALF_MM = 1;
const POINT_DOT_HALF_MM = 0.15;
/** 斜体の傾き(12°) */
const ITALIC_SHEAR = Math.tan((12 * Math.PI) / 180);
/** 映す範囲の外の図形を省くときの、範囲の広げ幅(用紙の上の mm) */
const CULL_MARGIN_MM = 2;
/** これより小さい文字(用紙の上の mm)は描かない */
const MIN_TEXT_SIZE_MM = 0.01;

const f = pdfNumber;

/** 色(#rrggbb)を PDF の 0〜1 の 3 つの数に */
function rgb(color: string): string {
  const value = parseInt(color.slice(1), 16);
  const c = (shift: number) => f(((value >> shift) & 0xff) / 255);
  return `${c(16)} ${c(8)} ${c(0)}`;
}

/** 描く命令をためる。線の色・太さ・破線が同じあいだは、パスをつなげて、まとめて 1 回で描く */
class ContentBuilder {
  readonly parts: string[] = [];
  private strokeColor = "";
  private fillColor = "";
  private width = -1;
  private dash = "";
  private pending: string[] = [];
  private pendingKey = "";
  private pendingPaint = "";

  /** パスを描く(paint: "S" = 線、"f" = 塗りつぶし) */
  path(paint: "S" | "f", color: string, widthMm: number, dash: string, ops: string): void {
    // 塗りつぶしは、図形ごとに塗る(重なった矢印を 1 つのパスにすると、向きによって重なりが抜ける[非ゼロ巻き数規則])
    const key = paint === "S" ? `S|${color}|${widthMm}|${dash}` : `f|${color}`;
    if (paint === "f") this.flush();
    if (key !== this.pendingKey) {
      this.flush();
      if (paint === "S") {
        if (color !== this.strokeColor) {
          this.parts.push(`${rgb(color)} RG`);
          this.strokeColor = color;
        }
        if (widthMm !== this.width) {
          this.parts.push(`${f(widthMm)} w`);
          this.width = widthMm;
        }
        if (dash !== this.dash) {
          this.parts.push(dash === "" ? "[] 0 d" : `[${dash}] 0 d`);
          this.dash = dash;
        }
      } else if (color !== this.fillColor) {
        this.parts.push(`${rgb(color)} rg`);
        this.fillColor = color;
      }
      this.pendingKey = key;
      this.pendingPaint = paint;
    }
    this.pending.push(ops);
  }

  /** 文字などを直接書く(ためたパスを先に描く) */
  raw(text: string): void {
    this.flush();
    this.parts.push(text);
  }

  fill(color: string): void {
    this.flush();
    if (color !== this.fillColor) {
      this.parts.push(`${rgb(color)} rg`);
      this.fillColor = color;
    }
  }

  flush(): void {
    if (this.pending.length === 0) return;
    this.parts.push(this.pending.join(" "), this.pendingPaint);
    this.pending = [];
    this.pendingKey = "";
  }

  /** グラフィックスの状態を戻した(Q)あとは、色・太さ・破線がわからなくなるので、次は必ず書く */
  resetState(): void {
    this.flush();
    this.strokeColor = "";
    this.fillColor = "";
    this.width = -1;
    this.dash = "";
  }
}

/** 中心 (cx, cy)・半径 r の円弧(start から sweep。反時計回りが正)のベジェ。move なら始点へ移る */
function arcOps(cx: number, cy: number, r: number, start: number, sweep: number, move: boolean): string {
  return curveOps(
    (t) => [cx + r * Math.cos(t), cy + r * Math.sin(t)],
    (t) => [-r * Math.sin(t), r * Math.cos(t)],
    start,
    sweep,
    move,
  );
}

/** パラメータ t の曲線(点 point(t)・微分 derivative(t))の、t0 から sweep までのベジェ(円・楕円の 1 次変換なら、ほぼ正確) */
function curveOps(point: (t: number) => [number, number], derivative: (t: number) => [number, number], t0: number, sweep: number, move: boolean): string {
  const steps = Math.max(1, Math.ceil(Math.abs(sweep) / MAX_CURVE_STEP - 1e-9));
  const delta = sweep / steps;
  const k = (4 / 3) * Math.tan(delta / 4);
  const out: string[] = [];
  let [x0, y0] = point(t0);
  if (move) out.push(`${f(x0)} ${f(y0)} m`);
  for (let i = 0; i < steps; i++) {
    const a = t0 + delta * i;
    const b = a + delta;
    const [dx0, dy0] = derivative(a);
    const [x3, y3] = point(b);
    const [dx3, dy3] = derivative(b);
    out.push(`${f(x0 + k * dx0)} ${f(y0 + k * dy0)} ${f(x3 - k * dx3)} ${f(y3 - k * dy3)} ${f(x3)} ${f(y3)} c`);
    x0 = x3;
    y0 = y3;
  }
  return out.join(" ");
}

/** 1 枚の用紙の中身(ページ)を作る */
export function plotSheet(model: PlotModel, sheet: PlotSheet, font: PdfFontUsage | null): { page: PdfPage; counts: PlotCounts } {
  const { width, height } = paperDimensions(sheet.paper, sheet.orientation);
  const out = new ContentBuilder();
  const counts: PlotCounts = { entities: 0, textLines: 0, missingGlyphs: 0 };
  const resolver = createPrintStyleResolver(sheet.style);
  out.raw(`${f(PT_PER_MM)} 0 0 ${f(PT_PER_MM)} 0 0 cm`);
  out.raw("0 J 1 j");
  const modelVisible = new Set(model.layers.filter((layer) => layer.visible).map((layer) => layer.name));
  for (const viewport of sheet.viewports) {
    plotViewport(model, viewport, resolver, modelVisible, font, out, counts);
  }
  // 表題欄(用紙の上。モデルのレイヤーの表示・印刷しないレイヤーとは関係なく描く)
  if (sheet.paperModel !== undefined && sheet.paperModel !== null) {
    const style = sheet.style;
    const paperResolver: PrintStyleResolver = {
      style,
      plots: () => true,
      resolve: (entity) => ({ color: printColor(style.colorMode, entity.color), lineWeight: entity.lineWeight !== undefined && entity.lineWeight > 0 ? entity.lineWeight : style.weights.annotation }),
    };
    const whole: CadViewport = { id: "paper", center: { x: width / 2, y: height / 2 }, width, height, viewCenter: { x: width / 2, y: height / 2 }, scale: 1, locked: true, hiddenLayers: [] };
    plotViewport(sheet.paperModel, whole, paperResolver, new Set(sheet.paperModel.layers.map((layer) => layer.name)), font, out, counts);
  }
  // 図枠
  if (sheet.frame !== undefined && sheet.frame !== null) {
    const { min, max } = sheet.frame;
    out.path("S", "#000000", sheet.style.weights.outline / 100, "", `${f(min.x)} ${f(min.y)} ${f(max.x - min.x)} ${f(max.y - min.y)} re`);
  }
  if (sheet.drawViewportFrames) {
    const frameWidth = sheet.style.weights.annotation / 100;
    for (const viewport of sheet.viewports) {
      const x = viewport.center.x - viewport.width / 2;
      const y = viewport.center.y - viewport.height / 2;
      out.path("S", "#000000", frameWidth, "", `${f(x)} ${f(y)} ${f(viewport.width)} ${f(viewport.height)} re`);
    }
  }
  out.flush();
  return { page: { widthPt: width * PT_PER_MM, heightPt: height * PT_PER_MM, content: out.parts.join("\n") }, counts };
}

function plotViewport(
  model: PlotModel,
  viewport: CadViewport,
  resolver: PrintStyleResolver,
  modelVisible: ReadonlySet<string>,
  font: PdfFontUsage | null,
  out: ContentBuilder,
  counts: PlotCounts,
): void {
  const s = viewport.scale;
  if (!(s > 0)) return;
  const hidden = new Set(viewport.hiddenLayers);
  const printable = new Set([...modelVisible].filter((layer) => !hidden.has(layer) && resolver.plots(layer)));
  const cx = viewport.center.x;
  const cy = viewport.center.y;
  const vx = viewport.viewCenter.x;
  const vy = viewport.viewCenter.y;
  /** モデルの座標 → 用紙の座標(mm) */
  const px = (x: number) => (x - vx) / s + cx;
  const py = (y: number) => (y - vy) / s + cy;
  // 映す範囲(図形を選ぶための範囲)は、用紙の上で CULL_MARGIN_MM だけ広げる(範囲の端ちょうどの図形を、計算の誤差で落とさない・太い線のはみ出しも描く。外は枠で切り抜く)
  // 点は、記号の大きさ(用紙の上で最大 20mm)だけ、さらに広げる(中心が枠の外でも、記号が枠の中に入る)
  const pointStyle = model.pointStyle ?? { mode: 0, size: 0 };
  const pointHalf = pointStyle.size > 0 ? Math.min(20, Math.max(0.2, pointStyle.size / 2 / s)) : POINT_DEFAULT_HALF_MM;
  const margin = CULL_MARGIN_MM + pointHalf;
  const halfW = (viewport.width / 2 + margin) * s;
  const halfH = (viewport.height / 2 + margin) * s;
  const minX = vx - halfW;
  const maxX = vx + halfW;
  const minY = vy - halfH;
  const maxY = vy + halfH;

  out.raw("q");
  out.raw(`${f(cx - viewport.width / 2)} ${f(cy - viewport.height / 2)} ${f(viewport.width)} ${f(viewport.height)} re W n`);
  out.resetState();

  const dashCache = new Map<string, string>();
  const dashOf = (lineDash: LineDash | undefined): string => {
    if (lineDash === undefined) return "";
    let dash = dashCache.get(lineDash.key);
    if (dash === undefined) {
      let period = 0;
      for (const value of lineDash.pattern) period += value;
      dash = period / s < MIN_DASH_PERIOD_MM || lineDash.pattern.length < 2 ? "" : lineDash.pattern.map((value, i) => f(i % 2 === 0 ? Math.max(value / s, DOT_LENGTH_MM) : value / s)).join(" ");
      dashCache.set(lineDash.key, dash);
    }
    return dash;
  };

  const drawText = (text: CadText, color: string) => {
    if (font === null) return;
    const size = text.height / s;
    if (!(size >= MIN_TEXT_SIZE_MM) || !Number.isFinite(size)) return;
    const lines = layoutTextLines(text);
    const lineHeight = size * TEXT_LINE_HEIGHT_FACTOR;
    const unit = size / font.font.unitsPerEm;
    const ascent = font.font.ascender * unit;
    const cos = Math.cos(text.rotation);
    const sin = Math.sin(text.rotation);
    const wf = text.widthFactor !== undefined && text.widthFactor > 0 ? text.widthFactor : 1;
    const shear = text.italic === true ? ITALIC_SHEAR : 0;
    // 文字の座標(基準線の方向 = x、上 = y)→ 用紙: 回転・斜体・幅係数
    const a = cos * wf;
    const b = sin * wf;
    const c = cos * shear - sin;
    const d = sin * shear + cos;
    const ox = px(text.position.x);
    const oy = py(text.position.y);
    const block = lineHeight * lines.length;
    const topOfFirst = text.verticalAlign === "top" ? 0 : text.verticalAlign === "middle" ? block / 2 : text.verticalAlign === "bottom" ? block : 0;
    out.fill(color);
    const runs: string[] = [];
    lines.forEach((line, index) => {
      if (line.trim() === "") return;
      const { hex, advance } = font.encode(line);
      for (const char of line) if (char.trim() !== "" && font.glyphFor(char) === 0) counts.missingGlyphs++;
      const lineWidth = advance * unit;
      const lx = text.horizontalAlign === "center" ? -lineWidth / 2 : text.horizontalAlign === "right" ? -lineWidth : 0;
      const ly = text.verticalAlign === "baseline" ? -index * lineHeight : topOfFirst - index * lineHeight - ascent;
      const e = ox + a * lx + c * ly;
      const g = oy + b * lx + d * ly;
      runs.push(`${f(a)} ${f(b)} ${f(c)} ${f(d)} ${f(e)} ${f(g)} Tm <${hex}> Tj`);
      counts.textLines++;
    });
    if (runs.length > 0) out.raw(`BT /F1 ${f(size)} Tf ${runs.join(" ")} ET`);
  };

  const drawLeaf = (entity: CadEntity): void => {
    if (!printable.has(entity.layer)) return;
    if (entity.type === "INSERT") {
      for (const leaf of visibleLeaves(entity, printable)) drawLeaf(leaf);
      return;
    }
    const { color, lineWeight } = resolver.resolve(entity);
    const widthMm = lineWeight / 100;
    counts.entities++;
    switch (entity.type) {
      case "LINE":
        out.path("S", color, widthMm, dashOf(entity.lineDash), `${f(px(entity.start.x))} ${f(py(entity.start.y))} m ${f(px(entity.end.x))} ${f(py(entity.end.y))} l`);
        return;
      case "CIRCLE":
        out.path("S", color, widthMm, dashOf(entity.lineDash), `${arcOps(px(entity.center.x), py(entity.center.y), entity.radius / s, 0, Math.PI * 2, true)} h`);
        return;
      case "ARC": {
        const span = normalizeArcSpan(entity.startAngle, entity.endAngle);
        out.path("S", color, widthMm, dashOf(entity.lineDash), arcOps(px(entity.center.x), py(entity.center.y), entity.radius / s, entity.startAngle, span, true));
        return;
      }
      case "ELLIPSE": {
        const span = normalizeArcSpan(entity.startParam, entity.endParam);
        const ux = Math.cos(entity.rotation);
        const uy = Math.sin(entity.rotation);
        const ma = entity.majorRadius / s;
        const mb = entity.minorRadius / s;
        const ex = px(entity.center.x);
        const ey = py(entity.center.y);
        const ops = curveOps(
          (t) => [ex + ma * Math.cos(t) * ux - mb * Math.sin(t) * uy, ey + ma * Math.cos(t) * uy + mb * Math.sin(t) * ux],
          (t) => [-ma * Math.sin(t) * ux - mb * Math.cos(t) * uy, -ma * Math.sin(t) * uy + mb * Math.cos(t) * ux],
          entity.startParam,
          span,
          true,
        );
        out.path("S", color, widthMm, dashOf(entity.lineDash), ops);
        return;
      }
      case "SPLINE":
      case "LWPOLYLINE":
      case "POLYLINE": {
        const points = entity.type === "SPLINE" ? entity.points : entity.vertices;
        if (points.length < 2) return;
        const ops: string[] = [];
        points.forEach((point, i) => ops.push(`${f(px(point.x))} ${f(py(point.y))} ${i === 0 ? "m" : "l"}`));
        if (entity.closed) ops.push("h");
        out.path("S", color, widthMm, dashOf(entity.lineDash), ops.join(" "));
        return;
      }
      case "POINT": {
        drawPoint(out, px(entity.position.x), py(entity.position.y), pointStyle.mode, pointHalf, color, widthMm);
        return;
      }
      case "TEXT":
        drawText(entity, color);
        return;
      case "DIMENSION": {
        const layout = layoutDimension(entity);
        if (layout === null) return;
        const dash = dashOf(entity.lineDash);
        const ops: string[] = [];
        for (const [p, q] of layout.segments) ops.push(`${f(px(p.x))} ${f(py(p.y))} m ${f(px(q.x))} ${f(py(q.y))} l`);
        if (layout.arc !== null) ops.push(arcOps(px(layout.arc.center.x), py(layout.arc.center.y), layout.arc.radius / s, layout.arc.startAngle, layout.arc.sweep, true));
        if (ops.length > 0) out.path("S", color, widthMm, dash, ops.join(" "));
        for (const [p, q, r] of layout.arrows) out.path("f", color, 0, "", `${f(px(p.x))} ${f(py(p.y))} m ${f(px(q.x))} ${f(py(q.y))} l ${f(px(r.x))} ${f(py(r.y))} l h`);
        drawText(dimensionTextEntity(entity, layout), color);
        return;
      }
    }
  };

  const bounds = model.entityBounds;
  for (let i = 0; i < model.entities.length; i++) {
    const o = i * BOUNDS_STRIDE;
    // 映す範囲に掛からない図形は描かない(範囲の無い図形は描く)
    if (bounds.length >= o + 4 && (bounds[o + 2] < minX || bounds[o] > maxX || bounds[o + 3] < minY || bounds[o + 1] > maxY)) continue;
    drawLeaf(model.entities[i]);
  }
  out.raw("Q");
  out.resetState();
}

/** 点(POINT)の記号。$PDMODE: 0=点、1=なし、2=+、3=×、4=上向きの縦線。32 を足すと円、64 を足すと四角が重なる */
function drawPoint(out: ContentBuilder, x: number, y: number, mode: number, half: number, color: string, widthMm: number): void {
  const shape = mode % 32;
  if (shape === 1 && !(mode & 96)) return;
  if (shape === 0) out.path("f", color, 0, "", `${f(x - POINT_DOT_HALF_MM)} ${f(y - POINT_DOT_HALF_MM)} ${f(POINT_DOT_HALF_MM * 2)} ${f(POINT_DOT_HALF_MM * 2)} re`);
  const ops: string[] = [];
  if (shape === 2) ops.push(`${f(x - half)} ${f(y)} m ${f(x + half)} ${f(y)} l ${f(x)} ${f(y - half)} m ${f(x)} ${f(y + half)} l`);
  else if (shape === 3) ops.push(`${f(x - half)} ${f(y - half)} m ${f(x + half)} ${f(y + half)} l ${f(x - half)} ${f(y + half)} m ${f(x + half)} ${f(y - half)} l`);
  else if (shape === 4) ops.push(`${f(x)} ${f(y)} m ${f(x)} ${f(y + half)} l`);
  if (mode & 32) ops.push(`${arcOps(x, y, half, 0, Math.PI * 2, true)} h`);
  if (mode & 64) ops.push(`${f(x - half)} ${f(y - half)} ${f(half * 2)} ${f(half * 2)} re`);
  if (ops.length > 0) out.path("S", color, widthMm, "", ops.join(" "));
}
