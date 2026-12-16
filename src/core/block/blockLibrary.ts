// ブロックライブラリ(Phase 20b)の1件の形と、ライブラリファイル(.json)の書き出し・読み込み。
// 画面にも保存先(ブラウザの IndexedDB)にも依存しない純粋な処理。ライブラリは、図面とは別のもの(図面の Undo には入らない)。
//
// 1件 = 1つのブロック(最上位)と、その中で使っている入れ子の定義・レイヤーの設定・線種、の写し。図面に置くときは、写しから定義を作る
// (ライブラリをあとで直しても、置いたブロックは変わらない)。
import type { CadDocument } from "../model";
import type { CadBlock, CadBlockPoint, CadEntity, CadLayer, CadLineType } from "../../types/cad";
import { asArray, asColor, asNumber, asObject, asPoint, asString, entityFromJson, entityToJson, JsonFormatError, parametricToJson, readParametric } from "../model/entityJson";
import { blockLeafCount, MAX_BLOCK_DEPTH, MAX_BLOCK_LEAVES } from "./blockGeometry";
import { attributeRulesError } from "./blockAttributes";
import { insertParametersProblem } from "./parametric";
import { MAX_BASE_POINTS, validateBasePointName, validateBlockCategory, validateBlockName } from "./blockRules";

/** ライブラリファイルの印と、形式の版 */
export const LIBRARY_FILE_FORMAT = "cad-viewer-block-library";
/** 版 2 = パラメトリックな設定(Phase 27b。定義の parametric)を持てる。版 1 のファイルも読める(書き出しは、いつも版 2) */
export const LIBRARY_FILE_VERSION = 2;
const READABLE_VERSIONS: readonly unknown[] = [1, 2];
/** 1件に入れられる定義の数(最上位と入れ子)の上限 */
export const MAX_ENTRY_BLOCKS = 1000;
/** 1つの定義の中身(1段)の図形の数の上限 */
export const MAX_ENTRY_ENTITIES = 1_000_000;
/** ライブラリファイルに入れられる件数の上限 */
export const MAX_LIBRARY_ENTRIES = 10_000;
/** ライブラリファイルの文字数の上限(画面の側では、読む前にファイルの大きさ 50MB で断る。ここは、ほかの呼び出し元のための守り) */
export const MAX_LIBRARY_FILE_CHARS = 50 * 1024 * 1024;
/** 入れ子を展開したときの点の数(折れ線・スプラインは点の数、ほかの図形は1)の上限。図形の数の上限だけでは、点の多い折れ線を入れ子で重ねたとき、描画が止まるため */
export const MAX_EXPANDED_POINTS = 10_000_000;
/** 入れ子の倍率を掛け合わせた値の上限(深い入れ子で座標が有限でなくなるのを防ぐ) */
export const MAX_EXPANDED_MAGNIFICATION = 1e9;

/** ライブラリの中の、定義1つ(JSON の形。中身の参照は、定義の名前で書く) */
export type LibraryBlockJson = {
  name: string;
  category?: string;
  basePoint: { x: number; y: number };
  basePoints?: CadBlockPoint[];
  /** パラメトリックな設定(Phase 27b。entityJson の parametricToJson の形) */
  parametric?: Record<string, unknown>;
  entities: Record<string, unknown>[];
};

/** レイヤーの設定(表示・ロックは持たない) */
export type LibraryLayer = { name: string; color: string; lineType?: string; lineWeight?: number };

/** ライブラリの1件(JSON の形。ブラウザの保存とファイルで、同じ形) */
export type LibraryEntry = {
  /** 最上位のブロックの名前(blocks の中の1つ) */
  name: string;
  /** 定義(最上位と、その中で使う入れ子。入れ子の内側が先) */
  blocks: LibraryBlockJson[];
  /** 中身が使うレイヤーの設定(図面に無いレイヤーは、置くときに、この設定で作る) */
  layers: LibraryLayer[];
  /** 中身の破線の線種(図面に無い線種の破線を、作り直すため) */
  lineTypes: CadLineType[];
  /** 写したときの、図面の全体の線種尺度(破線の長さから、図形ごとの尺度を取り戻すため) */
  ltScale: number;
  /** 登録した日時(ISO 8601) */
  savedAt: string;
};

/** ライブラリから置くとき、図面に同じ名前のブロックがあるときの扱い。useDrawing = 図面の定義を使う、redefine = ライブラリの中身で定義し直す */
export type LibraryConflictMode = "useDrawing" | "redefine";

