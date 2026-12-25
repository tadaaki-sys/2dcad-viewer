// 配列(Phase 38。要件 27): 矩形・円形・経路に沿って並べるときの、複写ごとの変換(行列)を作る。画面にも図面の保存にも依存しない。
//
// どの配列も、選んだ図形そのものが 1 つ目(変換なし)になり、ここで作る行列は、2 つ目からの複写の分だけを返す
// (複写は、COPY と同じ copyEntities に、この行列の一覧を渡して作る)。
//
// 経路配列の経路は、線・折れ線・円弧・円。図形は、経路の始点との位置関係を保ったまま、経路に沿って平行移動する
// (向きを沿わせるときは、さらに、始点での接線からの回転を加える)。折れ線は線分の並びとして扱う
// (取り込んだ折れ線の円弧の膨らみは、読み込みのときに短い線分へ展開済み)。
import type { Affine2D, CadEntity, Point2D } from "../../types/cad";
import { normalizeArcSpan } from "./geometry";
import { composeAffine, rotationMatrix, translationMatrix } from "./transform";

/** 1 回の配列で並べられる数の上限(選んだ図形そのものを含む) */
export const ARRAY_MAX_ITEMS = 10_000;
/** 1 回の配列で追加できる図形の数の上限(複写の数 × 選んだ図形の数) */
export const ARRAY_MAX_ADDED_ENTITIES = 100_000;

/** 長さの比較の許容(相対)。間隔で並べるとき、経路の長さちょうどの位置を、経路の上とみなすのに使う */
const LENGTH_EPSILON = 1e-9;

/** 並べる数と、追加する図形の数が、上限の中か。上限を超えるときは、断りの文を返す(中なら null) */
export function arrayLimitProblem(items: number, selectedCount: number): string | null {
  if (items > ARRAY_MAX_ITEMS) return `並べる数が多すぎます(${items} 個。上限は ${ARRAY_MAX_ITEMS} 個)`;
  const added = (items - 1) * selectedCount;
  if (added > ARRAY_MAX_ADDED_ENTITIES) {
    return `追加する図形が多すぎます(${selectedCount} 個 × ${items - 1} 回 = ${added} 個。上限は ${ARRAY_MAX_ADDED_ENTITIES} 個)`;
  }
  return null;
}

// ---- 矩形配列 ----

/**
 * 矩形配列の複写の行列(行ごとに、左の列から)。columns × rows 個のうち、選んだ図形そのもの(0 列 0 行)を除く。
 * 間隔はマイナスでもよい(左・下へ並ぶ)。
 */
export function rectangularArrayMatrices(columns: number, rows: number, columnSpacing: number, rowSpacing: number): Affine2D[] {
  const matrices: Affine2D[] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (row === 0 && column === 0) continue;
      // 0 × マイナスの間隔は -0 になるので、+ 0 で 0 にそろえる
      matrices.push(translationMatrix(column * columnSpacing + 0, row * rowSpacing + 0));
    }
  }
  return matrices;
}

// ---- 円形配列 ----

export type PolarArraySpec = {
  center: Point2D;
  /** 並べる数(選んだ図形そのものを含む。2 以上) */
  count: number;
  /** 全体の角度(ラジアン。反時計回りが正。±2π なら 1 周に等分) */
  fillAngle: number;
  /** 図形を回転させるか。させないときは、basePoint を回した位置へ平行移動する */
  rotateItems: boolean;
  /** 回転させないときの、図形の基準の点(選んだ図形の範囲の中心など) */
  basePoint: Point2D;
};

/** 全体の角度が 1 周(±2π)か。1 周なら、最後の 1 つが最初と重ならないように、count で等分する */
export function isFullTurn(fillAngle: number): boolean {
  return Math.abs(Math.abs(fillAngle) - Math.PI * 2) < 1e-12;
}

/** 円形配列の、i 番目(0 = 選んだ図形そのもの)の角度(ラジアン) */
export function polarItemAngle(fillAngle: number, count: number, index: number): number {
  const step = isFullTurn(fillAngle) ? fillAngle / count : fillAngle / (count - 1);
  return step * index;
}

