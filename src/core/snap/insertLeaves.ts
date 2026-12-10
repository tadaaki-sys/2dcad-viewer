// 吸着のために、参照(INSERT)を中身へ展開するとき、カーソルの近くの中身だけに絞る(Phase 23)。
// 外部参照は、大きな図面(数十万の図形)を中身に持つことがあり、カーソルを動かすたびに全部の中身を調べると重いため。
// 中身ごとの範囲は、参照ごとに1回だけ求めて覚えておく(参照は、変更のたびに新しいオブジェクトになるので、古くならない)。
import { flattenInsert, visibleLeaves } from "../block/blockGeometry";
import { BOUNDS_STRIDE, computeAllEntityBounds } from "../spatial/entityBounds";
import type { CadEntity, CadInsert } from "../../types/cad";

/** 中身がこの数以下の参照は、絞らずに全部を使う(絞る手間のほうが大きいため) */
export const LEAF_FILTER_THRESHOLD = 256;

export type QueryBox = { minX: number; minY: number; maxX: number; maxY: number };

const leafBoundsCache = new WeakMap<readonly CadEntity[], Float64Array>();

function boundsOf(leaves: readonly CadEntity[]): Float64Array {
  let bounds = leafBoundsCache.get(leaves);
  if (bounds === undefined) {
    bounds = computeAllEntityBounds(leaves);
    leafBoundsCache.set(leaves, bounds);
  }
  return bounds;
}

/**
 * 参照の中身(表示するもの)のうち、範囲が box に触れるもの。withCenters なら、中心が box の中にある円弧・楕円も含める
 * (中心の吸着: 円弧の範囲は、中心を含まないことがあるため)。
 */
function leavesNear(insert: CadInsert, visibleLayerNames: ReadonlySet<string>, box: QueryBox, withCenters: boolean): readonly CadEntity[] {
  const leaves = visibleLeaves(insert, visibleLayerNames);
  if (leaves.length <= LEAF_FILTER_THRESHOLD) return leaves;
  // 表示するものが全部の中身と同じ一覧なら、覚えておいた範囲を使う(ふつうは同じ)
  const bounds = leaves === flattenInsert(insert) || leafBoundsCache.has(leaves) ? boundsOf(leaves) : computeAllEntityBounds(leaves);
  const result: CadEntity[] = [];
  for (let i = 0, o = 0; i < leaves.length; i++, o += BOUNDS_STRIDE) {
    if (bounds[o] <= box.maxX && bounds[o + 2] >= box.minX && bounds[o + 1] <= box.maxY && bounds[o + 3] >= box.minY) {
      result.push(leaves[i]);
      continue;
    }
    if (!withCenters) continue;
    const leaf = leaves[i];
    if ((leaf.type === "ARC" || leaf.type === "ELLIPSE") && leaf.center.x >= box.minX && leaf.center.x <= box.maxX && leaf.center.y >= box.minY && leaf.center.y <= box.maxY) result.push(leaf);
  }
  return result;
}

/** flattenVisibleEntities の、カーソルの近く(box)だけの版。参照でない図形は、そのまま */
export function flattenVisibleEntitiesNear(entities: readonly CadEntity[], visibleLayerNames: ReadonlySet<string>, box: QueryBox, withCenters = false): readonly CadEntity[] {
  if (!entities.some((entity) => entity.type === "INSERT")) return entities;
  const result: CadEntity[] = [];
  for (const entity of entities) {
    if (entity.type !== "INSERT") result.push(entity);
    else for (const leaf of leavesNear(entity, visibleLayerNames, box, withCenters)) result.push(leaf);
  }
  return result;
}