const keyOf = (name: string): string => name.toUpperCase();

/** 件の最上位の定義 */
export function topBlockOf(entry: LibraryEntry): LibraryBlockJson {
  return entry.blocks.find((block) => keyOf(block.name) === keyOf(entry.name)) as LibraryBlockJson;
}

/** 件の分類(最上位の定義の分類。無ければ null) */
export function entryCategory(entry: LibraryEntry): string | null {
  return topBlockOf(entry).category ?? null;
}

/** 定義を、内側から順に(中身の参照が指す定義を、先に)、図形の並び entities の参照から届くものだけ集める */
function reachableInnerFirst(entities: readonly CadEntity[]): CadBlock[] {
  const order: CadBlock[] = [];
  const seen = new Set<CadBlock>();
  const visit = (current: CadBlock, depth: number): void => {
    if (seen.has(current) || depth >= MAX_BLOCK_DEPTH) return;
    seen.add(current);
    for (const entity of current.entities) if (entity.type === "INSERT") visit(entity.block, depth + 1);
    order.push(current);
  };
  for (const entity of entities) if (entity.type === "INSERT") visit(entity.block, 1);
  return order;
}

/** 図形の並びと、その参照から届く定義(内側が先)・それらが使うレイヤーの設定(表示・ロックは写さない)・破線の線種。ライブラリの件・クリップボード(Phase 20c)で使う */
export type StyleSource = { blocks: CadBlock[]; layers: LibraryLayer[]; lineTypes: CadLineType[] };

export function styleSourceOf(document: CadDocument, entities: readonly CadEntity[]): StyleSource {
  const blocks = reachableInnerFirst(entities);
  const layerNames = new Set<string>();
  const dashNames = new Set<string>();
  const note = (entity: CadEntity): void => {
    layerNames.add(entity.layer);
    if (entity.type !== "TEXT" && entity.lineDash !== undefined) dashNames.add(keyOf(entity.lineDash.name));
  };
  for (const entity of entities) note(entity);
  for (const block of blocks) for (const entity of block.entities) note(entity);
  const layers: LibraryLayer[] = [];
  for (const layer of document.layers) {
    if (!layerNames.has(layer.name)) continue;
    if (layer.lineType !== undefined) dashNames.add(keyOf(layer.lineType));
    layers.push({
      name: layer.name,
      color: layer.color,
      ...(layer.lineType === undefined ? {} : { lineType: layer.lineType }),
      ...(layer.lineWeight === undefined ? {} : { lineWeight: layer.lineWeight }),
    });
  }
  const lineTypes = document.lineTypes.filter((lineType) => lineType.elements.length > 0 && dashNames.has(keyOf(lineType.name))).map((lineType) => ({ name: lineType.name, elements: lineType.elements.slice() }));
  return { blocks, layers, lineTypes };
}

function blockToJson(block: CadBlock): LibraryBlockJson {
  return {
    name: block.name,
    ...(block.category === undefined ? {} : { category: block.category }),
    basePoint: { x: block.basePoint.x, y: block.basePoint.y },
    ...(block.basePoints === undefined || block.basePoints.length === 0 ? {} : { basePoints: block.basePoints.map((p) => ({ name: p.name, point: { x: p.point.x, y: p.point.y } })) }),
    ...(block.parametric === undefined ? {} : { parametric: parametricToJson(block.parametric) }),
    entities: block.entities.map(entityToJson),
  };
}

/**
 * 図面のブロックを、ライブラリの1件にする(入れ子の定義・使っているレイヤーの設定・破線の線種も写す)。
 * ブロックが無ければ null。
 */
export function entryFromDocument(document: CadDocument, blockName: string, savedAt: string): LibraryEntry | null {
  const top = document.blocks.find((block) => keyOf(block.name) === keyOf(blockName.trim()));
  if (top === undefined) return null;
  // 最上位を1つの参照として扱うと、最上位とその入れ子が、内側から順に集まる
  const { blocks, layers, lineTypes } = styleSourceOf(document, [{ id: "top", type: "INSERT", layer: "0", color: "#ffffff", block: top, position: top.basePoint, rotation: 0, scale: 1 }]);
  return { name: top.name, blocks: blocks.map(blockToJson), layers: layers.filter((layer) => blocks.some((block) => block.entities.some((entity) => entity.layer === layer.name))), lineTypes, ltScale: document.ltScale, savedAt };
}

