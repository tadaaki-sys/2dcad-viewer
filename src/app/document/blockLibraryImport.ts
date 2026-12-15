// ブロックライブラリ(Phase 20b)の1件を、図面に取り込んで、参照を置く。React にも画面にも依存しない。
// 定義(と入れ子)・図面に無いレイヤーの追加・参照の配置を、1つの変更(Undo は1段階)にする。
//
// 名前が図面と重なるとき:
//  - 最上位: mode = "useDrawing" なら、図面の定義をそのまま使う(取り込まない)。"redefine" なら、ライブラリの中身で定義し直す(その名前の参照すべてが変わる)。
//  - 入れ子: 図面の定義を使う(AutoCAD の、ファイルからの挿入と同じ。入れ子は定義し直さない)。
// レイヤー: 図面に同じ名前(大文字小文字を区別しない)のレイヤーがあれば、図面の設定を使う(ByLayer の属性は、図面のレイヤーに合わせる)。
// 無ければ、ライブラリの設定で作る(線種が図面の線種表に無ければ、実線のレイヤーにする)。破線は、図面の全体の線種尺度で作り直す。
import { attributeValuesError, initialAttributes, syncAttributes } from "../../core/block/blockAttributes";
import { syncParameters } from "../../core/block/parametric";
import { blockUses, leafCountOf, MAX_BLOCK_LEAVES } from "../../core/block/blockGeometry";
import { entryBlocks, layerFromLibrary } from "../../core/block/blockLibrary";
import type { LibraryConflictMode, LibraryEntry, LibraryLayer } from "../../core/block/blockLibrary";
import { validateInsertScale } from "../../core/block/blockRules";
import type { Change } from "../../core/history";
import { restyleEntityToLayer } from "../../core/layer/layerRules";
import { validateLayerName } from "../../core/layer/layerRules";
import { getBlock } from "../../core/model";
import type { CadDocument } from "../../core/model";
import { createDashFactory, entityDashScaleOf, lineTypeKeyOf } from "../../core/style/lineTypes";
import type { CadBlock, CadEntity, CadLayer, CadLineType, Point2D } from "../../types/cad";
import { cascadeBlocks, replacesForAll } from "./blocks";
import type { InsertStyle } from "./blocks";
import type { DocumentSession } from "./documentSession";
import type { EditOutcome } from "./editing";

const keyOf = (name: string): string => name.toUpperCase();
const fail = (message: string): EditOutcome => ({ ok: false, message });

/** 取り込む元(ライブラリの件・クリップボード)の、レイヤーの設定・線種・写したときの全体の線種尺度 */
export type ImportSource = { layers: readonly LibraryLayer[]; lineTypes: readonly CadLineType[]; ltScale: number };

/** 図形を図面へ取り込む準備(レイヤーの対応づけ・入れ子の定義・破線の作り直し)。最後に finish で、必要な変更と説明を得る */
type Importer = {
  /** 図形を、図面のレイヤー・定義・線種尺度に合わせた形にする(参照は、図面の定義か、新しく作る定義を指す) */
  convertEntities: (entities: readonly CadEntity[]) => CadEntity[];
  /** 定義の中身を変換した、新しい定義(名前はそのまま) */
  convertBlock: (block: CadBlock) => CadBlock;
  /** 取り込む元の定義に当たる、図面の定義(あれば図面のもの、無ければ新しく作る) */
  resolveBlock: (inner: CadBlock) => CadBlock;
  /** 失敗の理由(最初の1つ) */
  failure: () => string | null;
  /** 図面に新しく作る定義(名前の大文字 → 定義。内側が先) */
  created: Map<string, CadBlock>;
  /** レイヤーの追加の変更 */
  layerAdds: Change[];
  /** 取り込みの説明(使った図面の定義・作ったレイヤー・実線にしたレイヤー) */
  notes: () => string[];
};

/**
 * 取り込みの準備を作る。
 * 名前が図面と重なる定義は、図面の定義を使う(AutoCAD の、ファイルからの挿入・貼り付けと同じ)。
 * レイヤーは、図面に同じ名前(大文字小文字を区別しない)があれば図面の設定、無ければ取り込む元の設定で作る。
 * 元データとの対応(sourceRecord)・寸法の関連付け(refs)は外す(別の図面・図面の外では、意味を持たないため)。
 */
