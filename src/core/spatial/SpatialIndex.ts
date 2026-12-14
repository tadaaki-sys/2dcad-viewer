import type { CadBounds, CadModel } from "../../types/cad";
import { SpatialGrid } from "./SpatialGrid";

/** 図形ごとのバウンディングボックスと、それを引く格子。選択・スナップ・描画で共有する */
export type SpatialIndex = {
  entityBounds: Float64Array;
  grid: SpatialGrid;
  worldBounds: CadBounds | null;
};

export function buildSpatialIndex(model: Pick<CadModel, "entityBounds" | "bounds">): SpatialIndex {
  return {
    entityBounds: model.entityBounds,
    grid: new SpatialGrid(model.entityBounds, model.bounds),
    worldBounds: model.bounds,
  };
}

const indexCache = new WeakMap<object, SpatialIndex>();

/**
 * モデルの索引を、モデルごとに1回だけ作る(モデルのタブとレイアウトのタブ(Phase 24)で、同じ索引を使う)。
 * モデルは作り直すと別のオブジェクトになるので、古い索引は使われない(WeakMap なので、古いモデルと一緒に捨てられる)
 */
export function spatialIndexFor(model: Pick<CadModel, "entityBounds" | "bounds">): SpatialIndex {
  let index = indexCache.get(model);
  if (index === undefined) {
    index = buildSpatialIndex(model);
    indexCache.set(model, index);
  }
  return index;
}