// ---- 読み込み(外から来たデータとして確かめる) ----

function readBasePoints(value: unknown, path: string): CadBlockPoint[] {
  const items = asArray(value, path, MAX_BASE_POINTS);
  const points: CadBlockPoint[] = [];
  items.forEach((item, i) => {
    const raw = asObject(item, `${path}[${i}]`);
    const name = validateBasePointName(asString(raw.name, `${path}[${i}].name`), points);
    if (!name.ok) throw new JsonFormatError(`${path}[${i}].name: ${name.error}`);
    points.push({ name: name.value, point: asPoint(raw.point, `${path}[${i}].point`) });
  });
  return points;
}

function readLayer(value: unknown, path: string): LibraryLayer {
  const raw = asObject(value, path);
  const name = asString(raw.name, `${path}.name`, 255);
  if (name.trim() === "") throw new JsonFormatError(`${path}.name: 空です`);
  const lineType = raw.lineType === undefined ? undefined : asString(raw.lineType, `${path}.lineType`, 255);
  const lineWeight = raw.lineWeight === undefined ? undefined : asNumber(raw.lineWeight, `${path}.lineWeight`, 0, 1000);
  return { name, color: asColor(raw.color, `${path}.color`), ...(lineType === undefined ? {} : { lineType }), ...(lineWeight === undefined ? {} : { lineWeight }) };
}

function readLineType(value: unknown, path: string): CadLineType {
  const raw = asObject(value, path);
  const elements = asArray(raw.elements, `${path}.elements`, 64).map((item, i) => asNumber(item, `${path}.elements[${i}]`, -1e6, 1e6));
  return { name: asString(raw.name, `${path}.name`, 255), elements };
}

/** 確かめた件と、そこから作った定義(名前[大文字] → 定義) */
type Parsed = { entry: LibraryEntry; blocks: Map<string, CadBlock> };

/**
 * 1件を確かめる: 名前・分類・基準点・名前付きの基準点・中身の図形・入れ子(届く定義が件の中にあること・循環しないこと)・
 * 中身のレイヤーが件のレイヤーの設定にあること・展開した図形の数の上限。知らない項目は捨てた、新しい件を返す。
 */
