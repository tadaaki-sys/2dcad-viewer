// ドキュメントから、画面の描画・選択・スナップが使う描画用モデル(CadModel)を作る。
import { cadModelFromDocument } from "../../core/model";
import type { CadDocument, DeriveBounds } from "../../core/model";
import { computeAllEntityBounds, unionOfEntityBounds } from "../../core/spatial/entityBounds";
import { titleBlockInsert } from "../../core/layout/paperContent";
import type { CadLayout, CadModel } from "../../types/cad";

/** 図形の範囲の求め方(本番も、テストも、同じものを使う) */
export const deriveBounds: DeriveBounds = (entities) => {
  const entityBounds = computeAllEntityBounds(entities);
  return { entityBounds, bounds: unionOfEntityBounds(entityBounds) };
};

export function renderModelFromDocument(document: CadDocument): CadModel {
  return cadModelFromDocument(document, deriveBounds);
}

/**
 * レイアウトの用紙の上に描くもの(表題欄。Phase 26)の描画用モデル。座標は用紙の mm。表題欄が無ければ null。
 * 属性の値は、案件情報から入れたもの(画面と PDF で同じ)
 */
export function paperModelFor(document: CadDocument, layout: CadLayout): CadModel | null {
  const insert = titleBlockInsert(document, layout);
  if (insert === null) return null;
  const entities = [insert];
  const { entityBounds, bounds } = deriveBounds(entities);
  return {
    entities,
    entityBounds,
    layers: document.layers.slice(),
    lineTypes: [],
    ltScale: 1,
    bounds,
    stats: { totalEntityCount: 1, supportedEntityCount: 1, unsupportedEntityCount: 0, unsupportedBreakdown: {} },
  };
}
