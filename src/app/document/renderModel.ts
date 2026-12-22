// ドキュメントから、画面の描画・選択・スナップが使う描画用モデル(CadModel)を作る。
import { cadModelFromDocument } from "../../core/model";
import type { CadDocument, DeriveBounds } from "../../core/model";
import { computeAllEntityBounds, unionOfEntityBounds } from "../../core/spatial/entityBounds";
import { titleBlockInsert } from "../../core/layout/paperContent";
import { revisionTableEntities } from "../../core/layout/revisionTable";
import type { CadEntity, CadLayout, CadModel } from "../../types/cad";

/** 図形の範囲の求め方(本番も、テストも、同じものを使う) */
export const deriveBounds: DeriveBounds = (entities) => {
  const entityBounds = computeAllEntityBounds(entities);
  return { entityBounds, bounds: unionOfEntityBounds(entityBounds) };
};

export function renderModelFromDocument(document: CadDocument): CadModel {
  return cadModelFromDocument(document, deriveBounds);
}

/**
 * レイアウトの用紙の上に描くもの(表題欄。Phase 26。改訂表。Phase 32)の描画用モデル。座標は用紙の mm。どちらも無ければ null。
 * 属性の値は、案件情報から入れたもの。改訂表の行は、図面の改訂の表から作る(画面と PDF で同じ)
 */
export function paperModelFor(document: CadDocument, layout: CadLayout): CadModel | null {
  const insert = titleBlockInsert(document, layout);
  const entities: CadEntity[] = [];
  if (insert !== null) entities.push(insert);
  if (layout.revisionTable !== undefined) entities.push(...revisionTableEntities(layout.revisionTable, document.revisions));
  if (entities.length === 0) return null;
  const { entityBounds, bounds } = deriveBounds(entities);
  return {
    entities,
    entityBounds,
    layers: document.layers.slice(),
    lineTypes: [],
    ltScale: 1,
    bounds,
    stats: { totalEntityCount: entities.length, supportedEntityCount: entities.length, unsupportedEntityCount: 0, unsupportedBreakdown: {} },
  };
}