function parseEntry(value: unknown, path: string): Parsed {
  const raw = asObject(value, path);
  const name = asString(raw.name, `${path}.name`, 255);
  const rawBlocks = asArray(raw.blocks, `${path}.blocks`, MAX_ENTRY_BLOCKS);
  // まず、定義の名前・基準点などを読み、名前で引けるようにする(中身の参照は、内側が先とは限らないので、あとで解決する)
  const heads = new Map<string, { raw: Record<string, unknown>; json: Omit<LibraryBlockJson, "entities" | "parametric">; index: number }>();
  rawBlocks.forEach((item, i) => {
    const at = `${path}.blocks[${i}]`;
    const blockRaw = asObject(item, at);
    const checked = validateBlockName(asString(blockRaw.name, `${at}.name`, 255), []);
    if (!checked.ok) throw new JsonFormatError(`${at}.name: ${checked.error}`);
    if (heads.has(keyOf(checked.value))) throw new JsonFormatError(`${at}.name: ブロック「${checked.value}」が重なります`);
    const category = blockRaw.category === undefined ? { ok: true as const, value: null } : validateBlockCategory(asString(blockRaw.category, `${at}.category`, 255));
    if (!category.ok) throw new JsonFormatError(`${at}.category: ${category.error}`);
    const basePoints = blockRaw.basePoints === undefined ? [] : readBasePoints(blockRaw.basePoints, `${at}.basePoints`);
    heads.set(keyOf(checked.value), {
      raw: blockRaw,
      index: i,
      json: {
        name: checked.value,
        ...(category.value === null ? {} : { category: category.value }),
        basePoint: asPoint(blockRaw.basePoint, `${at}.basePoint`),
        ...(basePoints.length === 0 ? {} : { basePoints }),
      },
    });
  });
  if (!heads.has(keyOf(name))) throw new JsonFormatError(`${path}.name: ブロック「${name}」の定義が、件の中にありません`);
  const layers = asArray(raw.layers ?? [], `${path}.layers`, 10_000).map((item, i) => readLayer(item, `${path}.layers[${i}]`));
  const layerNames = new Set(layers.map((layer) => layer.name));
  // 図面のレイヤーは大文字小文字を区別しないので、ここでも区別せずに重なりを調べる
  if (new Set(layers.map((layer) => keyOf(layer.name))).size !== layers.length) throw new JsonFormatError(`${path}.layers: レイヤー名が重なります(大文字小文字は区別しません)`);
  const lineTypes = asArray(raw.lineTypes ?? [], `${path}.lineTypes`, 1000).map((item, i) => readLineType(item, `${path}.lineTypes[${i}]`));
  const ltScale = raw.ltScale === undefined ? 1 : asNumber(raw.ltScale, `${path}.ltScale`, Number.MIN_VALUE, 1e9);
  const savedAt = raw.savedAt === undefined ? "" : asString(raw.savedAt, `${path}.savedAt`, 100);

  // 最上位から届く定義を、深さ優先で作る(内側を先に作る)。たどっている途中の定義に戻ったら、循環
  const built = new Map<string, CadBlock>();
  const jsons = new Map<string, LibraryBlockJson>();
  const visiting = new Set<string>();
  const build = (key: string, depth: number): CadBlock => {
    const done = built.get(key);
    if (done !== undefined) return done;
    const head = heads.get(key);
    if (head === undefined) throw new JsonFormatError(`${path}: 入れ子のブロックの定義がありません`);
    const at = `${path}.blocks[${head.index}]`;
    if (visiting.has(key)) throw new JsonFormatError(`${at}: ブロック「${head.json.name}」が、自分自身を参照しています`);
    if (depth >= MAX_BLOCK_DEPTH) throw new JsonFormatError(`${at}: 入れ子が深すぎます(${MAX_BLOCK_DEPTH} 段まで)`);
    visiting.add(key);
    const items = asArray(head.raw.entities, `${at}.entities`, MAX_ENTRY_ENTITIES);
    const ids = new Set<string>();
    const entities: CadEntity[] = items.map((item, i) => {
      const entity = entityFromJson(item, `${at}.entities[${i}]`, (inner, external) => (!external && heads.has(keyOf(inner)) ? build(keyOf(inner), depth + 1) : undefined));
      if (ids.has(entity.id)) throw new JsonFormatError(`${at}.entities[${i}].id: 図形の ID「${entity.id}」が重なります`);
      ids.add(entity.id);
      if (!layerNames.has(entity.layer)) throw new JsonFormatError(`${at}.entities[${i}].layer: レイヤー「${entity.layer}」の設定が、件の中にありません`);
      if (entity.type === "INSERT" && entity.machineHidden === true) throw new JsonFormatError(`${at}.entities[${i}].machineHidden: ブロックの中の参照は、非表示にできません`);
      return entity;
    });
    visiting.delete(key);
    const attributeError = attributeRulesError(entities);
    if (attributeError !== null) throw new JsonFormatError(`${at}.entities: ${attributeError}`);
    // 入れ子の参照の、パラメータの値は、入れ子の定義の範囲の中であること(外から来たデータなので、黙って直さない)
    entities.forEach((entity, i) => {
      const problem = entity.type === "INSERT" ? insertParametersProblem(entity) : null;
      if (problem !== null) throw new JsonFormatError(`${at}.entities[${i}].parameters: ${problem}`);
    });
    const parametric = head.raw.parametric === undefined ? undefined : readParametric(head.raw.parametric, `${at}.parametric`, entities);
    const block: CadBlock = { ...head.json, entities, ...(parametric === undefined ? {} : { parametric }) };
    built.set(key, block);
    jsons.set(key, { ...head.json, ...(parametric === undefined ? {} : { parametric: parametricToJson(parametric) }), entities: entities.map(entityToJson) });
    return block;
  };
  const top = build(keyOf(name), 0);
  const leaves = blockLeafCount(top);
  if (leaves > MAX_BLOCK_LEAVES) throw new JsonFormatError(`${path}: 入れ子を展開すると図形が ${leaves.toLocaleString()} 個になり、上限(${MAX_BLOCK_LEAVES.toLocaleString()} 個)を超えます`);
  // 作った定義を、別の経路から(より深い位置で)もう一度使うことがあるので、深さ・点の数・倍率は、作り終えてから定義ごとに数える
  const measure = measureNesting(top);
  if (measure.height >= MAX_BLOCK_DEPTH) throw new JsonFormatError(`${path}: 入れ子が深すぎます(${MAX_BLOCK_DEPTH} 段まで)`);
  if (measure.points > MAX_EXPANDED_POINTS) throw new JsonFormatError(`${path}: 入れ子を展開すると点が ${measure.points.toLocaleString()} 個を超え、上限(${MAX_EXPANDED_POINTS.toLocaleString()} 個)を超えます`);
  if (measure.magnification > MAX_EXPANDED_MAGNIFICATION) throw new JsonFormatError(`${path}: 入れ子の倍率を掛け合わせると、上限(${MAX_EXPANDED_MAGNIFICATION.toExponential()})を超えます`);
  // 届かない定義は捨てる。並びは、作った順(内側が先)
  const entry: LibraryEntry = { name: top.name, blocks: [...jsons.values()], layers: layers.filter((layer) => usesLayer(built, layer.name)), lineTypes, ltScale, savedAt };
  return { entry, blocks: built };
}

