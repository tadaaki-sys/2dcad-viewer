// 図形どうしの比べ方(Phase 22)。
// - 書き出す前: 取り込んだときの図形と、いまの図形を比べて、変えたかどうか・何を変えたか(形か、色などの属性か)を決める。
// - 書き出した後: 書いた DXF を読み直した図形が、書くつもりの図形と同じか(数値の誤差は許す)を確かめる。
import { BYLAYER_COLOR, BYLAYER_LINETYPE, BYLAYER_LINEWEIGHT, byLayerMaskOf } from "../../../core/style/byLayer";
import type { CadEntity, CadText, LineDash, Point2D } from "../../../types/cad";

/** 線種・線の太さ(文字には無いので、無い図形は undefined) */
export const lineDashOf = (entity: CadEntity): LineDash | undefined => (entity as { lineDash?: LineDash }).lineDash;
export const lineWeightOf = (entity: CadEntity): number | undefined => (entity as { lineWeight?: number }).lineWeight;

/** 色などの属性(形ではないもの) */
const ATTRIBUTE_KEYS = new Set(["layer", "color", "lineDash", "lineWeight", "byLayer", "lineTypeScale"]);
/** 比べない項目(ID と、元データとの対応) */
const IGNORED_KEYS = new Set(["id", "sourceRecord"]);

function deepEqual(a: unknown, b: unknown, skip: ReadonlySet<string> | null): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    // NaN 同士は同じとみなす(壊れたデータでも、変えていないものは変えていない)
    return typeof a === "number" && typeof b === "number" && Number.isNaN(a) && Number.isNaN(b);
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    if (a.length !== other.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], other[i], null)) return false;
    return true;
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(ra), ...Object.keys(rb)]);
  for (const key of keys) {
    if (skip !== null && skip.has(key)) continue;
    const va = ra[key];
    const vb = rb[key];
    if (va === undefined && vb === undefined) continue;
    if (!deepEqual(va, vb, null)) return false;
  }
  return true;
}

/** 形(属性以外の項目)が、まったく同じか。ブロックの参照は、定義の名前と中身で比べる */
export function sameGeometry(a: CadEntity, b: CadEntity): boolean {
  if (a.type !== b.type) return false;
  const skip = new Set([...ATTRIBUTE_KEYS, ...IGNORED_KEYS]);
  return deepEqual(a, b, skip);
}

/** 線種の名前(大文字)。破線が無ければ null */
const dashName = (entity: CadEntity): string | null => (lineDashOf(entity)?.name.trim().toUpperCase() ?? null);

/** 属性の違い(レイヤーに従う属性は、レイヤーの設定から決まるので、値ではなく印で比べる) */
export type AttributeDifference = { layer: boolean; color: boolean; lineType: boolean; lineWeight: boolean };

export function attributeDifference(a: CadEntity, b: CadEntity): AttributeDifference {
  const bitsA = byLayerMaskOf(a);
  const bitsB = byLayerMaskOf(b);
  const differs = (bit: number, value: (entity: CadEntity) => unknown): boolean => {
    if ((bitsA & bit) !== (bitsB & bit)) return true;
    if ((bitsA & bit) !== 0) return false;
    return !deepEqual(value(a), value(b), null);
  };
  return {
    layer: a.layer !== b.layer,
    color: differs(BYLAYER_COLOR, (entity) => entity.color.toLowerCase()),
    lineType: differs(BYLAYER_LINETYPE, dashName) || (a.lineTypeScale ?? 1) !== (b.lineTypeScale ?? 1),
    lineWeight: differs(BYLAYER_LINEWEIGHT, (entity) => lineWeightOf(entity) ?? null),
  };
}

export const hasAttributeDifference = (difference: AttributeDifference): boolean => difference.layer || difference.color || difference.lineType || difference.lineWeight;

/** 変えていない(形も、自分で決めている属性も同じ)か */
export function isUnchanged(original: CadEntity, current: CadEntity): boolean {
  return sameGeometry(original, current) && !hasAttributeDifference(attributeDifference(original, current));
}