function createImporter(document: CadDocument, source: ImportSource): Importer {
  const layerByKey = new Map<string, CadLayer>();
  for (const layer of document.layers) if (!layerByKey.has(keyOf(layer.name))) layerByKey.set(keyOf(layer.name), layer);
  const lineTypeKeys = new Set(document.lineTypes.map((lineType) => lineTypeKeyOf(lineType.name)));
  const layerAdds: Change[] = [];
  const addedLayers: string[] = [];
  const dropped: string[] = [];
  const sourceLayers = new Map(source.layers.map((layer) => [layer.name, layer]));
  const resolveLayer = (name: string): CadLayer | string => {
    const found = layerByKey.get(keyOf(name));
    if (found !== undefined) return found;
    const setting = sourceLayers.get(name);
    if (setting === undefined) return `レイヤー「${name}」の設定がありません`;
    const checked = validateLayerName(name, document.layers);
    if (!checked.ok) return `レイヤー「${name}」を作れません: ${checked.error}`;
    let layer = layerFromLibrary({ ...setting, name: checked.value });
    if (layer.lineType !== undefined && !lineTypeKeys.has(lineTypeKeyOf(layer.lineType))) {
      dropped.push(`${layer.name}(${layer.lineType})`);
      const { lineType: _drop, ...rest } = layer;
      void _drop;
      layer = rest;
    }
    layerByKey.set(keyOf(name), layer);
    layerAdds.push({ kind: "layerAdd", layer, index: document.layers.length + layerAdds.length });
    addedLayers.push(layer.name);
    return layer;
  };

  // ---- 破線: 図面の線種表(無ければ取り込む元の線種)と、図面の全体の線種尺度で作り直す ----
  const table: CadLineType[] = [...document.lineTypes, ...source.lineTypes.filter((lineType) => !lineTypeKeys.has(lineTypeKeyOf(lineType.name)))];
  const dashes = createDashFactory(table, document.ltScale);
  const documentDashes = createDashFactory(document.lineTypes, document.ltScale);
  const rescale = (entity: CadEntity): CadEntity => {
    if (entity.type === "TEXT" || entity.type === "POINT" || entity.lineDash === undefined) return entity;
    const own = entity.lineTypeScale;
    const scale = typeof own === "number" && own > 0 ? own : entityDashScaleOf(entity.lineDash, source.ltScale);
    if (scale === null) return entity; // 寸法の破線など、線種の鍵でないものは、そのまま
    const next = dashes.make(entity.lineDash.name, scale);
    return next === undefined ? entity : ({ ...entity, lineDash: next } as CadEntity);
  };

  const created = new Map<string, CadBlock>();
  const usedDrawing: string[] = [];
  let failure: string | null = null;
  const convertEntities = (entities: readonly CadEntity[]): CadEntity[] =>
    entities.map((entity) => {
      const layer = resolveLayer(entity.layer);
      if (typeof layer === "string") {
        failure ??= layer;
        return entity;
      }
      const { sourceRecord: _record, ...plain } = entity;
      void _record;
      let next = plain as CadEntity;
      if (next.type === "DIMENSION" && next.refs !== undefined) {
        const { refs: _refs, ...rest } = next;
        void _refs;
        next = rest as CadEntity;
      }
      if (next.layer !== layer.name) next = { ...next, layer: layer.name } as CadEntity;
      // 参照の属性の値は、使う定義(図面の定義のこともある)の属性定義にそろえる(Phase 20d)
      // パラメトリックなブロックの値(Phase 27)も、使う定義のパラメータにそろえる
      if (next.type === "INSERT") next = syncParameters(syncAttributes({ ...next, block: resolveBlock(next.block) }));
      next = rescale(next);
      // ByLayer の属性は、図面のレイヤーの設定に合わせる(図面にあったレイヤーは、図面の設定が優先)
      return restyleEntityToLayer(next, layer, documentDashes);
    });
  const convertBlock = (block: CadBlock): CadBlock => ({ ...block, entities: convertEntities(block.entities) });
  const resolveBlock = (inner: CadBlock): CadBlock => {
    const key = keyOf(inner.name);
    const done = created.get(key);
    if (done !== undefined) return done;
    const existing = getBlock(document, inner.name);
    if (existing !== undefined) {
      if (!usedDrawing.includes(existing.name)) usedDrawing.push(existing.name);
      return existing;
    }
    const next = convertBlock(inner);
    created.set(key, next);
    return next;
  };
  const notes = (): string[] => {
    const list: string[] = [];
    if (usedDrawing.length > 0) list.push(`ブロック${usedDrawing.map((name) => `「${name}」`).join("")}は、図面の定義を使いました`);
    if (addedLayers.length > 0) list.push(`レイヤー${addedLayers.map((name) => `「${name}」`).join("")}を作りました`);
    if (dropped.length > 0) list.push(`図面に無い線種のため、レイヤー ${dropped.join("・")} は実線にしました`);
    return list;
  };
  return { convertEntities, convertBlock, resolveBlock, failure: () => failure, created, layerAdds, notes };
}

