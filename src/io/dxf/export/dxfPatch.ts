// 元の DXF(取り込んだ図面の DXF、または新しい図面の空の DXF)に、図面の変更を書き込む(Phase 22)。
//
// - 触っていない記録は、元のバイト列のまま残す(要件 80)。
// - 変えた図形の記録は、変えた所だけを書き換える(色などの属性だけ・移動などの変換だけ)。それで表せない変更は、いまの形で作り直す
//   (ハンドル・XDATA・リアクタは、元の記録のものを残す)。
// - 複写した取り込み図形は、元の記録に変換を施した新しい記録(新しいハンドル)。新しく描いた図形は、新しい記録。
// - 削除した取り込み図形の記録は、取り除く(その図形を指すグループ・描画順の表の項目も、取り除く)。
// - 図形(ENTITIES)の並びは、図面の描画順。図面に無い記録(ペーパー空間・未対応の図形)は、ファイルの中で直前にあった記録の後ろに付けたまま動かす。
// - 表(レイヤー・線種・文字スタイル・寸法スタイル・ブロック)・ブロックの定義・グループ・ヘッダー変数は、必要なものを足し、変えたものを書き換える。
//   取り込んだ図面の表の記録は、消さない(使われていないレイヤーなども残る)。
import type { CadDocument } from "../../../core/model/document";
import type { ProjectStyles } from "../../../core/project/projectFormat";
import { attributeDefinitionsOf, isAttributeDefinition } from "../../../core/block/blockAttributes";
import { expandInsert, MAX_BLOCK_DEPTH } from "../../../core/block/blockGeometry";
import { dimensionTextEntity, layoutDimension } from "../../../core/dimension/dimensionGeometry";
import type { DimensionLayout } from "../../../core/dimension/dimensionGeometry";
import { transformEntityGeometry } from "../../../core/geometry/transform";
import { entityDashScaleOf, lineTypeKeyOf } from "../../../core/style/lineTypes";
import { stripMtextFormatting } from "../../dxf/mtextFormatting";
import { indexDxf } from "../../dxf/rawIndex";
import type { DxfRawIndex } from "../../dxf/rawIndex";
import type { EntityOrigin } from "../../dxf/origin";
import type { CadBlock, CadDimension, CadEntity, CadLayer, CadLineType, CadPointStyle, CadText } from "../../../types/cad";
import { attributeDifference, hasAttributeDifference, isUnchanged, lineDashOf, sameGeometry, shapeDifference } from "./entityCompare";
import type { CompareMode } from "./entityCompare";
import { attributeGroups, dimensionBlockGroups, entityRecordGroups, mtextContent, writesAsMText } from "./entityRecords";
import type { EntityWriteContext, LineTypeChoice } from "./entityRecords";
import { group, mainPartEnd, parseGroups, realOf, serializeGroups } from "./dxfGroups";
import type { DxfGroup, DxfStringEncoder } from "./dxfGroups";
import { findSection, findTable, scanDxfStructure } from "./dxfStructure";
import type { DxfRecordRange, DxfStructure, DxfTable } from "./dxfStructure";
import { blockBegin, blockEnd, blockRecord, dictionaryObject, dimensionStyleRecord, fontFileOf, groupObject, isValidSymbolName, layerRecord, lineTypeRecord, textStyleRecord } from "./dxfTables";
import { hasDefaultExtrusion, TRANSFORMABLE_TYPES, transformRecordGroups } from "./recordTransform";

/** 取り込んだ図面の、読み直した結果(取り込んだときと同じ図形・同じ ID) */
export type ImportedDrawing = {
  index: DxfRawIndex;
  /** 取り込んだときの図形(ID は図面の取り込み図形と同じ) */
  entities: readonly CadEntity[];
  origin: EntityOrigin;
  recordOfParserEntity: Int32Array;
  layers: readonly CadLayer[];
  ltScale: number;
  pointStyle: CadPointStyle;
};

export type PatchInput = {
  /** 元の DXF(取り込んだ図面の DXF、または空の図面の DXF) */
  base: Uint8Array;
  /** 元の DXF の文字コード(新しく書く文字は、この文字コードで書く) */
  encode: DxfStringEncoder;
  /** 文字コードの名前(表の名前を読むため) */
  encodingLabel: string;
  /** 書き出す版の数(色の書き方などを決める) */
  versionNumber: number;
  document: CadDocument;
  styles: ProjectStyles;
  /** 取り込んだ図面なら、読み直した結果。新しい図面(空の DXF に書く)なら null */
  imported: ImportedDrawing | null;
  /** 新しい図面のとき、空の DXF の寸法スタイル Standard の値(同じ値の寸法は、Standard を使う) */
  templateDimensionValues?: CadDimension["values"];
  /** 新しい図面のとき、空の DXF の文字スタイル Standard のフォントのファイル */
  templateTextFont?: string;
  /** 外部参照として書くブロック(Phase 23。中身を書かず、参照するファイルの名前を書く) → ファイルの名前 */
  externalBlocks?: ReadonlyMap<CadBlock, string>;
};

/** 読み直したときに、こうなるはずの図形(確かめ用)。mode = 比べ方 */
export type ExpectedEntity = { entity: CadEntity; mode: CompareMode; what: string };

export type PatchResult = {
  bytes: Uint8Array;
  /** 書き出しの知らせ(名前を変えたブロック・グループ、近い色にした数など) */
  notes: string[];
  /** 読み直したときの、モデル空間の図形(ファイルの順) */
  expected: ExpectedEntity[];
  /** 元のまま残した記録(ハンドルと、元のバイト列)。読み直しで、1バイトも変わっていないことを確かめる */
  keptRecords: Array<{ handle: number; bytes: Uint8Array }>;
  /** 色番号で近似した色がある(2000版) */
  approximatedColors: number;
  /** 線種の名前の置き換え(図面の破線の鍵 → DXF に書いた線種名)。寸法の線種の確かめに使う */
  lineTypeNames: ReadonlyMap<string, string>;
  /** 書いた図形の数 */
  counts: { kept: number; patched: number; transformed: number; regenerated: number; copied: number; added: number; removed: number };
};

const hex = (value: number): string => value.toString(16).toUpperCase();
const upper = (name: string): string => name.trim().toUpperCase();

/** latin1 で読んだ名前を、図面の文字コードで読み直す */
function decodeName(latin1: string, label: string): string {
  const bytes = Uint8Array.from(latin1, (char) => char.charCodeAt(0) & 0xff);
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return latin1;
  }
}

/** 書き換え(元のバイト列の [start, end) を bytes に置き換える。start === end なら、差し込み) */
type Splice = { start: number; end: number; bytes: Uint8Array; order: number };