// ---- 読み直しの確かめ(数値の誤差を許す) ----

/** 比べ方。exact = 誤差なし(変えていない図形)、shape = 誤差を許す、leaf = ブロック・寸法の中身(文字の向きは比べない) */
export type CompareMode = "exact" | "shape" | "leaf";

const TWO_PI = 2 * Math.PI;

function scaleOf(values: readonly number[]): number {
  let max = 1;
  for (const value of values) if (Number.isFinite(value) && Math.abs(value) > max) max = Math.abs(value);
  return max;
}

const near = (a: number, b: number, tolerance: number): boolean => Math.abs(a - b) <= tolerance || (Number.isNaN(a) && Number.isNaN(b));
const nearPoint = (a: Point2D, b: Point2D, tolerance: number): boolean => near(a.x, b.x, tolerance) && near(a.y, b.y, tolerance);

function nearAngle(a: number, b: number, tolerance: number): boolean {
  let d = (a - b) % TWO_PI;
  if (d < 0) d += TWO_PI;
  return d <= tolerance || TWO_PI - d <= tolerance;
}

// 座標の大きさに比べた許容(倍精度の丸めの数千倍。座標 1e8 で 1e-4)。図形を動かす計算の経路の違いによる丸めだけを許す
const RELATIVE = 1e-12;
const ANGLE_TOLERANCE = 1e-8;