type Nesting = { height: number; points: number; magnification: number };

/** 定義の入れ子の高さ(参照の段の数)・展開したときの点の数・倍率の積の最大を、定義ごとに一度だけ数える(点の数は、上限を超えたら打ち切る) */
function measureNesting(top: CadBlock): Nesting {
  const memo = new Map<CadBlock, Nesting>();
  const visit = (block: CadBlock): Nesting => {
    const done = memo.get(block);
    if (done !== undefined) return done;
    let height = 0;
    let points = 0;
    let magnification = 1;
    for (const entity of block.entities) {
      if (entity.type === "INSERT") {
        const inner = visit(entity.block);
        height = Math.max(height, inner.height + 1);
        points += inner.points;
        magnification = Math.max(magnification, Math.abs(entity.scale) * inner.magnification);
      } else if (entity.type === "LWPOLYLINE" || entity.type === "POLYLINE") points += entity.vertices.length;
      else if (entity.type === "SPLINE") points += entity.points.length;
      else points += 1;
      if (points > MAX_EXPANDED_POINTS) points = MAX_EXPANDED_POINTS + 1;
    }
    const result = { height, points, magnification };
    memo.set(block, result);
    return result;
  };
  return visit(top);
}

function usesLayer(blocks: ReadonlyMap<string, CadBlock>, layerName: string): boolean {
  for (const block of blocks.values()) if (block.entities.some((entity) => entity.layer === layerName)) return true;
  return false;
}

export type EntryResult = { ok: true; entry: LibraryEntry } | { ok: false; error: string };

/** 1件(ブラウザの保存から読んだもの・ファイルの中の1件)を確かめる */
export function parseLibraryEntry(value: unknown, path = "件"): EntryResult {
  try {
    const parsed = parseEntry(value, path);
    builtCache.set(parsed.entry, parsed.blocks);
    return { ok: true, entry: parsed.entry };
  } catch (error) {
    if (error instanceof JsonFormatError) return { ok: false, error: error.message };
    throw error;
  }
}

const builtCache = new WeakMap<LibraryEntry, Map<string, CadBlock>>();

/**
 * 件の定義を、図形のオブジェクトにしたもの(名前[大文字] → 定義。中身の参照は、同じ表の定義を指す)。仮表示・プレビュー・図面への取り込みで使う。
 * 件は、parseLibraryEntry で確かめたもの(または entryFromDocument で作ったもの)であること。結果は、件ごとに覚えておく。
 */
export function entryBlocks(entry: LibraryEntry): ReadonlyMap<string, CadBlock> {
  let blocks = builtCache.get(entry);
  if (blocks === undefined) {
    const parsed = parseEntry(entry, "件");
    blocks = parsed.blocks;
    builtCache.set(entry, blocks);
  }
  return blocks;
}

/** 件の最上位の定義(図形のオブジェクト) */
export function entryTopBlock(entry: LibraryEntry): CadBlock {
  return entryBlocks(entry).get(keyOf(entry.name)) as CadBlock;
}

/** 件の最上位のブロックの名前・分類を変えた、新しい件(入れ子の名前は変えない)。名前が、入れ子の名前と重なるときは null */
export function retitleEntry(entry: LibraryEntry, name: string, category: string | null): LibraryEntry | null {
  const topKey = keyOf(entry.name);
  if (keyOf(name) !== topKey && entry.blocks.some((block) => keyOf(block.name) === keyOf(name))) return null;
  const blocks = entry.blocks.map((block) => {
    if (keyOf(block.name) !== topKey) return block;
    const { category: _old, ...rest } = block;
    void _old;
    return { ...rest, name, ...(category === null ? {} : { category }) };
  });
  return { ...entry, name, blocks };
}