function applySplices(base: Uint8Array, splices: Splice[]): Uint8Array {
  const sorted = splices.slice().sort((a, b) => a.start - b.start || a.order - b.order);
  const chunks: Uint8Array[] = [];
  let position = 0;
  for (const splice of sorted) {
    if (splice.start < position) throw new Error("書き換えの範囲が重なっています(内部エラー)");
    chunks.push(base.subarray(position, splice.start), splice.bytes);
    position = splice.end;
  }
  chunks.push(base.subarray(position));
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

/** 記録の、共通の属性(AcDbEntity)の範囲 [start, end) */
function commonRegion(groups: readonly DxfGroup[]): [number, number] {
  const end = mainPartEnd(groups);
  let start = groups.findIndex((item, i) => i < end && item.code === 100 && item.value === "AcDbEntity");
  start = start < 0 ? 1 : start + 1;
  let stop = start;
  while (stop < end && groups[stop].code !== 100) stop++;
  return [start, stop];
}

/** 102 の組({ACAD_REACTORS … } など)の範囲の一覧(本体の中) */
function braceGroups(groups: readonly DxfGroup[], from: number, to: number): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (let i = from; i < to; i++) {
    if (groups[i].code !== 102 || !groups[i].value.startsWith("{")) continue;
    let j = i + 1;
    while (j < to && !(groups[j].code === 102 && groups[j].value === "}")) j++;
    ranges.push([i, Math.min(j + 1, to)]);
    i = j;
  }
  return ranges;
}

/** XDATA(1000 以上のコード)の始まり。無ければ、本体の終わり */
function xdataStart(groups: readonly DxfGroup[], end: number): number {
  for (let i = 1; i < end; i++) if (groups[i].code >= 1000) return i;
  return end;
}

/**
 * 配列の後ろに、別の配列の要素を足す。push(...items) は、要素が多い(大きな外部参照・ブロックの中身。数十万個)と、
 * 引数の数の上限でスタックがあふれるため、1つずつ足す
 */
function appendAll<T>(target: T[], items: readonly T[]): void {
  for (const item of items) target.push(item);
}