/** 円形配列の複写の行列(選んだ図形そのものを除く count − 1 個) */
export function polarArrayMatrices(spec: PolarArraySpec): Affine2D[] {
  const matrices: Affine2D[] = [];
  for (let index = 1; index < spec.count; index++) {
    const rotation = rotationMatrix(spec.center, polarItemAngle(spec.fillAngle, spec.count, index));
    if (spec.rotateItems) {
      matrices.push(rotation);
    } else {
      const [a, b, c, d, e, f] = rotation;
      const moved = { x: a * spec.basePoint.x + c * spec.basePoint.y + e, y: b * spec.basePoint.x + d * spec.basePoint.y + f };
      matrices.push(translationMatrix(moved.x - spec.basePoint.x, moved.y - spec.basePoint.y));
    }
  }
  return matrices;
}

// ---- 経路配列 ----

/** 経路の 1 区間。円弧の sweep は符号付き(正 = 反時計回り) */
export type PathSegment =
  | { kind: "line"; start: Point2D; end: Point2D; length: number }
  | { kind: "arc"; center: Point2D; radius: number; startAngle: number; sweep: number; length: number };

export type ArrayPath = {
  segments: readonly PathSegment[];
  /** 閉じた経路(円・閉じた折れ線)か。閉じた経路では、終点は始点と同じ位置なので、そこには並べない */
  closed: boolean;
  length: number;
};

/** 経路にできる図形の種類 */
export const PATH_ENTITY_TYPES: ReadonlySet<CadEntity["type"]> = new Set(["LINE", "LWPOLYLINE", "POLYLINE", "ARC", "CIRCLE"]);

const pointDistance = (a: Point2D, b: Point2D): number => Math.hypot(a.x - b.x, a.y - b.y);

function lineSegment(start: Point2D, end: Point2D): PathSegment {
  return { kind: "line", start, end, length: pointDistance(start, end) };
}

function arcPoint(center: Point2D, radius: number, angle: number): Point2D {
  return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
}

/**
 * 図形から経路を作る。経路にできない種類・長さが 0 のときは null。
 * near は、経路の図形をクリックした位置: 開いた経路(線・円弧・開いた折れ線)は、near に近い方の端を始点にする。
 * 円は、near に最も近い円の上の点を始点に、反時計回り。閉じた折れ線は、最初の頂点を始点に、頂点の順。
 */
export function arrayPathOf(entity: CadEntity, near?: Point2D): ArrayPath | null {
  let segments: PathSegment[];
  let closed = false;
  switch (entity.type) {
    case "LINE": {
      const reversed = near !== undefined && pointDistance(near, entity.end) < pointDistance(near, entity.start);
      segments = [reversed ? lineSegment(entity.end, entity.start) : lineSegment(entity.start, entity.end)];
      break;
    }
    case "ARC": {
      const sweep = normalizeArcSpan(entity.startAngle, entity.endAngle);
      const start = arcPoint(entity.center, entity.radius, entity.startAngle);
      const end = arcPoint(entity.center, entity.radius, entity.startAngle + sweep);
      const reversed = near !== undefined && pointDistance(near, end) < pointDistance(near, start);
      const length = entity.radius * sweep;
      segments = [
        reversed
          ? { kind: "arc", center: entity.center, radius: entity.radius, startAngle: entity.startAngle + sweep, sweep: -sweep, length }
          : { kind: "arc", center: entity.center, radius: entity.radius, startAngle: entity.startAngle, sweep, length },
      ];
      break;
    }
    case "CIRCLE": {
      const startAngle = near === undefined || (near.x === entity.center.x && near.y === entity.center.y) ? 0 : Math.atan2(near.y - entity.center.y, near.x - entity.center.x);
      segments = [{ kind: "arc", center: entity.center, radius: entity.radius, startAngle, sweep: Math.PI * 2, length: entity.radius * Math.PI * 2 }];
      closed = true;
      break;
    }
    case "LWPOLYLINE":
    case "POLYLINE": {
      const vertices = entity.vertices;
      if (vertices.length < 2) return null;
      closed = entity.closed;
      const ordered = !closed && near !== undefined && pointDistance(near, vertices[vertices.length - 1]) < pointDistance(near, vertices[0]) ? [...vertices].reverse() : vertices;
      segments = [];
      const count = closed ? ordered.length : ordered.length - 1;
      for (let index = 0; index < count; index++) {
        const segment = lineSegment(ordered[index], ordered[(index + 1) % ordered.length]);
        // 長さ 0 の区間(重なった頂点)は、向きが決まらないので除く
        if (segment.length > 0) segments.push(segment);
      }
      break;
    }
    default:
      return null;
  }
  const length = segments.reduce((sum, segment) => sum + segment.length, 0);
  if (!(length > 0) || !Number.isFinite(length)) return null;
  return { segments, closed, length };
}