// ---- ファイル ----

/** ライブラリファイル(.json)の中身を作る */
export function serializeLibraryFile(entries: readonly LibraryEntry[], exportedAt: string): string {
  return JSON.stringify({ format: LIBRARY_FILE_FORMAT, version: LIBRARY_FILE_VERSION, exportedAt, blocks: entries }, null, 1);
}

export type LibraryFileResult = { ok: true; entries: LibraryEntry[] } | { ok: false; error: string };

/**
 * ライブラリファイルを読む。形式の印・版・件ごとの中身を確かめる。1件でも正しくなければ、ファイルごと断る(一部だけ取り込まない)。
 * 同じ名前(大文字小文字を区別しない)の件が、ファイルの中で重なるときも断る。
 */
export function parseLibraryFile(text: string): LibraryFileResult {
  if (text.length > MAX_LIBRARY_FILE_CHARS) return { ok: false, error: `ファイルが大きすぎます(${Math.round(MAX_LIBRARY_FILE_CHARS / 1024 / 1024)}MB まで)` };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "JSON として読めません(ブロックライブラリのファイルではありません)" };
  }
  try {
    const raw = asObject(json, "ファイル");
    if (raw.format !== LIBRARY_FILE_FORMAT) return { ok: false, error: "ブロックライブラリのファイルではありません(形式の印がありません)" };
    if (!READABLE_VERSIONS.includes(raw.version)) return { ok: false, error: `このアプリでは読めない版のファイルです(版 ${String(raw.version)}。読めるのは版 1・${LIBRARY_FILE_VERSION})` };
    const items = asArray(raw.blocks, "ファイル.blocks", MAX_LIBRARY_ENTRIES);
    const entries: LibraryEntry[] = [];
    const names = new Set<string>();
    for (let i = 0; i < items.length; i++) {
      const parsed = parseLibraryEntry(items[i], `${i + 1}件目`);
      if (!parsed.ok) return parsed;
      if (names.has(keyOf(parsed.entry.name))) return { ok: false, error: `${i + 1}件目: ブロック「${parsed.entry.name}」が、ファイルの中で重なります` };
      names.add(keyOf(parsed.entry.name));
      entries.push(parsed.entry);
    }
    return { ok: true, entries };
  } catch (error) {
    if (error instanceof JsonFormatError) return { ok: false, error: error.message };
    throw error;
  }
}

/** 図面のレイヤーの形(CadLayer)へ。表示する・ロックしない */
export function layerFromLibrary(layer: LibraryLayer): CadLayer {
  return {
    name: layer.name,
    color: layer.color,
    visible: true,
    ...(layer.lineType === undefined ? {} : { lineType: layer.lineType }),
    ...(layer.lineWeight === undefined ? {} : { lineWeight: layer.lineWeight }),
  };
}

// ---- 件の一覧の操作(ライブラリの中身。保存先には依存しない) ----

/** 名前(大文字小文字を区別しない)で件を探す */
export function findEntry(entries: readonly LibraryEntry[], name: string): LibraryEntry | undefined {
  const key = keyOf(name.trim());
  return entries.find((entry) => keyOf(entry.name) === key);
}

/** 件を入れる(同じ名前の件は置き換える。置き換えた件は、元の位置のまま) */
export function upsertEntry(entries: readonly LibraryEntry[], entry: LibraryEntry): LibraryEntry[] {
  const key = keyOf(entry.name);
  const index = entries.findIndex((item) => keyOf(item.name) === key);
  if (index < 0) return [...entries, entry];
  const next = entries.slice();
  next[index] = entry;
  return next;
}

/** 件を除く */
export function removeEntry(entries: readonly LibraryEntry[], name: string): LibraryEntry[] {
  const key = keyOf(name.trim());
  return entries.filter((entry) => keyOf(entry.name) !== key);
}

/** 読み込むファイルの件を、ライブラリに無いもの(fresh)と、同じ名前があるもの(conflicts)に分ける */
export function splitImport(existing: readonly LibraryEntry[], incoming: readonly LibraryEntry[]): { fresh: LibraryEntry[]; conflicts: LibraryEntry[] } {
  const fresh: LibraryEntry[] = [];
  const conflicts: LibraryEntry[] = [];
  for (const entry of incoming) (findEntry(existing, entry.name) === undefined ? fresh : conflicts).push(entry);
  return { fresh, conflicts };
}