export function patchDrawing(input: PatchInput): PatchResult {
  const { base, encode, encodingLabel, versionNumber, document, styles, imported } = input;
  const structure: DxfStructure = scanDxfStructure(base);
  const eol = structure.eol;
  const index: DxfRawIndex = imported?.index ?? indexDxf(base);
  if (index.malformed !== null) throw new Error(`元の DXF の構造に問題があります: ${index.malformed}`);
  const notes: string[] = [];
  const splices: Splice[] = [];
  let spliceOrder = 0;
  const addSplice = (start: number, end: number, groups: readonly DxfGroup[] | Uint8Array): void => {
    splices.push({ start, end, bytes: groups instanceof Uint8Array ? groups : serializeGroups(groups, encode, eol), order: spliceOrder++ });
  };
  const serialize = (groups: readonly DxfGroup[]): Uint8Array => serializeGroups(groups, encode, eol);
  const counts = { kept: 0, patched: 0, transformed: 0, regenerated: 0, copied: 0, added: 0, removed: 0 };
  let approximatedColors = 0;

  // ---- ハンドル ----
  const handseedText = (() => {
    const variable = structure.header.find((item) => item.name === "$HANDSEED");
    if (variable === undefined) return null;
    const groups = parseGroups(base.subarray(variable.start, variable.end));
    return groups.find((item) => item.code === 5)?.value ?? null;
  })();
  const handseed = handseedText !== null && /^[0-9A-Fa-f]{1,13}$/.test(handseedText.trim()) ? parseInt(handseedText.trim(), 16) : 0;
  let nextHandle = Math.max(handseed, structure.maxHandle + 1, 1);
  const allocateHandle = (): string => hex(nextHandle++);

  // ---- 表 ----
  type TableState = { table: DxfTable; owner: string; names: Map<string, { name: string; handle: string | null; created: boolean }>; added: DxfGroup[][] };
  const tableStates = new Map<string, TableState>();
  const tableState = (name: string): TableState => {
    const key = name.toUpperCase();
    let state = tableStates.get(key);
    if (state === undefined) {
      const table = findTable(structure, name);
      if (table === undefined) throw new Error(`元の DXF に、表 ${name} がありません`);
      const names = new Map<string, { name: string; handle: string | null; created: boolean }>();
      for (const entry of table.entries) {
        if (entry.name === null) continue;
        const decoded = decodeName(entry.name, encodingLabel);
        if (!names.has(upper(decoded))) names.set(upper(decoded), { name: decoded, handle: entry.handle === null ? null : hex(entry.handle), created: false });
      }
      state = { table, owner: table.head.handle === null ? "0" : hex(table.head.handle), names, added: [] };
      tableStates.set(key, state);
    }
    return state;
  };
  /** 表に無い名前(大文字小文字を区別しない)。重なれば、名前_2、名前_3 … */
  const uniqueName = (state: TableState, name: string, reserved: ReadonlySet<string> = new Set()): string => {
    if (!state.names.has(upper(name)) && !reserved.has(upper(name))) return name;
    for (let n = 2; ; n++) {
      const candidate = `${name}_${n}`;
      if (!state.names.has(upper(candidate)) && !reserved.has(upper(candidate))) return candidate;
    }
  };
  const addTableRecord = (state: TableState, name: string, build: (handle: string, owner: string) => DxfGroup[]): string => {
    const handle = allocateHandle();
    state.added.push(build(handle, state.owner));
    state.names.set(upper(name), { name, handle, created: true });
    return handle;
  };

  // モデル空間(*Model_Space)の BLOCK_RECORD のハンドル(図形の持ち主)
  const blockRecords = tableState("BLOCK_RECORD");
  const modelSpace = blockRecords.names.get("*MODEL_SPACE")?.handle ?? null;
  if (modelSpace === null) throw new Error("元の DXF に、モデル空間(*Model_Space)の記録がありません");

  // ---- 線種 ----
  const lineTypes = tableState("LTYPE");
  const docLineTypes = new Map<string, CadLineType>(document.lineTypes.map((lineType) => [lineTypeKeyOf(lineType.name), lineType]));
  const continuousName = (): string => {
    const existing = lineTypes.names.get("CONTINUOUS");
    if (existing !== undefined) return existing.name;
    addTableRecord(lineTypes, "Continuous", (handle, owner) => lineTypeRecord("Continuous", [], handle, owner, "Solid line"));
    return "Continuous";
  };
  /** 名前の線種を、表に用意する(図面の線種表にあれば、その定義で足す)。用意できなければ null */
  const ensureLineTypeByName = (name: string): string | null => {
    const key = lineTypeKeyOf(name);
    if (key === "CONTINUOUS") return continuousName();
    const existing = lineTypes.names.get(key);
    if (existing !== undefined) return existing.name;
    const definition = docLineTypes.get(key);
    if (definition === undefined || !isValidSymbolName(definition.name)) return null;
    addTableRecord(lineTypes, definition.name, (handle, owner) => lineTypeRecord(definition.name, definition.elements, handle, owner));
    return definition.name;
  };
  const lineTypeNames = new Map<string, string>();
  const lineTypeCache = new Map<string, LineTypeChoice>();
  const lineTypeOf = (entity: CadEntity): LineTypeChoice => {
    const dash = lineDashOf(entity);
    const ownScale = entity.lineTypeScale !== undefined && entity.lineTypeScale !== 1 ? entity.lineTypeScale : null;
    if (dash === undefined) return { name: continuousName(), scale: ownScale };
    const cached = lineTypeCache.get(dash.key);
    if (cached !== undefined) return cached;
    let choice: LineTypeChoice | null = null;
    const scale = entityDashScaleOf(dash, document.ltScale);
    if (scale !== null) {
      const name = ensureLineTypeByName(dash.name);
      if (name !== null) choice = { name, scale: scale === 1 ? null : scale };
    }
    if (choice === null) {
      // 線種の表に無い破線(寸法の線種など): 破線の長さを、そのまま線種の要素にする(全体の線種尺度で割っておく)
      const base = isValidSymbolName(dash.name) ? dash.name : "DASH";
      const ltScale = document.ltScale > 0 ? document.ltScale : 1;
      const elements: number[] = [];
      dash.pattern.forEach((length, i) => {
        if (i % 2 === 0) elements.push(length / ltScale);
        else if (length > 0) elements.push(-length / ltScale);
      });
      const existing = lineTypes.names.get(upper(base));
      const name = existing !== undefined && existing.created && lineTypeNames.get(dash.key) === existing.name ? existing.name : uniqueName(lineTypes, base);
      if (!lineTypes.names.has(upper(name))) addTableRecord(lineTypes, name, (handle, owner) => lineTypeRecord(name, elements, handle, owner));
      choice = { name, scale: null };
    }
    lineTypeNames.set(dash.key, choice.name ?? "");
    lineTypeCache.set(dash.key, choice);
    return choice;
  };

  // ---- 文字スタイル ----
  const textStyles = tableState("STYLE");
  /** 元の DXF の文字スタイルのフォント(空の DXF の Standard だけ分かる。取り込んだ図面のスタイルは、そのまま使う) */
  const knownFonts = new Map<string, string>();
  if (imported === null && input.templateTextFont !== undefined) knownFonts.set("STANDARD", input.templateTextFont);
  const textStyleCache = new Map<string, string>();
  const textStyleOf = (text: CadText): string => {
    const styleName = text.styleName?.trim() || "Standard";
    const fontFamily = text.fontFamily ?? styles.text.styles.find((style) => upper(style.name) === upper(styleName))?.fontFamily;
    const fontFile = fontFileOf(fontFamily);
    const key = `${upper(styleName)}|${fontFile}`;
    const cached = textStyleCache.get(key);
    if (cached !== undefined) return cached;
    let name: string;
    const existing = textStyles.names.get(upper(styleName));
    if (existing !== undefined && (knownFonts.get(upper(styleName)) ?? fontFile) === fontFile) {
      name = existing.name;
    } else {
      const base = isValidSymbolName(styleName) ? styleName : "Standard";
      name = existing === undefined && base === styleName ? styleName : uniqueName(textStyles, base);
      addTableRecord(textStyles, name, (handle, owner) => textStyleRecord({ name, fontFile }, handle, owner));
      knownFonts.set(upper(name), fontFile);
    }
    textStyleCache.set(key, name);
    return name;
  };

  // ---- 寸法スタイル ----
  const dimensionStyleCache = new Map<string, string>();
  const dimensionStyleOf = (dimension: CadDimension): string => {
    const styleName = dimension.styleName?.trim() || "Standard";
    const key = `${upper(styleName)}|${JSON.stringify(dimension.values)}`;
    const cached = dimensionStyleCache.get(key);
    if (cached !== undefined) return cached;
    const dimensionStyles = tableState("DIMSTYLE");
    const existing = dimensionStyles.names.get(upper(styleName));
    const sameAsTemplate = imported === null && upper(styleName) === "STANDARD" && JSON.stringify(input.templateDimensionValues) === JSON.stringify(dimension.values);
    let name: string;
    if (existing !== undefined && sameAsTemplate) {
      name = existing.name;
    } else {
      const base = isValidSymbolName(styleName) ? styleName : "Standard";
      name = existing === undefined && base === styleName ? styleName : uniqueName(dimensionStyles, base);
      const textStyleHandle = textStyles.names.get("STANDARD")?.handle ?? null;
      addTableRecord(dimensionStyles, name, (handle, owner) => dimensionStyleRecord(name, dimension.values, handle, owner, textStyleHandle));
    }
    dimensionStyleCache.set(key, name);
    return name;
  };

  // ---- ブロック ----
  type NewBlock = { groups: DxfGroup[][] };
  const newBlocks: NewBlock[] = [];
  const blockNames = new Map<CadBlock, string>();
  const usedBlockNames = new Set<string>();
  for (const block of structure.blocks) if (block.block.name !== null) usedBlockNames.add(upper(decodeName(block.block.name, encodingLabel)));
  for (const name of blockRecords.names.keys()) usedBlockNames.add(name);
  let dimensionBlockNumber = 0;
  for (const name of usedBlockNames) {
    const match = /^\*D(\d+)$/.exec(name);
    if (match !== null) dimensionBlockNumber = Math.max(dimensionBlockNumber, Number(match[1]));
  }
  const renamedBlocks: string[] = [];
  let blockDepth = 0;

  const defineBlock = (name: string, flags: number, basePoint: { x: number; y: number }, writeContents: (recordHandle: string) => DxfGroup[][], xrefPath = ""): void => {
    const recordHandle = addTableRecord(blockRecords, name, (handle, owner) => blockRecord(name, handle, owner));
    usedBlockNames.add(upper(name));
    const begin = blockBegin(name, allocateHandle(), recordHandle, basePoint, flags, "0", xrefPath);
    const contents = writeContents(recordHandle);
    newBlocks.push({ groups: [begin, ...contents, blockEnd(allocateHandle(), recordHandle)] });
  };

  // ---- 図形の書き方 ----
  const context: EntityWriteContext = {
    versionNumber,
    allocateHandle,
    lineTypeOf,
    textStyleOf,
    dimensionStyleOf,
    blockNameOf(block: CadBlock): string {
      const known = blockNames.get(block);
      if (known !== undefined) return known;
      if (blockDepth >= MAX_BLOCK_DEPTH) throw new Error(`ブロックの入れ子が深すぎます(${block.name})`);
      let name = isValidSymbolName(block.name) ? block.name : "BLOCK";
      if (usedBlockNames.has(upper(name))) {
        let n = 2;
        while (usedBlockNames.has(upper(`${name}_${n}`))) n++;
        renamedBlocks.push(`${block.name} → ${name}_${n}`);
        name = `${name}_${n}`;
      } else if (name !== block.name) {
        renamedBlocks.push(`${block.name} → ${name}`);
      }
      blockNames.set(block, name);
      usedBlockNames.add(upper(name));
      blockDepth++;
      try {
        const xrefPath = input.externalBlocks?.get(block);
        if (xrefPath !== undefined) {
          // 外部参照(70 = 4)。中身は書かない(開くソフトが、参照するファイルから読む)
          defineBlock(name, 4, block.basePoint, () => [], xrefPath);
        } else {
          const flags = attributeDefinitionsOf(block).length > 0 ? 2 : 0;
          defineBlock(name, flags, block.basePoint, (recordHandle) => block.entities.map((child) => entityRecordGroups(child, context, { handle: allocateHandle(), owner: recordHandle, place: "block" })));
        }
      } finally {
        blockDepth--;
      }
      return name;
    },
    defineDimensionBlock(dimension: CadDimension, layout: DimensionLayout | null): string {
      dimensionBlockNumber++;
      const name = `*D${dimensionBlockNumber}`;
      defineBlock(name, 1, { x: 0, y: 0 }, (recordHandle) => dimensionBlockGroups(dimension, layout, context, recordHandle));
      return name;
    },
    noteApproximatedColor() {
      approximatedColors++;
    },
  };

  // ---- 取り込んだ図形と、記録の対応 ----
  type ImportedInfo = { importIndex: number; record: number; nested: boolean };
  const importedById = new Map<string, ImportedInfo>();
  const topIdsByRecord = new Map<number, string[]>();
  const nestedIdsByRecord = new Map<number, string[]>();
  if (imported !== null) {
    imported.entities.forEach((entity, i) => {
      const parserIndex = imported.origin.parserIndex[i];
      const record = parserIndex >= 0 && parserIndex < imported.recordOfParserEntity.length ? imported.recordOfParserEntity[parserIndex] : -1;
      if (record < 0) return;
      const nested = imported.origin.nested[i] === 1;
      importedById.set(entity.id, { importIndex: i, record, nested });
      const map = nested ? nestedIdsByRecord : topIdsByRecord;
      const list = map.get(record);
      if (list === undefined) map.set(record, [entity.id]);
      else list.push(entity.id);
    });
  }
  const originalOf = (id: string): CadEntity => imported!.entities[importedById.get(id)!.importIndex];
  const recordBytes = (record: number): Uint8Array => base.subarray(index.recordStarts[record], index.recordEnds[record]);
  const recordType = (record: number): string => index.typeNames[index.recordTypeIds[record]];

  // 図面の図形を、取り込んだ記録ごとにまとめる
  const docEntityById = new Map<string, CadEntity>();
  for (const entity of document.entities) docEntityById.set(entity.id, entity);
  /** 記録 → 出力する内容(元のまま = null、書き換え = グループ) */
  const recordOutput = new Map<number, Uint8Array | null>();
  /** 記録の図形が、図面にある(残す)か */
  const anchored = new Set<number>();
  /** 記録の、元のまま残したもの(確かめ用) */
  const keptRecords: Array<{ handle: number; bytes: Uint8Array }> = [];
  const handleOfId = new Map<string, string>();
  let nestedChanges = 0;
  const removedHandles = new Set<string>();

  /** 属性だけの書き換え。desired = いまの属性のグループ */
  const patchAttributes = (groups: DxfGroup[], entity: CadEntity, original: CadEntity): DxfGroup[] => {
    const diff = attributeDifference(original, entity);
    if (!hasAttributeDifference(diff)) return groups;
    const desired = attributeGroups(entity, context, "model");
    const codes = new Set<number>();
    if (diff.color) [62, 420, 430].forEach((code) => codes.add(code));
    if (diff.lineType) [6, 48].forEach((code) => codes.add(code));
    if (diff.lineWeight) codes.add(370);
    const [start, end] = commonRegion(groups);
    const region = groups.slice(start, end);
    const kept: DxfGroup[] = [];
    let layerAt = -1;
    for (const item of region) {
      if (item.code === 8) {
        layerAt = kept.length;
        kept.push(diff.layer ? group(8, entity.layer) : item);
      } else if (!codes.has(item.code)) kept.push(item);
    }
    if (layerAt < 0) {
      kept.unshift(group(8, entity.layer));
      layerAt = 0;
    }
    const insert = desired.filter((item) => codes.has(item.code));
    kept.splice(layerAt + 1, 0, ...insert);
    return [...groups.slice(0, start), ...kept, ...groups.slice(end)];
  };

  /** いまの形で作り直した記録。ハンドル・リアクタ・持ち主・XDATA は元の記録のもの。属性を変えていなければ、元の属性のグループ */
  const regenerate = (original: DxfGroup[], entity: CadEntity, originalEntity: CadEntity, originalType: string): DxfGroup[] => {
    const handle = original.find((item) => item.code === 5);
    const fresh = entityRecordGroups(entity, context, { handle: handle?.value ?? allocateHandle(), owner: modelSpace, place: "model", asMText: originalType === "MTEXT" });
    const end = mainPartEnd(original);
    const braces = braceGroups(original, 0, xdataStart(original, end));
    let ownerIndex = -1;
    for (let i = 1; i < end; i++) {
      if (original[i].code === 330 && !braces.some(([s, e]) => i >= s && i < e)) {
        ownerIndex = i;
        break;
      }
    }
    const freshEnd = mainPartEnd(fresh);
    const entityAt = fresh.findIndex((item) => item.code === 100 && item.value === "AcDbEntity");
    let body = fresh.slice(entityAt, freshEnd);
    if (!hasAttributeDifference(attributeDifference(originalEntity, entity))) {
      const [os, oe] = commonRegion(original);
      const [fs, fe] = commonRegion(body);
      body = [...body.slice(0, fs), ...original.slice(os, oe), ...body.slice(fe)];
    }
    const head: DxfGroup[] = [fresh[0], handle ?? fresh[1]];
    for (const [s, e] of braces) head.push(...original.slice(s, e));
    head.push(ownerIndex >= 0 ? original[ownerIndex] : group(330, modelSpace));
    return [...head, ...body, ...original.slice(xdataStart(original, end), end), ...fresh.slice(freshEnd)];
  };

  /** 元の記録に変換を施した記録(変換で表せなければ null) */
  const transformed = (original: DxfGroup[], entity: CadEntity, originalEntity: CadEntity, recordTypeName: string): DxfGroup[] | null => {
    const source = entity.sourceRecord;
    if (source === undefined || source.reshaped === true || !TRANSFORMABLE_TYPES.has(recordTypeName) || !hasDefaultExtrusion(original)) return null;
    let expected: CadEntity;
    try {
      expected = transformEntityGeometry(originalEntity, source.matrix);
    } catch {
      return null;
    }
    if (shapeDifference(expected, entity, "shape") !== null) return null;
    return transformRecordGroups(original, source.matrix);
  };

  /** 複写: 新しいハンドルにし、リアクタ・拡張辞書(102・360)を外す。子の記録(VERTEX など)にも、新しいハンドル */
  const asCopy = (groups: DxfGroup[], handle: string): DxfGroup[] => {
    const result: DxfGroup[] = [];
    let start = 0;
    while (start < groups.length) {
      let end = start + 1;
      while (end < groups.length && groups[end].code !== 0) end++;
      const part = groups.slice(start, end);
      const isMain = start === 0;
      const braces = braceGroups(part, 0, xdataStart(part, part.length));
      const ownHandle = isMain ? handle : allocateHandle();
      let ownerDone = false;
      part.forEach((item, i) => {
        if (braces.some(([s, e]) => i >= s && i < e) || item.code === 360) return;
        if (item.code === 5 && i <= 2) result.push(group(5, ownHandle));
        else if (!isMain && item.code === 330 && !ownerDone) {
          ownerDone = true;
          result.push(group(330, handle));
        } else result.push(item);
      });
      start = end;
    }
    return result;
  };

  // ---- 図形(ENTITIES)の出力の並び ----
  type Piece = { kind: "record"; record: number } | { kind: "new"; bytes: Uint8Array; handle: string | null; expected: ExpectedEntity[] };
  const pieces: Piece[] = [];
  const expected: ExpectedEntity[] = [];
  const expectedOfRecord = new Map<number, ExpectedEntity[]>();
  /** 読み直したときの文字(読み込みは、書式のコードを取り除く) */
  const asRead = (text: CadText): CadText => {
    const mtext = writesAsMText(text);
    const value = mtext ? mtextContent(text.text) : text.text;
    const shown: CadText = { ...text, text: stripMtextFormatting(value) };
    if (mtext) {
      delete shown.widthFactor;
      if (shown.verticalAlign === "baseline") shown.verticalAlign = "bottom";
    }
    return shown;
  };
  const expectedLeaves = (entity: CadEntity, what: string, mode: CompareMode, depth = 0): ExpectedEntity[] => {
    if (entity.type === "TEXT") {
      if (entity.text === "" || (mode === "leaf" && isAttributeDefinition(entity))) return [];
      return [{ entity: asRead(entity), mode, what }];
    }
    if (entity.type === "INSERT") {
      // 外部参照として書いた参照は、読み直しても、中身が無い(参照するファイルは読まない)
      if (depth >= MAX_BLOCK_DEPTH || input.externalBlocks?.has(entity.block) === true) return [];
      const result: ExpectedEntity[] = [];
      // 属性定義の文字(参照の値)は、DXF では ATTRIB になり、読み込みでは表示されない
      const withoutAttributes = { ...entity, block: { ...entity.block, entities: entity.block.entities.filter((child) => !isAttributeDefinition(child)) } };
      for (const child of expandInsert(withoutAttributes)) appendAll(result, expectedLeaves(child, what, "leaf", depth + 1));
      return result;
    }
    if (entity.type === "DIMENSION") {
      const layout = layoutDimension(entity);
      if (layout === null) return [];
      const leaf = { layer: entity.layer, color: entity.color, ...(entity.lineDash === undefined ? {} : { lineDash: entity.lineDash }) };
      const result: ExpectedEntity[] = layout.segments.map(([start, end]) => ({ entity: { id: "", type: "LINE", ...leaf, start, end } as CadEntity, mode: "leaf" as const, what }));
      if (layout.arc !== null) {
        const { center, radius, startAngle, sweep } = layout.arc;
        const from = sweep >= 0 ? startAngle : startAngle + sweep;
        result.push({ entity: { id: "", type: "ARC", ...leaf, center, radius, startAngle: from, endAngle: from + Math.abs(sweep) } as CadEntity, mode: "leaf", what });
      }
      const text = dimensionTextEntity(entity, layout);
      if (text.text !== "") result.push({ entity: asRead(text), mode: "leaf", what });
      return result;
    }
    return [{ entity, mode, what }];
  };

  const emitNew = (entity: CadEntity, groups: DxfGroup[], what: string): void => {
    const handle = groups.find((item) => item.code === 5)?.value ?? null;
    if (handle !== null) handleOfId.set(entity.id, handle);
    pieces.push({ kind: "new", bytes: serialize(groups), handle, expected: expectedLeaves(entity, what, "shape") });
  };

  const writeNew = (entity: CadEntity): void => {
    emitNew(entity, entityRecordGroups(entity, context, { handle: allocateHandle(), owner: modelSpace, place: "model" }), `新しい図形(${entity.type})`);
    counts.added++;
  };

  // 取り込んだ記録のうち、図面に図形があるもの
  for (const entity of document.entities) {
    const info = importedById.get(entity.id);
    if (info !== undefined) anchored.add(info.record);
  }
  // 1つの記録から、いくつもの最上位の図形ができた記録(まれ)は、どれかを変えたら、図形ごとに作り直す
  const splitRecords = new Set<number>();
  for (const [record, ids] of topIdsByRecord) {
    if (ids.length <= 1 || !anchored.has(record)) continue;
    const changed = ids.some((id) => {
      const current = docEntityById.get(id);
      return current === undefined || !isUnchanged(originalOf(id), current);
    });
    if (changed) splitRecords.add(record);
  }

  const emittedRecords = new Set<number>();
  const emitRecord = (record: number): void => {
    if (emittedRecords.has(record)) return;
    emittedRecords.add(record);
    pieces.push({ kind: "record", record });
  };

  for (const entity of document.entities) {
    const info = importedById.get(entity.id);
    if (info === undefined) {
      // 複写した取り込み図形
      const sourceId = entity.sourceRecord?.id;
      const sourceInfo = sourceId === undefined ? undefined : importedById.get(sourceId);
      if (sourceInfo !== undefined && !sourceInfo.nested && (topIdsByRecord.get(sourceInfo.record)?.length ?? 0) === 1) {
        const original = parseGroups(recordBytes(sourceInfo.record));
        const originalEntity = originalOf(sourceId!);
        const moved = transformed(original, entity, originalEntity, recordType(sourceInfo.record));
        if (moved !== null) {
          const copy = patchAttributes(asCopy(moved, allocateHandle()), entity, originalEntity);
          emitNew(entity, copy, `複写した図形(${entity.type})`);
          counts.copied++;
          continue;
        }
      }
      writeNew(entity);
      continue;
    }
    const record = info.record;
    if (info.nested) {
      // ブロック・寸法の中身(読み取り専用)。記録は元のまま
      const original = originalOf(entity.id);
      if (!isUnchanged(original, entity)) nestedChanges++;
      if (!emittedRecords.has(record)) {
        emitRecord(record);
        recordOutput.set(record, null);
      }
      // 読み直すと、元の記録の中身になる。図面の図形が、レイヤーの付け替えなどで変わっていれば、元の図形と比べる
      const shown = original.layer === entity.layer && sameGeometry(original, entity) ? entity : original;
      const list = expectedOfRecord.get(record) ?? [];
      list.push({ entity: shown, mode: "leaf", what: `ブロック・寸法の中身(${entity.type})` });
      expectedOfRecord.set(record, list);
      continue;
    }
    if (splitRecords.has(record)) {
      // 作り直す(元の記録は取り除き、図形ごとに新しい記録)
      writeNew(entity);
      continue;
    }
    const original = originalOf(entity.id);
    emitRecord(record);
    const handle = index.recordHandles[record];
    if (!Number.isNaN(handle)) handleOfId.set(entity.id, hex(handle));
    if (isUnchanged(original, entity)) {
      recordOutput.set(record, null);
      expectedOfRecord.set(record, [{ entity, mode: "shape", what: `元のままの図形(${entity.type})` }]);
      continue;
    }
    const groups = parseGroups(recordBytes(record));
    const type = recordType(record);
    let next: DxfGroup[];
    if (sameGeometry(original, entity)) {
      next = patchAttributes(groups, entity, original);
      counts.patched++;
    } else {
      const moved = entity.sourceRecord?.id === entity.id ? transformed(groups, entity, original, type) : null;
      if (moved !== null) {
        next = patchAttributes(moved, entity, original);
        counts.transformed++;
      } else {
        next = regenerate(groups, entity, original, type);
        counts.regenerated++;
      }
    }
    recordOutput.set(record, serialize(next));
    expectedOfRecord.set(record, expectedLeaves(entity, `変えた図形(${entity.type})`, "shape"));
  }
  if (nestedChanges > 0) notes.push(`取り込んだブロック・寸法の中身の変更 ${nestedChanges} 個(レイヤー名の変更など)は、DXF では元のままです`);

  // 図面に無い記録を、直前の(残す)記録に付ける。取り除く記録の後ろのものは、さらに前の記録に付ける
  const glued = new Map<number, number[]>();
  const headGlue: number[] = [];
  let current: number[] = headGlue;
  for (let record = 0; record < index.recordCount; record++) {
    const hasTop = topIdsByRecord.has(record);
    const hasNested = nestedIdsByRecord.has(record);
    if (!hasTop && !hasNested) {
      current.push(record);
      continue;
    }
    if (anchored.has(record) && !splitRecords.has(record)) {
      current = [];
      glued.set(record, current);
    } else {
      const handle = index.recordHandles[record];
      if (!Number.isNaN(handle)) removedHandles.add(hex(handle));
      counts.removed++;
    }
  }

  // ---- ENTITIES の本体を組み立てる ----
  const entitiesSection = findSection(structure, "ENTITIES");
  if (entitiesSection === undefined) throw new Error("元の DXF に、ENTITIES セクションがありません");
  const firstRecord = index.recordCount > 0 ? index.recordStarts[0] : entitiesSection.endSec;
  const chunks: Uint8Array[] = [base.subarray(entitiesSection.bodyStart, firstRecord)];
  /** 出力の順の、図形の記録(描画順の表のため)。record = 元の記録(図面に無い記録が、モデル空間かを調べる) */
  const outputOrder: Array<{ handle: string; record: number | null; glued: boolean }> = [];
  const handleOfRecord = (record: number): string | null => (Number.isNaN(index.recordHandles[record]) ? null : hex(index.recordHandles[record]));
  const keepRecord = (record: number, isGlued = false): void => {
    chunks.push(recordBytes(record));
    const own = handleOfRecord(record);
    if (own !== null) outputOrder.push({ handle: own, record, glued: isGlued });
    const handle = index.recordHandles[record];
    if (!Number.isNaN(handle)) keptRecords.push({ handle, bytes: recordBytes(record) });
    counts.kept++;
  };
  for (const record of headGlue) keepRecord(record, true);
  for (const piece of pieces) {
    if (piece.kind === "new") {
      chunks.push(piece.bytes);
      appendAll(expected, piece.expected);
      if (piece.handle !== null) outputOrder.push({ handle: piece.handle, record: null, glued: false });
      continue;
    }
    const output = recordOutput.get(piece.record);
    if (output === null || output === undefined) keepRecord(piece.record);
    else {
      chunks.push(output);
      const own = handleOfRecord(piece.record);
      if (own !== null) outputOrder.push({ handle: own, record: piece.record, glued: false });
    }
    appendAll(expected, expectedOfRecord.get(piece.record) ?? []);
    for (const follower of glued.get(piece.record) ?? []) keepRecord(follower, true);
  }
  addSplice(entitiesSection.bodyStart, entitiesSection.endSec, concat(chunks));

  // 利用者が並びを変えたか(取り込んだ図形の、元のファイルの順と違う。または、新しい図形が、取り込んだ図形より前にある)
  const userReordered = (() => {
    let lastRecord = -1;
    let seenNew = false;
    for (const entity of document.entities) {
      const info = importedById.get(entity.id);
      if (info === undefined) {
        seenNew = true;
        continue;
      }
      if (info.record < lastRecord || seenNew) return true;
      lastRecord = Math.max(lastRecord, info.record);
    }
    return false;
  })();

  // ---- 表 ----
  // レイヤー
  const layers = tableState("LAYER");
  const plotStyleHandle = (() => {
    const zero = layers.table.entries.find((entry) => entry.name !== null && decodeName(entry.name, encodingLabel) === "0");
    if (zero === undefined) return null;
    return parseGroups(base.subarray(zero.start, zero.end)).find((item) => item.code === 390)?.value ?? null;
  })();
  const originalLayers = new Map<string, CadLayer>((imported?.layers ?? []).map((layer) => [layer.name, layer]));
  const invalidLayers: string[] = [];
  const layerLineType = (layer: CadLayer): string => {
    if (layer.lineType === undefined) return continuousName();
    return ensureLineTypeByName(layer.lineType) ?? continuousName();
  };
  for (const layer of document.layers) {
    if (!isValidSymbolName(layer.name)) invalidLayers.push(layer.name);
    const existing = layers.names.get(upper(layer.name));
    if (existing === undefined) {
      addTableRecord(layers, layer.name, (handle, owner) =>
        layerRecord(layer, handle, owner, { versionNumber, lineType: layerLineType(layer), plotStyleHandle, onApproximated: () => approximatedColors++ }),
      );
      continue;
    }
    const original = originalLayers.get(layer.name);
    if (imported === null && layer.name === "0") {
      // 空の DXF のレイヤー 0 は、図面のレイヤー 0 の設定で書き直す
    } else if (original === undefined || sameLayer(original, layer)) {
      continue;
    }
    const entry = layers.table.entries.find((item) => item.handle !== null && hex(item.handle) === existing.handle);
    if (entry === undefined) continue;
    const groups = parseGroups(base.subarray(entry.start, entry.end));
    addSplice(entry.start, entry.end, rewriteLayer(groups, layer, { versionNumber, lineType: layerLineType(layer), onApproximated: () => approximatedColors++ }));
  }
  if (invalidLayers.length > 0) notes.push(`DXF の名前に使えない文字を含むレイヤー名があります(${invalidLayers.slice(0, 5).join("、")})。開くソフトによっては読めません`);

  // ---- ブロックの定義(図面のブロックは、使われていなくても、すべて書く) ----
  for (const block of document.blocks) context.blockNameOf(block);
  if (renamedBlocks.length > 0) notes.push(`DXF の中の名前と重なるブロックの名前を変えました: ${renamedBlocks.slice(0, 5).join("、")}${renamedBlocks.length > 5 ? ` ほか ${renamedBlocks.length - 5} 個` : ""}`);

  // ---- グループ・描画順の表(OBJECTS) ----
  const objectsSection = findSection(structure, "OBJECTS");
  const objectSplices = new Map<DxfRecordRange, DxfGroup[]>();
  const newObjects: DxfGroup[][] = [];
  if (objectsSection === undefined) {
    if (document.groups.length > 0) notes.push(`この DXF には OBJECTS セクションが無いため(DWG から変換した図面など)、グループ ${document.groups.length} 個は書き出していません`);
  } else {
    const objectGroups = (range: DxfRecordRange): DxfGroup[] => objectSplices.get(range) ?? parseGroups(base.subarray(range.start, range.end));
    // 取り除いた図形を指す、グループの項目を外す
    if (removedHandles.size > 0) {
      for (const range of structure.objects) {
        if (range.type !== "GROUP") continue;
        const groups = objectGroups(range);
        const kept = groups.filter((item) => !(item.code === 340 && removedHandles.has(item.value.trim().toUpperCase())));
        if (kept.length !== groups.length) objectSplices.set(range, kept);
      }
    }
    // 描画順の表(モデル空間)
    const sortTable = structure.objects.find((range) => {
      if (range.type !== "SORTENTSTABLE") return false;
      const groups = parseGroups(base.subarray(range.start, range.end));
      const at = groups.findIndex((item) => item.code === 100 && item.value === "AcDbSortentsTable");
      return at >= 0 && groups.slice(at + 1).find((item) => item.code === 330)?.value.trim().toUpperCase() === modelSpace.toUpperCase();
    });
    if (sortTable !== undefined) {
      const groups = objectGroups(sortTable);
      const at = groups.findIndex((item) => item.code === 100 && item.value === "AcDbSortentsTable");
      const ownerAt = groups.findIndex((item, i) => i > at && item.code === 330);
      const end = mainPartEnd(groups);
      const pairs: Array<[string, DxfGroup, DxfGroup]> = [];
      for (let i = ownerAt + 1; i + 1 < end; i++) {
        if (groups[i].code === 331 && groups[i + 1].code === 5) {
          pairs.push([groups[i].value.trim().toUpperCase(), groups[i], groups[i + 1]]);
          i++;
        }
      }
      let nextGroups: DxfGroup[] | null = null;
      if (userReordered) {
        // 図面の順に、並べ直す(並びの鍵は、ハンドルを小さい順に並べたもの)。図面に無い記録(ハッチングなど)も、ペーパー空間のもの以外は入れる
        const finalOrder = outputOrder
          .filter((item) => !item.glued || item.record === null || !isPaperSpace(parseGroups(recordBytes(item.record))))
          .map((item) => item.handle);
        const keys = finalOrder.map((handle) => parseInt(handle, 16)).sort((a, b) => a - b);
        const rebuilt: DxfGroup[] = [];
        finalOrder.forEach((handle, i) => rebuilt.push(group(331, handle), group(5, hex(keys[i]))));
        nextGroups = [...groups.slice(0, ownerAt + 1), ...rebuilt, ...groups.slice(end)];
      } else if (pairs.some(([handle]) => removedHandles.has(handle))) {
        const kept = pairs.filter(([handle]) => !removedHandles.has(handle)).flatMap(([, a, b]) => [a, b]);
        nextGroups = [...groups.slice(0, ownerAt + 1), ...kept, ...groups.slice(end)];
      }
      if (nextGroups !== null) objectSplices.set(sortTable, nextGroups);
    }
    // グループ
    if (document.groups.length > 0) {
      const root = structure.objects.find((range) => range.type === "DICTIONARY");
      if (root === undefined) {
        notes.push(`この DXF には辞書(DICTIONARY)が無いため、グループ ${document.groups.length} 個は書き出していません`);
      } else {
        const rootGroups = objectGroups(root);
        const rootHandle = root.handle === null ? "0" : hex(root.handle);
        let dictionaryHandle: string | null = null;
        for (let i = 0; i + 1 < rootGroups.length; i++) {
          if (rootGroups[i].code === 3 && rootGroups[i].value === "ACAD_GROUP" && (rootGroups[i + 1].code === 350 || rootGroups[i + 1].code === 360)) {
            dictionaryHandle = rootGroups[i + 1].value.trim().toUpperCase();
            break;
          }
        }
        let dictionary = dictionaryHandle === null ? undefined : structure.objects.find((range) => range.handle !== null && hex(range.handle) === dictionaryHandle);
        let dictionaryGroups: DxfGroup[];
        let isNewDictionary = false;
        if (dictionary === undefined) {
          dictionaryHandle = allocateHandle();
          dictionaryGroups = dictionaryObject(dictionaryHandle, rootHandle, []);
          isNewDictionary = true;
          const end = mainPartEnd(rootGroups);
          objectSplices.set(root, [...rootGroups.slice(0, end), group(3, "ACAD_GROUP"), group(350, dictionaryHandle), ...rootGroups.slice(end)]);
        } else {
          dictionaryGroups = objectGroups(dictionary);
        }
        const usedGroupNames = new Set<string>();
        for (let i = 0; i < dictionaryGroups.length; i++) if (dictionaryGroups[i].code === 3) usedGroupNames.add(upper(decodeName(dictionaryGroups[i].value, encodingLabel)));
        const entries: DxfGroup[] = [];
        let unnamedNumber = 0;
        let skippedMembers = 0;
        const renamedGroups: string[] = [];
        for (const item of document.groups) {
          const unnamed = item.name.startsWith("*");
          let name: string;
          if (unnamed) {
            do unnamedNumber++;
            while (usedGroupNames.has(`*A${unnamedNumber}`));
            name = `*A${unnamedNumber}`;
          } else {
            name = isValidSymbolName(item.name) ? item.name : "GROUP";
            if (usedGroupNames.has(upper(name))) {
              let n = 2;
              while (usedGroupNames.has(upper(`${name}_${n}`))) n++;
              name = `${name}_${n}`;
            }
            if (name !== item.name) renamedGroups.push(`${item.name} → ${name}`);
          }
          usedGroupNames.add(upper(name));
          const members: string[] = [];
          for (const id of item.ids) {
            const handle = handleOfId.get(id);
            if (handle === undefined) skippedMembers++;
            else members.push(handle);
          }
          const handle = allocateHandle();
          newObjects.push(groupObject(handle, dictionaryHandle!, unnamed, members));
          entries.push(group(3, name), group(350, handle));
        }
        const end = mainPartEnd(dictionaryGroups);
        const nextDictionary = [...dictionaryGroups.slice(0, end), ...entries, ...dictionaryGroups.slice(end)];
        if (isNewDictionary) newObjects.unshift(nextDictionary);
        else objectSplices.set(dictionary!, nextDictionary);
        if (renamedGroups.length > 0) notes.push(`DXF の中の名前と重なるグループの名前を変えました: ${renamedGroups.slice(0, 5).join("、")}`);
        if (skippedMembers > 0) notes.push(`グループの図形のうち ${skippedMembers} 個(ブロック・寸法の中身など)は、DXF のグループに入れられませんでした`);
        dictionary = undefined;
      }
    }
    for (const [range, groups] of objectSplices) addSplice(range.start, range.end, groups);
    if (newObjects.length > 0) addSplice(objectsSection.endSec, objectsSection.endSec, newObjects.flat());
  }

  // ---- 表とブロックの書き換えを、まとめる(ブロックの定義で、表に記録が足されるので、最後に) ----
  for (const state of tableStates.values()) {
    if (state.added.length === 0) continue;
    addSplice(state.table.endTab, state.table.endTab, state.added.flat());
    if (state.table.name.toUpperCase() === "DIMSTYLE") {
      // 寸法スタイルの表の頭に、記録のハンドルの一覧(340)があれば、足した記録も入れる
      const head = parseGroups(base.subarray(state.table.head.start, state.table.head.end));
      const at = head.findIndex((item) => item.code === 100 && item.value === "AcDbDimStyleTable");
      if (at >= 0) {
        const added = state.added.map((groups) => groups.find((item) => item.code === 105)?.value).filter((value): value is string => value !== undefined);
        const countAt = head.findIndex((item, i) => i > at && item.code === 71);
        const next = head.slice();
        if (countAt >= 0) next[countAt] = group(71, Math.trunc(realOf(head[countAt])) + added.length);
        const end = mainPartEnd(next);
        next.splice(end, 0, ...added.map((handle) => group(340, handle)));
        addSplice(state.table.head.start, state.table.head.end, next);
      }
    }
  }
  if (newBlocks.length > 0) {
    const blocksSection = findSection(structure, "BLOCKS");
    if (blocksSection === undefined) throw new Error("元の DXF に、BLOCKS セクションがありません");
    addSplice(blocksSection.endSec, blocksSection.endSec, newBlocks.flatMap((block) => block.groups.flat()));
  }

  // ---- ヘッダー変数 ----
  const setHeader = (name: string, code: number, value: string | number): void => {
    const variable = structure.header.find((item) => item.name === name);
    const groups = [group(9, name), group(code, value)];
    if (variable !== undefined) {
      addSplice(variable.start, variable.end, groups);
      return;
    }
    const headerSection = findSection(structure, "HEADER");
    if (headerSection !== undefined) addSplice(headerSection.endSec, headerSection.endSec, groups);
  };
  const originalLtScale = imported?.ltScale ?? 1;
  if (document.ltScale !== originalLtScale) setHeader("$LTSCALE", 40, document.ltScale);
  const originalPoint = imported?.pointStyle ?? { mode: 0, size: 0 };
  if (document.pointStyle.mode !== originalPoint.mode) setHeader("$PDMODE", 70, document.pointStyle.mode);
  if (document.pointStyle.size !== originalPoint.size) setHeader("$PDSIZE", 40, document.pointStyle.size);
  if (nextHandle > Math.max(handseed, structure.maxHandle + 1, 1) || handseed <= structure.maxHandle) setHeader("$HANDSEED", 5, hex(nextHandle));

  if (approximatedColors > 0) notes.push(`2000版では、色番号で表せない色 ${approximatedColors} 個を、近い色番号の色にしました`);

  return { bytes: applySplices(base, splices), notes, expected, keptRecords, approximatedColors, lineTypeNames, counts };
}