/**
 * 経路の、始点からの道のり s の位置と、進む向き(接線の角度。ラジアン)。
 * 区間の継ぎ目(折れ線の角)ちょうどでは、手前の区間の向きにする。個数で割った道のりの丸め誤差で、角の手前・先に
 * わずかにずれても向きが入れ替わらないように、区間の長さの相対誤差 1e-9 までは、手前の区間の終わりとみなす
 */
export function pointOnPath(path: ArrayPath, s: number): { point: Point2D; angle: number } {
  let rest = Math.min(Math.max(s, 0), path.length);
  for (let index = 0; index < path.segments.length; index++) {
    const segment = path.segments[index];
    const last = index === path.segments.length - 1;
    if (rest > segment.length * (1 + LENGTH_EPSILON) && !last) {
      rest -= segment.length;
      continue;
    }
    const t = segment.length > 0 ? Math.min(rest / segment.length, 1) : 0;
    if (segment.kind === "line") {
      return {
        point: { x: segment.start.x + (segment.end.x - segment.start.x) * t, y: segment.start.y + (segment.end.y - segment.start.y) * t },
        angle: Math.atan2(segment.end.y - segment.start.y, segment.end.x - segment.start.x),
      };
    }
    const angle = segment.startAngle + segment.sweep * t;
    return { point: arcPoint(segment.center, segment.radius, angle), angle: angle + (segment.sweep >= 0 ? Math.PI / 2 : -Math.PI / 2) };
  }
  // 区間が無い経路は作らない(arrayPathOf が null を返す)ので、ここへは来ない
  throw new Error("経路に区間がありません");
}

/** 経路の上に並べる位置(始点からの道のり)。個数で等分する。開いた経路は両端に、閉じた経路は 1 周に等分する */
export function pathDistancesByCount(path: ArrayPath, count: number): number[] {
  const distances: number[] = [];
  const step = path.closed ? path.length / count : path.length / (count - 1);
  for (let index = 0; index < count; index++) distances.push(index === count - 1 && !path.closed ? path.length : step * index);
  return distances;
}

/** 間隔で並べるときの個数(始点から、経路の終わりまで。閉じた経路では、始点に戻る位置は含めない) */
export function pathCountBySpacing(path: ArrayPath, spacing: number): number {
  const ratio = path.length / spacing;
  if (path.closed) return Math.max(1, Math.ceil(ratio - LENGTH_EPSILON));
  return Math.floor(ratio + LENGTH_EPSILON) + 1;
}

/** 経路の上に並べる位置(始点からの道のり)。間隔ごとに置く */
export function pathDistancesBySpacing(path: ArrayPath, spacing: number): number[] {
  const count = pathCountBySpacing(path, spacing);
  const distances: number[] = [];
  for (let index = 0; index < count; index++) distances.push(Math.min(spacing * index, path.length));
  return distances;
}

/**
 * 経路配列の複写の行列。distances は並べる位置(始点からの道のり)で、道のり 0(選んだ図形そのもの)は除く。
 * align なら、図形の向きを、経路の向きに沿わせる(始点での向きからの回転を、置く位置を中心に加える)。
 */
export function pathArrayMatrices(path: ArrayPath, distances: readonly number[], align: boolean): Affine2D[] {
  const origin = pointOnPath(path, 0);
  const matrices: Affine2D[] = [];
  for (const s of distances) {
    if (s <= 0) continue;
    const at = pointOnPath(path, s);
    const moved = translationMatrix(at.point.x - origin.point.x, at.point.y - origin.point.y);
    matrices.push(align ? composeAffine(moved, rotationMatrix(at.point, at.angle - origin.angle)) : moved);
  }
  return matrices;
}
