// 拘束の、図面の上の記号(表示だけ。図面のデータには入れない)。
// - 図形ごとに、付いた拘束の記号(― | ∥ ⊥ ◎ T)を並べる。2 つの図形を指す拘束は、相手が分かるように拘束の番号を添える
//   線は線の中点のそば、円・円弧は円の上(円弧は弧の中央)の外側
// - 一致(●)は、重なっている点のそばに、拘束ごとに 1 つ
// - 駆動寸法(Phase 36)は、寸法の数値の手前に「駆動」の印(印刷・DXF には出さない)
// - 食い違う拘束(Phase 37)の記号は、赤く描く(conflict)。1 つの図形に並んだ記号は、食い違う拘束の分だけ赤くする(segments)
import type { CadConstraint, CadDimension, CadEntity, Point2D } from "../../types/cad";
import { layoutDimension } from "../dimension/dimensionGeometry";
import { measureTextBlock } from "../text/textLayout";
import { constraintPointAt, CONSTRAINT_SYMBOLS } from "./constraints";

export type ConstraintMark = {
  /** 図形の ID・レイヤー(非表示のレイヤーの図形には描かない) */
  lineId: string;
  layer: string;
  /** 一致の記号: もう一方の図形のレイヤー(どちらかが表示されていれば描く) */
  otherLayer?: string;
  /**
   * 記号を置く向きを表す短い線分。記号は、この線分の中点から、画面で線分の右側(start → end の向きに対して)へ少し離して描く
   * (線は線そのもの。円・円弧は、外側が右になるように置いた、接線の向きの短い線分)
   */
  start: Point2D;
  end: Point2D;
  /** 例: 「― ∥3」 */
  text: string;
  /** 食い違う拘束の記号を含む(Phase 37。赤く描く) */
  conflict?: boolean;
  /** 記号ごとの、食い違うかどうか(conflict のときだけ。つなぐと text になる。区切りの空白は含まない) */
  segments?: readonly { text: string; conflict: boolean }[];
};

/** 記号の文字(2 つの図形を指す拘束は「∥3」のように、拘束の番号を添える) */
export function constraintMarkText(constraint: CadConstraint): string {
  const symbol = CONSTRAINT_SYMBOLS[constraint.kind];
  return constraint.entities.length === 1 ? symbol : `${symbol}${constraint.id.slice(1)}`;
}

/** 点 p で、外向き o(単位ベクトル)の側に記号が来る、短い線分 */
function segmentFacing(p: Point2D, o: Point2D, size: number): { start: Point2D; end: Point2D } {
  const d = { x: -o.y * size, y: o.x * size };
  return { start: { x: p.x - d.x, y: p.y - d.y }, end: { x: p.x + d.x, y: p.y + d.y } };
}

/** 図形の記号を置く場所(置けない図形は null) */
function placeOf(entity: CadEntity): { start: Point2D; end: Point2D } | null {
  if (entity.type === "LINE") return { start: entity.start, end: entity.end };
  if (entity.type === "CIRCLE" || entity.type === "ARC") {
    let angle = Math.PI / 2;
    if (entity.type === "ARC") {
      const mid = constraintPointAt(entity, "start");
      const end = constraintPointAt(entity, "end");
      if (mid !== null && end !== null) {
        // 弧の中央: 始点と終点の角度の間(反時計回り)
        const a0 = Math.atan2(mid.y - entity.center.y, mid.x - entity.center.x);
        let a1 = Math.atan2(end.y - entity.center.y, end.x - entity.center.x);
        if (a1 <= a0) a1 += Math.PI * 2;
        angle = (a0 + a1) / 2;
      }
    }
    const o = { x: Math.cos(angle), y: Math.sin(angle) };
    const p = { x: entity.center.x + o.x * entity.radius, y: entity.center.y + o.y * entity.radius };
    return segmentFacing(p, o, Math.max(entity.radius, 1e-9) * 0.01);
  }
  return null;
}