/** ペーパー空間の図形の記録か(67 が 1) */
function isPaperSpace(groups: readonly DxfGroup[]): boolean {
  const end = mainPartEnd(groups);
  for (let i = 1; i < end; i++) if (groups[i].code === 67) return groups[i].value.trim() === "1";
  return false;
}

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

/** レイヤーの設定が同じか(色・表示・線種・線の太さ・ロック) */
function sameLayer(a: CadLayer, b: CadLayer): boolean {
  return (
    a.color.toLowerCase() === b.color.toLowerCase() &&
    a.visible === b.visible &&
    lineTypeKeyOf(a.lineType ?? "CONTINUOUS") === lineTypeKeyOf(b.lineType ?? "CONTINUOUS") &&
    (a.lineWeight ?? null) === (b.lineWeight ?? null) &&
    (a.locked === true) === (b.locked === true)
  );
}

/** レイヤーの記録の、色・表示・線種・線の太さ・ロックを書き換える(ハンドル・印刷スタイル・XDATA などは元のまま) */
function rewriteLayer(groups: DxfGroup[], layer: CadLayer, options: { versionNumber: number; lineType: string; onApproximated: () => void }): DxfGroup[] {
  const fresh = layerRecord(layer, "0", "0", { ...options, plotStyleHandle: null });
  const want = (code: number): DxfGroup[] => fresh.filter((item) => item.code === code);
  const end = mainPartEnd(groups);
  const xdata = xdataStart(groups, end);
  const result: DxfGroup[] = [];
  let placed = false;
  for (let i = 0; i < xdata; i++) {
    const item = groups[i];
    if (item.code === 70) {
      // ロック(4)は図面の設定。表示するなら、凍結(1)も外す
      let flags = Math.trunc(realOf(item));
      if (!Number.isFinite(flags)) flags = 0;
      flags = layer.locked === true ? flags | 4 : flags & ~4;
      if (layer.visible) flags &= ~1;
      result.push(group(70, flags));
      continue;
    }
    if (item.code === 62 || item.code === 420 || item.code === 430 || item.code === 6 || item.code === 370) {
      if (!placed) {
        result.push(...want(62), ...want(420), ...want(6), ...want(370));
        placed = true;
      }
      continue;
    }
    result.push(item);
  }
  if (!placed) result.push(...want(62), ...want(420), ...want(6), ...want(370));
  return [...result, ...groups.slice(xdata)];
}
