// 図面差分(Phase 33)の、図面の上の印。比べている間だけ描く(図面のデータには入れない)。
// 追加 = 緑、変更 = 橙(選択のハイライトの黄と見分けるため)、削除 = 赤。削除した図形と、変更する前の図形は、相手の図形を薄く(破線で)描く
import type { CadEntity } from "../../types/cad";
import { BOUNDS_STRIDE, computeAllEntityBounds } from "../spatial/entityBounds";
import type { DiffItem, DiffKind, DrawingDiff } from "./drawingDiff";

export const DIFF_ADDED_COLOR = "#3ad46b";
export const DIFF_CHANGED_COLOR = "#ff9f1a";
export const DIFF_DELETED_COLOR = "#ff5252";

/** 相手の図形(薄く描く)。bounds = 範囲 [最小x, 最小y, 最大x, 最大y](画面の外を省くため) */
export type DiffGhost = { entity: CadEntity; color: string; bounds: readonly [number, number, number, number] };

export type DiffMarks = {
  /** 今の図面の図形の色(ID ごと) */
  colorById: ReadonlyMap<string, string>;
  ghosts: readonly DiffGhost[];
};

/** 件が、表示する種類(絞り込み)に入るか */
export function itemShown(item: DiffItem, kinds: ReadonlySet<DiffKind>): boolean {
  return item.kinds.some((kind) => kinds.has(kind));
}

type Bounds = readonly [number, number, number, number];

/** 相手の図形の範囲(絞り込みを変えるたびに求め直さないように、図形ごとに覚えておく) */
const boundsCache = new WeakMap<CadEntity, Bounds>();

/** 差分の印を作る(kinds = 表示する種類。絞り込みに合わせる) */
export function diffMarksOf(diff: DrawingDiff, kinds: ReadonlySet<DiffKind>): DiffMarks {
  const colorById = new Map<string, string>();
  const ghostEntities: CadEntity[] = [];
  const ghostColors: string[] = [];
  for (const item of diff.items) {
    if (!itemShown(item, kinds)) continue;
    const added = item.kinds[0] === "added";
    const deleted = item.kinds[0] === "deleted";
    if (item.currentId !== null) colorById.set(item.currentId, added ? DIFF_ADDED_COLOR : DIFF_CHANGED_COLOR);
    if (item.other !== null) {
      ghostEntities.push(item.other);
      ghostColors.push(deleted ? DIFF_DELETED_COLOR : DIFF_CHANGED_COLOR);
    }
  }
  const missing = ghostEntities.filter((entity) => !boundsCache.has(entity));
  if (missing.length > 0) {
    const bounds = computeAllEntityBounds(missing);
    missing.forEach((entity, index) => {
      const o = index * BOUNDS_STRIDE;
      boundsCache.set(entity, [bounds[o], bounds[o + 1], bounds[o + 2], bounds[o + 3]]);
    });
  }
  const ghosts: DiffGhost[] = ghostEntities.map((entity, index) => ({ entity, color: ghostColors[index], bounds: boundsCache.get(entity) as Bounds }));
  return { colorById, ghosts };
}