/** 新しく作る定義の追加の変更(図面のブロック表の末尾へ、内側から順に)。except の名前(大文字)は除く */
function blockAddsOf(document: CadDocument, created: ReadonlyMap<string, CadBlock>, except: string | null): Change[] {
  const adds: Change[] = [];
  let index = document.blocks.length;
  for (const [key, block] of created) if (key !== except) adds.push({ kind: "blockAdd", block, index: index++ });
  return adds;
}

/** 展開した図形の数の上限の検査。超えていれば、理由 */
function leafLimitError(entities: readonly CadEntity[]): string | null {
  const leaves = leafCountOf(entities);
  return leaves > MAX_BLOCK_LEAVES ? `入れ子を展開すると図形が ${leaves.toLocaleString()} 個になり、上限(${MAX_BLOCK_LEAVES.toLocaleString()} 個)を超えます` : null;
}

export type PreparedEntities = {
  /** レイヤーの追加と、新しく作る定義の追加(図形の追加は含まない) */
  changes: Change[];
  /** 図面に合わせた図形(ID は元のまま。置くときに付け直す) */
  entities: CadEntity[];
  notes: string[];
};

/**
 * 図形の並び(クリップボードの中身。Phase 20c)を、図面に取り込む準備。参照の定義は、図面に同じ名前があれば図面のもの、無ければ新しく作る。
 * 取り込めないときは、理由の文字列。
 */
export function prepareEntitiesImport(document: CadDocument, source: ImportSource, entities: readonly CadEntity[]): PreparedEntities | string {
  const importer = createImporter(document, source);
  const converted = importer.convertEntities(entities);
  const failure = importer.failure();
  if (failure !== null) return failure;
  for (const block of importer.created.values()) {
    const error = leafLimitError(block.entities);
    if (error !== null) return error;
  }
  return { changes: [...importer.layerAdds, ...blockAddsOf(document, importer.created, null)], entities: converted, notes: importer.notes() };
}

type Prepared = {
  changes: Change[];
  /** 図面に置く参照が指す定義(取り込んだ定義、または図面の定義) */
  target: CadBlock;
  /** 取り込みの説明(使った図面の定義・作ったレイヤーなど) */
  notes: string[];
  /** 定義し直したとき、向け直した図面の参照の数 */
  repointed: number;
};

/**
 * 件を、図面に取り込む変更を作る(参照の配置は含まない)。取り込めないときは、理由の文字列。
 * 変更の順: レイヤーの追加 → 入れ子の定義の追加 → 最上位の定義の追加(または定義し直しと、参照の向け直し)。
 */
