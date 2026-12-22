// 図面差分(DIFF。Phase 33)の、画面の側の手助け(結果の 1 行の説明・件の場所)。比べるのは core/diff/drawingDiff.ts(ワーカーで動く)
import { DIFF_KIND_LABELS, DIFF_KINDS } from "../../core/diff/drawingDiff";
import type { DiffItem, DrawingDiff } from "../../core/diff/drawingDiff";
import { BOUNDS_STRIDE, computeAllEntityBounds } from "../../core/spatial/entityBounds";
import type { CadModel, Point2D } from "../../types/cad";

export type DiffBounds = { min: Point2D; max: Point2D };

/** 差分の結果の 1 行の説明(コマンドラインに出す) */
export function diffSummary(diff: DrawingDiff, fileName: string): string {
  const parts = DIFF_KINDS.filter((kind) => diff.counts[kind] > 0).map((kind) => `${DIFF_KIND_LABELS[kind]} ${diff.counts[kind]}`);
  const body = parts.length === 0 ? "違いはありません" : parts.join("・");
  const how = diff.matchedById ? "" : "。ID が合わないため、形で対応させました";
  return `図面差分(相手: ${fileName}): ${body}(変わらない図形 ${diff.unchanged}${how})`;
}

/**
 * 件の場所(今の図面の図形と、相手の図形の範囲を合わせたもの)。どちらも求められなければ null。
 * 今の図面の図形は、描画用モデルの範囲を使う(ID で探す)
 */
export function diffItemBounds(item: DiffItem, model: CadModel): DiffBounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (bounds: ArrayLike<number>, o: number) => {
    const [x0, y0, x1, y1] = [bounds[o], bounds[o + 1], bounds[o + 2], bounds[o + 3]];
    if (!(Number.isFinite(x0) && Number.isFinite(y0) && Number.isFinite(x1) && Number.isFinite(y1))) return;
    minX = Math.min(minX, x0);
    minY = Math.min(minY, y0);
    maxX = Math.max(maxX, x1);
    maxY = Math.max(maxY, y1);
  };
  if (item.currentId !== null) {
    const index = model.entities.findIndex((entity) => entity.id === item.currentId);
    if (index >= 0) add(model.entityBounds, index * BOUNDS_STRIDE);
  }
  if (item.other !== null) add(computeAllEntityBounds([item.other]), 0);
  return minX <= maxX && minY <= maxY ? { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } } : null;
}
