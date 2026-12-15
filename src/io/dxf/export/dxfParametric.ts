// DXF 書き出しの前の、パラメトリックなブロック(Phase 27)の直し: DXF にはパラメータを書けないので、
// 寸法(パラメータの値の組)ごとに、伸び縮みさせた形の、ふつうのブロック(名前「元の名前$L5000W800」)を作り、参照をそれに向ける。
// 作図した寸法のままの参照は、元のブロック(パラメトリックの設定を外したもの)を指す。図面のデータは変えない(書き出す形を、別に作る)。
import { MAX_BLOCK_NAME_LENGTH, uniqueBlockName } from "../../../core/block/blockRules";
import { effectiveBlock, formatParameter, parameterValues } from "../../../core/block/parametric";
import type { CadDocument } from "../../../core/model";
import type { CadBlock, CadEntity, CadInsert } from "../../../types/cad";

/** パラメトリックなブロックの参照があるか(書き出しの画面の知らせに使う)。数 = 図面に置いた参照の数 */
export function parametricInsertCount(document: CadDocument): number {
  return document.entities.filter((entity) => entity.type === "INSERT" && entity.block.parametric !== undefined).length;
}

/** 書き出しの画面の知らせ */
export function parametricExportWarnings(document: CadDocument): string[] {
  const count = parametricInsertCount(document);
  if (count === 0) return [];
  return [`パラメトリックなブロックの参照 ${count} 個は、寸法ごとのふつうのブロック(例:「コンベヤ_標準$L5000W800」)として書き出します。DXF では L・W などのパラメータは保たれません(プロジェクトファイルには保存されます)`];
}

const plainBlock = (block: CadBlock): CadBlock => {
  if (block.parametric === undefined) return block;
  const { parametric: _parametric, ...rest } = block;
  void _parametric;
  return rest;
};

const withoutParameters = (insert: CadInsert): CadInsert => {
  if (insert.parameters === undefined) return insert;
  const { parameters: _parameters, ...rest } = insert;
  void _parameters;
  return rest;
};

/** 書き出す形にした図面と、書き出しの知らせ */
export type PreparedParametric = { document: CadDocument; notes: string[] };

/** 図面のパラメトリックなブロックを、書き出す形に直す。パラメトリックなブロックが無ければ、図面をそのまま返す */
export function prepareParametricForExport(document: CadDocument): PreparedParametric {
  if (!document.blocks.some((block) => block.parametric !== undefined)) return { document, notes: [] };
  const taken = new Set(document.blocks.map((block) => block.name.toUpperCase()));
  for (const reference of document.references) taken.add(reference.name.toUpperCase());
  const converted = new Map<CadBlock, CadBlock>();
  const variants = new Map<string, CadBlock>();
  const added: CadBlock[] = [];

  const convertEntities = (entities: readonly CadEntity[]): readonly CadEntity[] => {
    let changed = false;
    const next = entities.map((entity) => {
      const mapped = convertEntity(entity);
      if (mapped !== entity) changed = true;
      return mapped;
    });
    return changed ? next : entities;
  };
  // 定義の中の参照も直した、パラメトリックの設定を外した定義(同じ定義は、同じオブジェクト)
  const convertBlock = (block: CadBlock): CadBlock => {
    const done = converted.get(block);
    if (done !== undefined) return done;
    const entities = convertEntities(block.entities);
    const base = plainBlock(block);
    const next = entities === block.entities ? base : { ...base, entities };
    converted.set(block, next);
    return next;
  };
  const variantOf = (insert: CadInsert, shaped: CadBlock): CadBlock => {
    const values = parameterValues(insert);
    const suffix = insert.block.parametric!.parameters.map((parameter) => `${parameter.name}${formatParameter(values[parameter.name])}`).join("");
    // 同じ寸法かどうかは、丸めた表示ではなく、実際の値で決める(名前が同じになっても、別の形は別のブロックにする)
    const key = `${insert.block.name.toUpperCase()}$${insert.block.parametric!.parameters.map((parameter) => values[parameter.name]).join("|")}`;
    const found = variants.get(key);
    if (found !== undefined) return found;
    // DXF の名前に使えるよう、小数点は「_」にする
    const wanted = `${insert.block.name}$${suffix.replace(/\./g, "_")}`.slice(0, MAX_BLOCK_NAME_LENGTH);
    const name = taken.has(wanted.toUpperCase()) ? uniqueBlockName(wanted, taken) : wanted;
    taken.add(name.toUpperCase());
    const variant: CadBlock = { ...plainBlock(shaped), name, entities: convertEntities(shaped.entities) };
    variants.set(key, variant);
    added.push(variant);
    return variant;
  };
  function convertEntity(entity: CadEntity): CadEntity {
    if (entity.type !== "INSERT" || entity.xref !== undefined) return entity;
    const shaped = effectiveBlock(entity);
    const block = shaped === entity.block ? convertBlock(entity.block) : variantOf(entity, shaped);
    if (block === entity.block && entity.parameters === undefined) return entity;
    return { ...withoutParameters(entity), block };
  }

  const entities = convertEntities(document.entities);
  const blocks = document.blocks.map(convertBlock);
  const notes = added.length === 0 ? [] : [`パラメトリックなブロックを、寸法ごとのふつうのブロック ${added.length} 個(${added.map((block) => block.name).join("・")})として書き出しました`];
  // 図形の ID・並びは変えないので、図面の索引は、そのまま使える
  return { document: { ...document, entities: entities as CadEntity[], blocks: [...blocks, ...added] }, notes };
}