export function prepareLibraryImport(document: CadDocument, entry: LibraryEntry, mode: LibraryConflictMode): Prepared | string {
  const source = entryBlocks(entry);
  const top = source.get(keyOf(entry.name));
  if (top === undefined) return `ライブラリのブロック「${entry.name}」が読めません`;
  const existingTop = getBlock(document, top.name);
  if (existingTop !== undefined && mode === "useDrawing") return { changes: [], target: existingTop, notes: [], repointed: 0 };

  const importer = createImporter(document, entry);
  let nextTop: CadBlock;
  if (existingTop === undefined) {
    nextTop = importer.resolveBlock(top);
  } else {
    // 定義し直す: 最上位だけ、ライブラリの中身で作る(入れ子は、図面にあれば図面の定義)。名前の書き方は、図面のまま
    nextTop = { ...importer.convertBlock(top), name: existingTop.name };
    if (blockUses(nextTop.entities, existingTop.name)) return `ブロック「${existingTop.name}」を定義し直せません: 図面の入れ子のブロックが、「${existingTop.name}」自身を含むことになります`;
  }
  const failure = importer.failure();
  if (failure !== null) return failure;
  const leafError = leafLimitError(nextTop.entities);
  if (leafError !== null) return leafError;

  const blockAdds = blockAddsOf(document, importer.created, existingTop === undefined ? null : keyOf(top.name));
  const notes = importer.notes().map((note) => (note.startsWith("ブロック") ? `入れ子の${note}` : note));
  if (existingTop === undefined) return { changes: [...importer.layerAdds, ...blockAdds], target: nextTop, notes, repointed: 0 };
  // 定義し直し: 入れ子の定義を足したあとの表で、最上位を置き換え、参照を向け直す
  const withAdds: CadDocument = { ...document, blocks: [...document.blocks, ...blockAdds.map((change) => (change as { block: CadBlock }).block)] };
  const cascade = cascadeBlocks(withAdds, new Map([[keyOf(existingTop.name), nextTop]]));
  const repoints = replacesForAll(document, cascade.repoint);
  const target = cascade.updated.get(keyOf(existingTop.name)) ?? nextTop;
  return { changes: [...importer.layerAdds, ...blockAdds, ...cascade.changes, ...repoints], target, notes, repointed: repoints.length };
}

/**
 * ライブラリの件を取り込み、その参照を置く(1つの変更。Undo は1段階)。position は、参照の挿入点(基準点が来る位置)。
 */
export function insertLibraryBlock(
  session: DocumentSession,
  entry: LibraryEntry,
  mode: LibraryConflictMode,
  position: Point2D,
  scale: number,
  rotation: number,
  style: InsertStyle,
  values?: Readonly<Record<string, string>>,
): EditOutcome {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return fail("挿入できませんでした: 挿入点が正しくありません");
  const checkedScale = validateInsertScale(scale);
  if (!checkedScale.ok) return fail(`挿入できませんでした: ${checkedScale.error}`);
  if (!Number.isFinite(rotation)) return fail("挿入できませんでした: 回転角が正しくありません");
  const valuesError = attributeValuesError(values);
  if (valuesError !== null) return fail(`挿入できませんでした: ${valuesError}`);
  let prepared: Prepared | string;
  try {
    prepared = prepareLibraryImport(session.document, entry, mode);
  } catch (error) {
    return fail(`挿入できませんでした: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof prepared === "string") return fail(`挿入できませんでした: ${prepared}`);
  const attributes = initialAttributes(prepared.target, values);
  const insert: CadEntity = {
    id: session.allocateEntityId(),
    type: "INSERT",
    layer: style.layer,
    color: style.color,
    ...(style.lineDash === undefined ? {} : { lineDash: style.lineDash }),
    ...(style.lineWeight === undefined ? {} : { lineWeight: style.lineWeight }),
    ...(style.byLayer === undefined ? {} : { byLayer: style.byLayer }),
    block: prepared.target,
    position: { x: position.x, y: position.y },
    rotation,
    scale: checkedScale.value,
    ...(attributes === undefined ? {} : { attributes }),
  };
  const name = prepared.target.name;
  const imported = prepared.changes.length > 0;
  const redefined = mode === "redefine" && prepared.changes.some((change) => change.kind === "blockReplace");
  const label = redefined ? `ライブラリのブロック「${name}」で定義し直して挿入` : imported ? `ライブラリからブロック「${name}」を挿入` : `ブロック「${name}」を挿入`;
  const outcome = session.apply({ label, changes: [...prepared.changes, { kind: "add", entity: insert, index: session.document.entities.length }] });
  if (!outcome.ok) return fail(`挿入できませんでした: ${outcome.error}`);
  const head = redefined
    ? `ライブラリの内容で、ブロック「${name}」を定義し直して挿入しました${prepared.repointed > 0 ? `(図面の参照 ${prepared.repointed} 個にも反映しました)` : ""}`
    : imported
      ? `ライブラリから、ブロック「${name}」を挿入しました`
      : `ブロック「${name}」を挿入しました(図面の定義を使いました)`;
  return { ok: true, message: [head, ...prepared.notes].join("。") };
}