function pointToSegment(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t = length2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** 前の点が近かった線分の前後、この数の線分を先に調べる(2つの点列は、同じ曲線を同じ向きにたどるので、たいていここで見つかる) */
const SEARCH_WINDOW = 64;

/**
 * 点列 a のどの点も、折れ線 b のどこかに近いか。すべての点を調べる(間引かない。間引くと、調べない点の突起を見逃す)。
 * 前の点が近かった線分の前後から調べ、見つからなければ全体を調べる(結果は全体を調べたときと同じ)
 */
function pointsNearPolyline(a: readonly Point2D[], b: readonly Point2D[], tolerance: number): boolean {
  if (b.length === 0) return a.length === 0;
  if (b.length === 1) return a.every((p) => Math.hypot(p.x - b[0].x, p.y - b[0].y) <= tolerance);
  const segments = b.length - 1;
  let cursor = 0;
  const nearSegment = (p: Point2D, j: number): boolean => pointToSegment(p, b[j], b[j + 1]) <= tolerance;
  for (const p of a) {
    let found = -1;
    for (let k = 0; k <= SEARCH_WINDOW && found < 0; k++) {
      if (cursor + k < segments && nearSegment(p, cursor + k)) found = cursor + k;
      else if (k > 0 && cursor - k >= 0 && nearSegment(p, cursor - k)) found = cursor - k;
    }
    for (let j = 0; j < segments && found < 0; j++) if (nearSegment(p, j)) found = j;
    if (found < 0) return false;
    cursor = found;
  }
  return true;
}

function extentOf(points: readonly Point2D[]): number {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return Math.max(maxX - minX, maxY - minY, 0);
}

/**
 * 点列が同じ形か。数が同じなら点ごとに比べ、違えば(スプラインの近似の分け方が、誤差で変わったなど)、互いの点が相手の折れ線の近くにあるかで比べる
 */
function samePointList(a: readonly Point2D[], b: readonly Point2D[], closedA: boolean, closedB: boolean): boolean {
  const all = [...a, ...b];
  const tolerance = RELATIVE * scaleOf(all.flatMap((p) => [p.x, p.y]));
  const listA = closedA && a.length > 0 ? [...a, a[0]] : a;
  const listB = closedB && b.length > 0 ? [...b, b[0]] : b;
  if (closedA === closedB && a.length === b.length && a.every((p, i) => nearPoint(p, b[i], tolerance))) return true;
  // 分け方の違いは、曲線を近似するときの許容(図形の大きさの 0.05%)の範囲で許す
  const shapeTolerance = Math.max(tolerance, 1e-3 * extentOf(all));
  return pointsNearPolyline(listA, listB, shapeTolerance) && pointsNearPolyline(listB, listA, shapeTolerance);
}

/** 楕円を、長軸が短軸以上・向きが [0, π) の形にそろえる(同じ楕円の、違う書き方を同じにする) */
function canonicalEllipse(e: Extract<CadEntity, { type: "ELLIPSE" }>): { major: number; minor: number; rotation: number; start: number; end: number; full: boolean } {
  let major = e.majorRadius;
  let minor = e.minorRadius;
  let rotation = e.rotation;
  let start = e.startParam;
  let end = e.endParam;
  if (minor > major) {
    [major, minor] = [minor, major];
    rotation += Math.PI / 2;
    start -= Math.PI / 2;
    end -= Math.PI / 2;
  }
  const turns = Math.floor(rotation / Math.PI);
  rotation -= turns * Math.PI;
  if (turns % 2 !== 0) {
    start += Math.PI;
    end += Math.PI;
  }
  return { major, minor, rotation, start, end, full: Math.abs(e.endParam - e.startParam) >= TWO_PI - 1e-9 };
}

function sameText(expected: CadText, actual: CadText, mode: CompareMode): string | null {
  const tolerance = RELATIVE * scaleOf([expected.position.x, expected.position.y, expected.height]);
  if (expected.text !== actual.text) return "文字の内容";
  if (!nearPoint(expected.position, actual.position, tolerance)) return "文字の位置";
  if (!near(expected.height, actual.height, tolerance)) return "文字の高さ";
  if (mode !== "leaf" && !nearAngle(expected.rotation, actual.rotation, ANGLE_TOLERANCE)) return "文字の向き";
  if (expected.horizontalAlign !== actual.horizontalAlign || expected.verticalAlign !== actual.verticalAlign) return "文字の配置";
  if (actual.widthFactor !== undefined && !near(expected.widthFactor ?? 1, actual.widthFactor, 1e-9)) return "文字の幅係数";
  return null;
}

/** 形が同じか。違えば、何が違うか(確かめの理由に使う) */
export function shapeDifference(expected: CadEntity, actual: CadEntity, mode: CompareMode): string | null {
  const polylineTypes = new Set(["LWPOLYLINE", "POLYLINE"]);
  const sameType = expected.type === actual.type || (polylineTypes.has(expected.type) && polylineTypes.has(actual.type));
  if (!sameType) return `図形の種類(${expected.type} → ${actual.type})`;
  switch (expected.type) {
    case "LINE": {
      const a = actual as typeof expected;
      const tolerance = RELATIVE * scaleOf([expected.start.x, expected.start.y, expected.end.x, expected.end.y]);
      return nearPoint(expected.start, a.start, tolerance) && nearPoint(expected.end, a.end, tolerance) ? null : "線の端点";
    }
    case "CIRCLE": {
      const a = actual as typeof expected;
      const tolerance = RELATIVE * scaleOf([expected.center.x, expected.center.y, expected.radius]);
      return nearPoint(expected.center, a.center, tolerance) && near(expected.radius, a.radius, tolerance) ? null : "円の中心・半径";
    }
    case "ARC": {
      const a = actual as typeof expected;
      const tolerance = RELATIVE * scaleOf([expected.center.x, expected.center.y, expected.radius]);
      if (!nearPoint(expected.center, a.center, tolerance) || !near(expected.radius, a.radius, tolerance)) return "円弧の中心・半径";
      return nearAngle(expected.startAngle, a.startAngle, ANGLE_TOLERANCE) && nearAngle(expected.endAngle, a.endAngle, ANGLE_TOLERANCE) ? null : "円弧の角度";
    }
    case "LWPOLYLINE":
    case "POLYLINE": {
      const a = actual as typeof expected;
      return samePointList(expected.vertices, a.vertices, expected.closed, a.closed) ? null : "折れ線の頂点";
    }
    case "SPLINE": {
      const a = actual as typeof expected;
      return samePointList(expected.points, a.points, expected.closed, a.closed) ? null : "スプラインの形";
    }
    case "ELLIPSE": {
      const a = actual as typeof expected;
      const tolerance = RELATIVE * scaleOf([expected.center.x, expected.center.y, expected.majorRadius]);
      const e = canonicalEllipse(expected);
      const g = canonicalEllipse(a);
      if (!nearPoint(expected.center, a.center, tolerance) || !near(e.major, g.major, tolerance) || !near(e.minor, g.minor, tolerance)) return "楕円の中心・半径";
      // 円に近い楕円は、向きが決まらないので、向きは比べない。弧なら、始まり・終わりの方向(向き+角度)を比べる
      if (Math.abs(e.major - e.minor) <= tolerance) {
        if (e.full !== g.full) return "楕円の範囲";
        if (e.full) return null;
        return nearAngle(e.rotation + e.start, g.rotation + g.start, 1e-7) && nearAngle(e.rotation + e.end, g.rotation + g.end, 1e-7) ? null : "楕円の範囲";
      }
      if (!nearAngle(e.rotation, g.rotation, ANGLE_TOLERANCE) && !nearAngle(e.rotation + Math.PI, g.rotation, ANGLE_TOLERANCE)) return "楕円の向き";
      if (e.full && g.full) return null;
      return nearAngle(e.start, g.start, 1e-7) && nearAngle(e.end, g.end, 1e-7) ? null : "楕円の範囲";
    }
    case "POINT": {
      const a = actual as typeof expected;
      const tolerance = RELATIVE * scaleOf([expected.position.x, expected.position.y]);
      return nearPoint(expected.position, a.position, tolerance) ? null : "点の位置";
    }
    case "TEXT":
      return sameText(expected, actual as CadText, mode);
    case "DIMENSION":
    case "INSERT":
      // 寸法・参照は、読み直すと中身(展開した図形)になるので、ここには来ない
      return `${expected.type} は、中身で比べます`;
  }
}

/** 色が同じか(2000版で、色番号に近似した色を同じとみなすときは、呼び出し側が渡す) */
export type ColorsMatch = (expected: string, actual: string) => boolean;
const sameColorText: ColorsMatch = (expected, actual) => expected.toLowerCase() === actual.toLowerCase();

/** 属性が同じか(読み直しの確かめ用)。leaf では、線種は名前だけで比べる */
export function attributeMismatch(expected: CadEntity, actual: CadEntity, mode: CompareMode, colorsMatch: ColorsMatch = sameColorText): string | null {
  if (expected.layer !== actual.layer) return "レイヤー";
  if (!colorsMatch(expected.color, actual.color)) return "色";
  if (expected.type === "TEXT" || expected.type === "POINT") return null;
  if (dashName(expected) !== dashName(actual)) return "線種";
  if (mode !== "leaf") {
    const pa = lineDashOf(expected)?.pattern ?? [];
    const pb = lineDashOf(actual)?.pattern ?? [];
    if (pa.length !== pb.length || pa.some((value, i) => !near(value, pb[i], 1e-9 * scaleOf(pa)))) return "線種の間隔";
    if ((lineWeightOf(expected) ?? null) !== (lineWeightOf(actual) ?? null)) return "線の太さ";
  }
  return null;
}

/** 読み直した図形が、書くつもりの図形と同じか。違えば、理由 */
export function entityMismatch(expected: CadEntity, actual: CadEntity, mode: CompareMode, colorsMatch: ColorsMatch = sameColorText): string | null {
  if (mode === "exact") {
    const skip = new Set(["id", "sourceRecord", "color"]);
    if (!deepEqual(expected, actual, skip) || !colorsMatch(expected.color, actual.color)) {
      return shapeDifference(expected, actual, "shape") ?? attributeMismatch(expected, actual, "shape", colorsMatch) ?? "内容";
    }
    return null;
  }
  return shapeDifference(expected, actual, mode) ?? attributeMismatch(expected, actual, mode, colorsMatch);
}