/** 駆動寸法の印の文字 */
export const DRIVING_MARK_TEXT = "駆動";

/**
 * 駆動寸法の印を置く場所: 寸法の数値の、文字の向きの手前(左)。記号を描く側(線分の左。画面で一定の距離)が、文字の手前になる向きの、短い線分
 */
function drivingMarkPlace(dimension: CadDimension): { start: Point2D; end: Point2D } | null {
  const layout = layoutDimension(dimension);
  if (layout === null) return null;
  const { position, rotation, height, text, verticalAlign } = layout.text;
  const dir = { x: Math.cos(rotation), y: Math.sin(rotation) };
  const up = { x: -dir.y, y: dir.x };
  const width = measureTextBlock({ text, height, boxWidth: undefined, widthFactor: undefined, isMText: false }).width;
  const lift = verticalAlign === "bottom" ? height / 2 : 0;
  const back = width / 2 + height;
  const p = { x: position.x + up.x * lift - dir.x * back, y: position.y + up.y * lift - dir.y * back };
  // 線分の向き = 文字の向きを -90° 回した向き(画面で、その左 = 文字の手前)
  const size = Math.max(height, 1e-9) * 0.01;
  const along = { x: dir.y * size, y: -dir.x * size };
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  return { start: { x: p.x - along.x, y: p.y - along.y }, end: { x: p.x + along.x, y: p.y + along.y } };
}

/** 図面の拘束から、記号を作る(図形が無い拘束は除く) */
export function constraintMarksOf(constraints: readonly CadConstraint[], lookup: (id: string) => CadEntity | undefined, conflictIds?: ReadonlySet<string>): ConstraintMark[] {
  const texts = new Map<string, { text: string; conflict: boolean }[]>();
  const isConflict = (constraint: CadConstraint): boolean => conflictIds?.has(constraint.id) === true;
  const flag = (constraint: CadConstraint) => (isConflict(constraint) ? { conflict: true } : {});
  const marks: ConstraintMark[] = [];
  for (const constraint of constraints) {
    // 駆動寸法(Phase 36)は、寸法の数値の前に印を描く(図形には記号を付けない)
    if (constraint.kind === "dimension") {
      const dimension = lookup(constraint.entities[0]);
      const place = dimension?.type === "DIMENSION" ? drivingMarkPlace(dimension) : null;
      if (dimension !== undefined && place !== null) marks.push({ lineId: dimension.id, layer: dimension.layer, ...place, text: DRIVING_MARK_TEXT, ...flag(constraint) });
      continue;
    }
    if (constraint.kind === "coincident") {
      const entity = lookup(constraint.entities[0]);
      const point = entity === undefined || constraint.points === undefined ? null : constraintPointAt(entity, constraint.points[0]);
      if (entity === undefined || point === null) continue;
      // 点の右上へ
      const facing = segmentFacing(point, { x: Math.SQRT1_2, y: Math.SQRT1_2 }, 1e-6);
      const other = lookup(constraint.entities[1]);
      marks.push({ lineId: entity.id, layer: entity.layer, ...(other !== undefined && other.layer !== entity.layer ? { otherLayer: other.layer } : {}), ...facing, text: constraintMarkText(constraint), ...flag(constraint) });
      continue;
    }
    for (const id of constraint.entities) {
      const part = { text: constraintMarkText(constraint), conflict: isConflict(constraint) };
      const list = texts.get(id);
      if (list === undefined) texts.set(id, [part]);
      else list.push(part);
    }
  }
  for (const [id, list] of texts) {
    const entity = lookup(id);
    if (entity === undefined) continue;
    const place = placeOf(entity);
    if (place === null) continue;
    const text = list.map((part) => part.text).join(" ");
    marks.push(list.some((part) => part.conflict) ? { lineId: id, layer: entity.layer, ...place, text, conflict: true, segments: list } : { lineId: id, layer: entity.layer, ...place, text });
  }
  return marks;
}
