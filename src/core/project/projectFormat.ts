// プロジェクトファイル(Phase 21)の中身(project.json)の形と、図面との変換。画面にも、ファイル形式(ZIP)にも、保存先にも依存しない。
//
// プロジェクトファイル = 1つの図面。中身は、図面(モデル: 図形・レイヤー・線種・ブロック・グループなど)、文字・寸法のスタイル、
// 取り込んだ元の DXF の情報(DXF・DWG から開いた図面だけ。DXF そのものは、ZIP の別の項目に入れる)。
// まだ機能の無い項目(図面情報・改訂・コメント・パラメータ)は、空の欄として場所だけを用意する(後の Phase で、形式を変えずに足す)。
// 外部参照(Phase 23。版 2): 情報を references に書き、中身の DXF は ZIP の references/<番号>.dxf に入れる。開くときに、中身を読み直す。
// レイアウト(Phase 24。版 3): layouts に、用紙(大きさ・向き)とビューポート(位置・大きさ・映す範囲・尺度・ロック・表示しないレイヤー)を書く。
// 印刷スタイル(Phase 25。版 4): printStyles に図面の印刷スタイル(内蔵のものは書かない)を、レイアウトの printStyle に使うスタイルの名前を書く。
//
// 読み込みは、外から来たデータとして、項目ごとに型・範囲・つながり(レイヤー・ブロック・グループの図形)を確かめる。知らない項目は捨てる。
import { createDocument } from "../model/document";
import type { CadDocument } from "../model/document";
import { asArray, asColor, asNumber, asObject, asPoint, asString, entityFromProjectJson, entityToProjectJson, JsonFormatError, parametricToJson, readParametric } from "../model/entityJson";
import { MAX_BLOCK_DEPTH } from "../block/blockGeometry";
import { attributeRulesError, attributeValuesError, MAX_ATTRIBUTE_TEXT_LENGTH, MAX_ATTRIBUTES } from "../block/blockAttributes";
import { MAX_TITLE_BLOCK_SCALE, MIN_TITLE_BLOCK_SCALE, titleBlockProblem } from "../layout/paperContent";
import { MAX_REVISION_TABLE_SCALE, MIN_REVISION_TABLE_SCALE, revisionTableProblem } from "../layout/revisionTable";
import { MAX_REVISIONS, revisionsProblem } from "../revision/revisions";
import { constraintsProblem, MAX_CONSTRAINTS } from "../constraint/constraints";
import { constraintsUnsatisfied } from "../constraint/constraintCheck";
import { fieldLabel, isSheetInfoField, PROJECT_INFO_FIELDS, validateInfoValue, validatePdfNamePattern } from "./projectInfo";
import { MAX_BASE_POINTS, validateBasePointName, validateBlockCategory, validateBlockName } from "../block/blockRules";
import { normalizeTextStyleTable } from "../text/textStyle";
import type { TextStyleTable } from "../text/textStyle";
import { normalizeDimensionStyleTable } from "../dimension/dimensionStyle";
import type { DimensionStyleTable } from "../dimension/dimensionStyle";
import { validateReferenceName } from "../reference/referenceRules";
import {
  isPaperOrientation,
  isPaperSize,
  MAX_LAYOUT_COORDINATE,
  MAX_LAYOUTS,
  MAX_TOTAL_VIEWPORTS,
  MAX_VIEWPORT_ID_LENGTH,
  MAX_VIEWPORT_SCALE,
  MAX_VIEWPORT_SIZE,
  MAX_VIEWPORTS,
  MIN_VIEWPORT_SCALE,
  validateLayoutName,
} from "../layout/layoutRules";
import { equipmentListProblem } from "../equipment/equipmentList";
import { MACHINE_VIEW_KINDS, machinesProblem, MAX_MACHINE_GAP, MAX_MACHINE_NAME_LENGTH, MAX_MACHINES } from "../machine/machineRules";
import { findPrintStyle, MAX_PRINT_STYLES, printStyleProblem, validatePrintStyleName } from "../print/printStyle";
import type { CadBlock, CadBlockPoint, CadConstraint, CadConstraintKind, CadConstraintPoint, CadEntity, CadGroup, CadLayer, CadLayout, CadLineType, CadMachine, CadMachineViewKind, CadModelStats, CadPointStyle, CadReference, CadRevision, CadRevisionTable, CadTitleBlock, CadViewport, EquipmentColumnSetting, EquipmentListSettings, PrintLayerRule, PrintStyle, ProjectInfo, ProjectInfoField, SheetInfoField } from "../../types/cad";

/** プロジェクトファイルの印(project.json の format) */
export const PROJECT_FORMAT = "2dcad-project";
/** いまの形式の版(project.json の projectVersion)。形を変えるときは上げて、移行(projectMigration.ts)を足す */
export const PROJECT_VERSION = 12;
/** プロジェクトファイルの拡張子 */
export const PROJECT_FILE_EXTENSION = ".cadproj";

/** 図形の数の上限(図面・1つのブロックの中身) */
export const MAX_PROJECT_ENTITIES = 10_000_000;
const MAX_LAYERS = 100_000;
/** ファイル全体の、ビューポートの「表示しないレイヤー」の数の上限 */
const MAX_TOTAL_HIDDEN_LAYERS = 1_000_000;
const MAX_BLOCKS = 100_000;
const MAX_GROUPS = 1_000_000;
const MAX_LINE_TYPES = 10_000;
/** 外部参照の数の上限(Phase 23。ZIP の外部参照の項目の数の上限にも使う) */
export const MAX_REFERENCES = 1_000;
/** レイアウトの数・1つのレイアウトのビューポートの数の上限 */

/**
 * 外部参照の情報(Phase 23)。中身の DXF(DWG なら変換したもの)は、ZIP の entry の項目に入れる。
 * fingerprint = 保存したときの中身の印(開くときに読み直した中身の印と比べる)
 */
export type ProjectReferenceInfo = { name: string; fileName: string; fromDwg: boolean; byteLength: number; fingerprint: string; entry: string };

/** 外部参照の情報から、定義(中身を読み直したもの)を得る。読めなければ例外(JsonFormatError など) */
export type ReferenceLoader = (info: ProjectReferenceInfo) => CadReference;

/** 外部参照の中身の DXF の、ZIP の項目名(1 から数える) */
export function referenceEntryName(index: number): string {
  return `references/${index + 1}.dxf`;
}

/** 外部参照の中身の DXF の項目名の形 */
export const REFERENCE_ENTRY_PATTERN = /^references\/[1-9][0-9]{0,5}\.dxf$/;

/** 図面の外部参照の情報(ZIP の項目名は、表の順に references/1.dxf, references/2.dxf …) */
export function projectReferenceInfos(document: CadDocument): ProjectReferenceInfo[] {
  return document.references.map((reference, i) => ({
    name: reference.name,
    fileName: reference.fileName,
    fromDwg: reference.fromDwg,
    byteLength: reference.bytes.byteLength,
    fingerprint: reference.fingerprint,
    entry: referenceEntryName(i),
  }));
}

/** 図面の外部参照の情報を、名前で引いて、図面の定義をそのまま返す読み方(保存の形にそろえるとき。中身は読み直さない) */
export function referencesOf(document: CadDocument): ReferenceLoader {
  return (info) => {
    const found = document.references.find((reference) => reference.name === info.name);
    if (found === undefined) throw new JsonFormatError(`外部参照「${info.name}」がありません`);
    return found;
  };
}

/** プロジェクトが持つスタイル(保存したときの文字・寸法のスタイルの一覧。開いたら、このスタイルを使う) */
export type ProjectStyles = { text: TextStyleTable; dimension: DimensionStyleTable };

/**
 * 取り込んだ元の DXF の情報(DXF・DWG から開いた図面だけ)。DXF そのもの(DWG なら変換後)は、ZIP の別の項目に入れる。
 * fingerprint = 取り込んだときの図形の ID と種類の並びの印(importFingerprint)。開くときに DXF を読み直して同じ印になれば、
 * 取り込んだ図形を、元データと対応づけ直せる(違えば、取り込んだ図形は編集できないものとして開く)。
 * fromDwg = DWG から変換した DXF か(読み直すとき、取り込んだときと同じ読み方にするため)
 */
export type ProjectSourceInfo = { fileName: string; byteLength: number; fingerprint: string; fromDwg: boolean };

/** プロジェクトの中身(図面と、図面と一緒に保存するもの) */
export type ProjectContent = {
  document: CadDocument;
  styles: ProjectStyles;
  source: ProjectSourceInfo | null;
  /** 保存した日時(ISO 8601)。読み込んだときは、ファイルの値 */
  savedAt: string;
};

// ---- 書く ----

function layerToJson(layer: CadLayer): Record<string, unknown> {
  return {
    name: layer.name,
    color: layer.color,
    visible: layer.visible,
    ...(layer.lineType === undefined ? {} : { lineType: layer.lineType }),
    ...(layer.lineWeight === undefined ? {} : { lineWeight: layer.lineWeight }),
    ...(layer.locked === true ? { locked: true } : {}),
  };
}

function blockToJson(block: CadBlock): Record<string, unknown> {
  return {
    name: block.name,
    ...(block.category === undefined ? {} : { category: block.category }),
    basePoint: { x: block.basePoint.x, y: block.basePoint.y },
    ...(block.basePoints === undefined || block.basePoints.length === 0 ? {} : { basePoints: block.basePoints.map((p) => ({ name: p.name, point: { x: p.point.x, y: p.point.y } })) }),
    entities: block.entities.map((entity) => entityToProjectJson(entity)),
    ...(block.parametric === undefined ? {} : { parametric: parametricToJson(block.parametric) }),
  };
}

/** プロジェクトの中身を、project.json に書く形(JSON.stringify できるオブジェクト)にする */
export function projectToJson(content: ProjectContent): Record<string, unknown> {
  const document = content.document;
  return {
    format: PROJECT_FORMAT,
    projectVersion: PROJECT_VERSION,
    savedAt: content.savedAt,
    model: {
      units: document.units,
      layers: document.layers.map(layerToJson),
      lineTypes: document.lineTypes.map((lineType) => ({ name: lineType.name, elements: lineType.elements.slice() })),
      ltScale: document.ltScale,
      pointStyle: { mode: document.pointStyle.mode, size: document.pointStyle.size },
      nextNewId: document.nextNewId,
      importStats: document.importStats,
      blocks: document.blocks.map(blockToJson),
      entities: document.entities.map((entity) => entityToProjectJson(entity)),
      groups: document.groups.map((group) => ({ name: group.name, ids: group.ids.slice() })),
    },
    styles: { text: content.styles.text, dimension: content.styles.dimension },
    source: content.source === null ? null : { fileName: content.source.fileName, byteLength: content.source.byteLength, fingerprint: content.source.fingerprint, fromDwg: content.source.fromDwg },
    references: projectReferenceInfos(document),
    layouts: document.layouts.map(layoutToJson),
    printStyles: document.printStyles.map(printStyleToJson),
    projectInformation: projectInfoToJson(document.projectInfo),
    machines: document.machines.map((machine) => ({ name: machine.name, gap: machine.gap, views: { ...machine.views } })),
    equipmentList: equipmentListToJson(document.equipmentList),
    revisions: document.revisions.map((revision) => ({ number: revision.number, date: revision.date, description: revision.description, designer: revision.designer })),
    constraints: document.constraints.map((constraint) => ({
      id: constraint.id,
      kind: constraint.kind,
      entities: constraint.entities.slice(),
      ...(constraint.points !== undefined ? { points: constraint.points.slice() } : {}),
      ...(constraint.side !== undefined ? { side: constraint.side } : {}),
      ...(constraint.value !== undefined ? { value: constraint.value } : {}),
    })),
    // 後の Phase で使う欄(いまは空)
    comments: [],
    parametric: {},
  };
}

/** プロジェクトの中身を、project.json の文字列にする */
export function serializeProject(content: ProjectContent): string {
  return JSON.stringify(projectToJson(content));
}

// ---- 読む ----

type Raw = Record<string, unknown>;

function fail(path: string, why: string): never {
  throw new JsonFormatError(`${path}: ${why}`);
}

function readLayer(value: unknown, path: string): CadLayer {
  const raw = asObject(value, path);
  const name = asString(raw.name, `${path}.name`, 255);
  if (name === "") fail(`${path}.name`, "空です");
  if (typeof raw.visible !== "boolean") fail(`${path}.visible`, "真偽値ではありません");
  if (raw.locked !== undefined && typeof raw.locked !== "boolean") fail(`${path}.locked`, "真偽値ではありません");
  const lineType = raw.lineType === undefined ? undefined : asString(raw.lineType, `${path}.lineType`, 255);
  const lineWeight = raw.lineWeight === undefined ? undefined : asNumber(raw.lineWeight, `${path}.lineWeight`, 0, 1000);
  return {
    name,
    color: asColor(raw.color, `${path}.color`),
    visible: raw.visible,
    ...(lineType === undefined ? {} : { lineType }),
    ...(lineWeight === undefined ? {} : { lineWeight }),
    ...(raw.locked === true ? { locked: true } : {}),
  };
}

function readLineType(value: unknown, path: string): CadLineType {
  const raw = asObject(value, path);
  const elements = asArray(raw.elements, `${path}.elements`, 64).map((item, i) => asNumber(item, `${path}.elements[${i}]`, -1e6, 1e6));
  return { name: asString(raw.name, `${path}.name`, 255), elements };
}

function readPointStyle(value: unknown, path: string): CadPointStyle {
  const raw = asObject(value, path);
  return { mode: asNumber(raw.mode, `${path}.mode`, -1e6, 1e6), size: asNumber(raw.size, `${path}.size`, -1e12, 1e12) };
}

function readImportStats(value: unknown, path: string): CadModelStats | null {
  if (value === null || value === undefined) return null;
  const raw = asObject(value, path);
  const breakdownRaw = asObject(raw.unsupportedBreakdown, `${path}.unsupportedBreakdown`);
  const breakdown: Record<string, number> = {};
  const keys = Object.keys(breakdownRaw);
  if (keys.length > 10_000) fail(`${path}.unsupportedBreakdown`, "項目が多すぎます");
  for (const key of keys) breakdown[asString(key, `${path}.unsupportedBreakdown`)] = asNumber(breakdownRaw[key], `${path}.unsupportedBreakdown.${key}`, 0, 1e12);
  return {
    totalEntityCount: asNumber(raw.totalEntityCount, `${path}.totalEntityCount`, 0, 1e12),
    supportedEntityCount: asNumber(raw.supportedEntityCount, `${path}.supportedEntityCount`, 0, 1e12),
    unsupportedEntityCount: asNumber(raw.unsupportedEntityCount, `${path}.unsupportedEntityCount`, 0, 1e12),
    unsupportedBreakdown: breakdown,
  };
}

function readBasePoints(value: unknown, path: string): CadBlockPoint[] {
  const items = asArray(value, path, MAX_BASE_POINTS);
  const points: CadBlockPoint[] = [];
  items.forEach((item, i) => {
    const raw = asObject(item, `${path}[${i}]`);
    const name = validateBasePointName(asString(raw.name, `${path}[${i}].name`), points);
    if (!name.ok) fail(`${path}[${i}].name`, name.error);
    points.push({ name: name.value, point: asPoint(raw.point, `${path}[${i}].point`) });
  });
  return points;
}

/**
 * ブロック表を読む。定義の中の参照は、名前で、同じ表の定義を指す(内側が先とは限らないので、必要になったときに作る)。
 * 自分自身を(入れ子を含めて)参照する定義・深すぎる入れ子・無い定義の参照は、断る。並びは、ファイルの順のまま。
 */
function readBlocks(value: unknown, path: string, layerNames: ReadonlySet<string>): CadBlock[] {
  const items = asArray(value ?? [], path, MAX_BLOCKS);
  const heads = new Map<string, { raw: Raw; index: number; head: Omit<CadBlock, "entities"> }>();
  items.forEach((item, i) => {
    const at = `${path}[${i}]`;
    const raw = asObject(item, at);
    const name = validateBlockName(asString(raw.name, `${at}.name`, 255), []);
    if (!name.ok) fail(`${at}.name`, name.error);
    const key = name.value.toUpperCase();
    if (heads.has(key)) fail(`${at}.name`, `ブロック「${name.value}」が重なります`);
    const category = raw.category === undefined ? { ok: true as const, value: null } : validateBlockCategory(asString(raw.category, `${at}.category`, 255));
    if (!category.ok) fail(`${at}.category`, category.error);
    const basePoints = raw.basePoints === undefined ? [] : readBasePoints(raw.basePoints, `${at}.basePoints`);
    heads.set(key, {
      raw,
      index: i,
      head: {
        name: name.value,
        ...(category.value === null ? {} : { category: category.value }),
        basePoint: asPoint(raw.basePoint, `${at}.basePoint`),
        ...(basePoints.length === 0 ? {} : { basePoints }),
      },
    });
  });
  const built = new Map<string, CadBlock>();
  const visiting = new Set<string>();
  const build = (key: string, depth: number): CadBlock => {
    const done = built.get(key);
    if (done !== undefined) return done;
    const entry = heads.get(key);
    if (entry === undefined) fail(path, "入れ子のブロックの定義がありません");
    const at = `${path}[${entry.index}]`;
    if (visiting.has(key)) fail(at, `ブロック「${entry.head.name}」が、自分自身を参照しています`);
    if (depth >= MAX_BLOCK_DEPTH) fail(at, `入れ子が深すぎます(${MAX_BLOCK_DEPTH} 段まで)`);
    visiting.add(key);
    const raws = asArray(entry.raw.entities, `${at}.entities`, MAX_PROJECT_ENTITIES);
    const ids = new Set<string>();
    const entities: CadEntity[] = raws.map((item, i) => {
      // ブロックの中に、外部参照は置けない(external なら、引かない)
      const entity = entityFromProjectJson(item, `${at}.entities[${i}]`, (inner, external) => (!external && heads.has(inner.toUpperCase()) ? build(inner.toUpperCase(), depth + 1) : undefined));
      if (ids.has(entity.id)) fail(`${at}.entities[${i}].id`, `図形の ID「${entity.id}」が重なります`);
      ids.add(entity.id);
      if (!layerNames.has(entity.layer)) fail(`${at}.entities[${i}].layer`, `レイヤー「${entity.layer}」がありません`);
      // 非表示の機械の図の目印は、図面の図形だけが持てる(ブロックの中に、見えない参照を残さない。Phase 28)
      if (entity.type === "INSERT" && entity.machineHidden === true) fail(`${at}.entities[${i}].machineHidden`, "ブロックの中の参照は、非表示にできません");
      return entity;
    });
    visiting.delete(key);
    const attributeError = attributeRulesError(entities);
    if (attributeError !== null) fail(`${at}.entities`, attributeError);
    // パラメトリックなブロック(Phase 27)
    const parametric = entry.raw.parametric === undefined ? undefined : readParametric(entry.raw.parametric, `${at}.parametric`, entities);
    const block: CadBlock = { ...entry.head, entities, ...(parametric === undefined ? {} : { parametric }) };
    built.set(key, block);
    return block;
  };
  // ファイルの順に作る(参照された定義は、その時点で先に作られる)。表の並びは、ファイルの順
  return [...heads.keys()].map((key) => build(key, 0));
}

function projectInfoToJson(info: ProjectInfo): Record<string, unknown> {
  const json: Record<string, unknown> = {};
  for (const field of PROJECT_INFO_FIELDS) json[field.key] = info[field.key];
  json.pdfNamePattern = info.pdfNamePattern;
  return json;
}

/** 案件情報を読む(版 4 までの空の欄は、どの項目も空)。項目の値は、前後の空白を除いて確かめる */
function readProjectInfo(value: unknown, path: string): ProjectInfo {
  const raw = asObject(value ?? {}, path);
  const info: Record<string, string> = {};
  for (const field of PROJECT_INFO_FIELDS) {
    const checked = validateInfoValue(raw[field.key] === undefined ? "" : asString(raw[field.key], `${path}.${field.key}`, 10_000), field.label);
    if (!checked.ok) fail(`${path}.${field.key}`, checked.error);
    info[field.key] = checked.value;
  }
  const pattern = validatePdfNamePattern(raw.pdfNamePattern === undefined ? "" : asString(raw.pdfNamePattern, `${path}.pdfNamePattern`, 10_000));
  if (!pattern.ok) fail(`${path}.pdfNamePattern`, pattern.error);
  return { ...(info as Record<ProjectInfoField, string>), pdfNamePattern: pattern.value };
}

/** レイアウトの表題欄を読む(ブロックが図面にあること。名前は図面の書き方にそろえる) */
function readTitleBlock(value: unknown, path: string, blockByKey: ReadonlyMap<string, CadBlock>): CadTitleBlock {
  const raw = asObject(value, path);
  const name = asString(raw.block, `${path}.block`, 255);
  const block = blockByKey.get(name.toUpperCase());
  if (block === undefined) fail(`${path}.block`, `ブロック「${name}」がありません`);
  let attributes: Record<string, string> | undefined;
  if (raw.attributes !== undefined) {
    const rawAttributes = asObject(raw.attributes, `${path}.attributes`);
    const keys = Object.keys(rawAttributes);
    if (keys.length > MAX_ATTRIBUTES) fail(`${path}.attributes`, `属性が多すぎます(${MAX_ATTRIBUTES} 個まで)`);
    attributes = {};
    for (const key of keys) {
      const tag = key.toUpperCase();
      // 大文字にすると同じになるタグが 2 つあれば、どちらの値か決められないので断る(黙って片方を捨てない)
      if (Object.prototype.hasOwnProperty.call(attributes, tag)) fail(`${path}.attributes.${key}`, `属性「${tag}」が重なります`);
      attributes[tag] = asString(rawAttributes[key], `${path}.attributes.${key}`, MAX_ATTRIBUTE_TEXT_LENGTH);
    }
    const error = attributeValuesError(attributes);
    if (error !== null) fail(`${path}.attributes`, error);
  }
  const titleBlock: CadTitleBlock = {
    block: block.name,
    position: asPoint(raw.position, `${path}.position`),
    scale: asNumber(raw.scale, `${path}.scale`, MIN_TITLE_BLOCK_SCALE, MAX_TITLE_BLOCK_SCALE),
    ...(attributes === undefined ? {} : { attributes }),
  };
  const problem = titleBlockProblem(titleBlock, MAX_LAYOUT_COORDINATE);
  if (problem !== null) fail(path, problem);
  return titleBlock;
}

/** レイアウトごとの案件情報の上書きを読む(空の値は持たない) */
function readSheetInfo(value: unknown, path: string): CadLayout["sheetInfo"] {
  const raw = asObject(value, path);
  const sheet: Partial<Record<SheetInfoField, string>> = {};
  for (const key of Object.keys(raw)) {
    if (!isSheetInfoField(key)) fail(`${path}.${key}`, "レイアウトごとには上書きできない項目です");
    const checked = validateInfoValue(asString(raw[key], `${path}.${key}`, 10_000), fieldLabel(key));
    if (!checked.ok) fail(`${path}.${key}`, checked.error);
    if (checked.value !== "") sheet[key] = checked.value;
  }
  return Object.keys(sheet).length === 0 ? undefined : sheet;
}

function layoutToJson(layout: CadLayout): Record<string, unknown> {
  return {
    name: layout.name,
    paper: layout.paper,
    orientation: layout.orientation,
    viewports: layout.viewports.map((viewport) => ({
      id: viewport.id,
      center: { x: viewport.center.x, y: viewport.center.y },
      width: viewport.width,
      height: viewport.height,
      viewCenter: { x: viewport.viewCenter.x, y: viewport.viewCenter.y },
      scale: viewport.scale,
      locked: viewport.locked,
      hiddenLayers: viewport.hiddenLayers.slice(),
    })),
    ...(layout.printStyle === undefined ? {} : { printStyle: layout.printStyle }),
    ...(layout.frame === undefined ? {} : { frame: { binding: layout.frame.binding } }),
    ...(layout.titleBlock === undefined
      ? {}
      : {
          titleBlock: {
            block: layout.titleBlock.block,
            position: { x: layout.titleBlock.position.x, y: layout.titleBlock.position.y },
            scale: layout.titleBlock.scale,
            ...(layout.titleBlock.attributes === undefined ? {} : { attributes: { ...layout.titleBlock.attributes } }),
          },
        }),
    ...(layout.revisionTable === undefined ? {} : { revisionTable: { position: { x: layout.revisionTable.position.x, y: layout.revisionTable.position.y }, scale: layout.revisionTable.scale } }),
    ...(layout.sheetInfo === undefined ? {} : { sheetInfo: { ...layout.sheetInfo } }),
  };
}

/** 改訂表を読む(Phase 32) */
function readRevisionTable(value: unknown, path: string): CadRevisionTable {
  const raw = asObject(value, path);
  const table: CadRevisionTable = { position: asPoint(raw.position, `${path}.position`), scale: asNumber(raw.scale, `${path}.scale`, MIN_REVISION_TABLE_SCALE, MAX_REVISION_TABLE_SCALE) };
  const problem = revisionTableProblem(table, MAX_LAYOUT_COORDINATE);
  if (problem !== null) fail(path, problem);
  return table;
}

/** 拘束の表を読む(Phase 34)。決まりは、図面に適用するときと同じ(constraintsProblem。線が図面にあることも確かめる)。線の形が拘束を満たしていることも確かめる */
function readConstraints(value: unknown, path: string, entities: readonly CadEntity[]): CadConstraint[] {
  const constraints = asArray(value ?? [], path, MAX_CONSTRAINTS).map((item, i): CadConstraint => {
    const at = `${path}[${i}]`;
    const raw = asObject(item, at);
    return {
      id: asString(raw.id, `${at}.id`, 100),
      kind: asString(raw.kind, `${at}.kind`, 100) as CadConstraintKind,
      entities: asArray(raw.entities, `${at}.entities`, 3).map((id, j) => asString(id, `${at}.entities[${j}]`, 1000)),
      // 一致の点・接線の接し方(Phase 35)。形は constraintsProblem で確かめる
      ...(raw.points !== undefined ? { points: asArray(raw.points, `${at}.points`, 2).map((point, j) => asString(point, `${at}.points[${j}]`, 100) as CadConstraintPoint) } : {}),
      ...(raw.side !== undefined ? { side: asNumber(raw.side, `${at}.side`) as 1 | -1 } : {}),
      // 駆動寸法の値(Phase 36)
      ...(raw.value !== undefined ? { value: asNumber(raw.value, `${at}.value`) } : {}),
    };
  });
  if (constraints.length === 0) return constraints;
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  const lookup = (id: string) => byId.get(id);
  const problem = constraintsProblem(constraints, lookup);
  if (problem !== null) fail(path, problem);
  // 図形の形が拘束と食い違うファイル(手で直した・壊れた)は、開いたあとの編集で線が思わぬ向きに動くため、読まない
  const geometry = constraintsUnsatisfied(constraints, lookup);
  if (geometry !== null) fail(path, `拘束と図形の形が食い違っています: ${geometry}`);
  return constraints;
}

/** 改訂の表を読む(Phase 32)。決まりは、図面に適用するときと同じ(revisionsProblem) */
function readRevisions(value: unknown, path: string): CadRevision[] {
  const revisions = asArray(value ?? [], path, MAX_REVISIONS).map((item, i): CadRevision => {
    const at = `${path}[${i}]`;
    const raw = asObject(item, at);
    return {
      number: asString(raw.number, `${at}.number`, 1000),
      date: asString(raw.date, `${at}.date`, 1000),
      description: asString(raw.description, `${at}.description`, 1000),
      designer: asString(raw.designer, `${at}.designer`, 1000),
    };
  });
  const problem = revisionsProblem(revisions);
  if (problem !== null) fail(path, problem);
  return revisions;
}

function printStyleToJson(style: PrintStyle): Record<string, unknown> {
  return {
    name: style.name,
    colorMode: style.colorMode,
    weights: { outline: style.weights.outline, annotation: style.weights.annotation, center: style.weights.center },
    useObjectLineWeight: style.useObjectLineWeight,
    layers: style.layers.map((rule) => ({ layer: rule.layer, plot: rule.plot, ...(rule.lineWeight === undefined ? {} : { lineWeight: rule.lineWeight }) })),
  };
}

/**
 * 印刷スタイル(Phase 25)を読む。名前(内蔵・ほかのスタイルと重ならない)・色の扱い・線の太さ・レイヤーが図面にあるか、を確かめる。
 * dropUnknownLayers = 図面に無いレイヤーの上書きを、断らずに除く(ほかのプロジェクトから取り込むとき。除いた数を dropped に足す)
 */
export function readPrintStyles(value: unknown, path: string, layerNames: ReadonlySet<string>, dropUnknownLayers?: { dropped: number }): PrintStyle[] {
  const styles: PrintStyle[] = [];
  for (const [i, item] of asArray(value ?? [], path, MAX_PRINT_STYLES).entries()) {
    const at = `${path}[${i}]`;
    const raw = asObject(item, at);
    const checkedName = validatePrintStyleName(asString(raw.name, `${at}.name`, 1000), styles);
    if (!checkedName.ok) fail(`${at}.name`, checkedName.error);
    const weights = asObject(raw.weights, `${at}.weights`);
    const layers: PrintLayerRule[] = [];
    for (const [k, entry] of asArray(raw.layers ?? [], `${at}.layers`, MAX_LAYERS).entries()) {
      const rp = `${at}.layers[${k}]`;
      const rule = asObject(entry, rp);
      const layer = asString(rule.layer, `${rp}.layer`, 1000);
      if (typeof rule.plot !== "boolean") fail(`${rp}.plot`, "真偽値ではありません");
      const read = rule.lineWeight === undefined ? { layer, plot: rule.plot } : { layer, plot: rule.plot, lineWeight: asNumber(rule.lineWeight, `${rp}.lineWeight`, 0, 1000) };
      if (layerNames.has(layer)) layers.push(read);
      else if (dropUnknownLayers !== undefined) dropUnknownLayers.dropped++;
      else fail(`${rp}.layer`, `レイヤー「${layer}」がありません`);
    }
    if (typeof raw.useObjectLineWeight !== "boolean") fail(`${at}.useObjectLineWeight`, "真偽値ではありません");
    const style = {
      name: checkedName.value,
      colorMode: raw.colorMode,
      weights: { outline: asNumber(weights.outline, `${at}.weights.outline`, 0, 1000), annotation: asNumber(weights.annotation, `${at}.weights.annotation`, 0, 1000), center: asNumber(weights.center, `${at}.weights.center`, 0, 1000) },
      useObjectLineWeight: raw.useObjectLineWeight,
      layers,
    } as PrintStyle;
    const problem = printStyleProblem(style);
    if (problem !== null) fail(at, problem);
    styles.push(style);
  }
  return styles;
}

/** レイアウト(Phase 24)を読む。名前の重なり・ビューポートの ID の重なり・大きさと尺度の範囲・表示しないレイヤーが図面にあるか、を確かめる */
function readLayouts(value: unknown, path: string, layerNames: ReadonlySet<string>, printStyles: readonly PrintStyle[], blockByKey: ReadonlyMap<string, CadBlock>): CadLayout[] {
  const items = asArray(value ?? [], path, MAX_LAYOUTS);
  const names: CadLayout[] = [];
  // ファイル全体の数の上限(レイアウトごとの上限の掛け算で、読み込み・レイヤーの名前の変更が重くならないように)
  let totalViewports = 0;
  let totalHidden = 0;
  return items.map((item, i) => {
    const at = `${path}[${i}]`;
    const raw = asObject(item, at);
    const checkedName = validateLayoutName(asString(raw.name, `${at}.name`, 1000), names);
    if (!checkedName.ok) fail(`${at}.name`, checkedName.error);
    if (!isPaperSize(raw.paper)) fail(`${at}.paper`, "A4・A3・A2・A1 のどれかではありません");
    if (!isPaperOrientation(raw.orientation)) fail(`${at}.orientation`, "landscape・portrait のどちらかではありません");
    const ids = new Set<string>();
    const rawViewports = asArray(raw.viewports ?? [], `${at}.viewports`, MAX_VIEWPORTS);
    totalViewports += rawViewports.length;
    if (totalViewports > MAX_TOTAL_VIEWPORTS) fail(`${at}.viewports`, `ファイル全体のビューポートが多すぎます(${MAX_TOTAL_VIEWPORTS} 個まで)`);
    const viewports = rawViewports.map((entry, k): CadViewport => {
      const vp = `${at}.viewports[${k}]`;
      const rawViewport = asObject(entry, vp);
      const id = asString(rawViewport.id, `${vp}.id`, MAX_VIEWPORT_ID_LENGTH);
      if (id === "" || ids.has(id)) fail(`${vp}.id`, id === "" ? "空です" : `ビューポートの ID「${id}」が重なります`);
      ids.add(id);
      if (typeof rawViewport.locked !== "boolean") fail(`${vp}.locked`, "真偽値ではありません");
      const rawHidden = asArray(rawViewport.hiddenLayers ?? [], `${vp}.hiddenLayers`, MAX_LAYERS);
      totalHidden += rawHidden.length;
      if (totalHidden > MAX_TOTAL_HIDDEN_LAYERS) fail(`${vp}.hiddenLayers`, `ファイル全体の「表示しないレイヤー」が多すぎます(${MAX_TOTAL_HIDDEN_LAYERS} 個まで)`);
      const hiddenLayers = rawHidden.map((name, n) => {
        const layer = asString(name, `${vp}.hiddenLayers[${n}]`, 1000);
        if (!layerNames.has(layer)) fail(`${vp}.hiddenLayers[${n}]`, `レイヤー「${layer}」がありません`);
        return layer;
      });
      return {
        id,
        center: asPoint(rawViewport.center, `${vp}.center`),
        width: asNumber(rawViewport.width, `${vp}.width`, 1, MAX_VIEWPORT_SIZE),
        height: asNumber(rawViewport.height, `${vp}.height`, 1, MAX_VIEWPORT_SIZE),
        viewCenter: asPoint(rawViewport.viewCenter, `${vp}.viewCenter`),
        scale: asNumber(rawViewport.scale, `${vp}.scale`, MIN_VIEWPORT_SCALE, MAX_VIEWPORT_SCALE),
        locked: rawViewport.locked,
        hiddenLayers: [...new Set(hiddenLayers)],
      };
    });
    let printStyle: string | undefined;
    if (raw.printStyle !== undefined) {
      const name = asString(raw.printStyle, `${at}.printStyle`, 1000);
      const style = findPrintStyle(printStyles, name);
      if (style === undefined) fail(`${at}.printStyle`, `印刷スタイル「${name}」がありません`);
      printStyle = style.name;
    }
    let frame: CadLayout["frame"];
    if (raw.frame !== undefined) {
      const rawFrame = asObject(raw.frame, `${at}.frame`);
      if (typeof rawFrame.binding !== "boolean") fail(`${at}.frame.binding`, "真偽値ではありません");
      frame = { binding: rawFrame.binding };
    }
    const titleBlock = raw.titleBlock === undefined ? undefined : readTitleBlock(raw.titleBlock, `${at}.titleBlock`, blockByKey);
    const sheetInfo = raw.sheetInfo === undefined ? undefined : readSheetInfo(raw.sheetInfo, `${at}.sheetInfo`);
    const revisionTable = raw.revisionTable === undefined ? undefined : readRevisionTable(raw.revisionTable, `${at}.revisionTable`);
    const layout: CadLayout = {
      name: checkedName.value,
      paper: raw.paper,
      orientation: raw.orientation,
      viewports,
      ...(printStyle === undefined ? {} : { printStyle }),
      ...(frame === undefined ? {} : { frame }),
      ...(titleBlock === undefined ? {} : { titleBlock }),
      ...(revisionTable === undefined ? {} : { revisionTable }),
      ...(sheetInfo === undefined ? {} : { sheetInfo }),
    };
    names.push(layout);
    return layout;
  });
}

function readGroups(value: unknown, path: string, ids: ReadonlySet<string>): CadGroup[] {
  const items = asArray(value ?? [], path, MAX_GROUPS);
  const names = new Set<string>();
  const members = new Set<string>();
  return items.map((item, i) => {
    const at = `${path}[${i}]`;
    const raw = asObject(item, at);
    const name = asString(raw.name, `${at}.name`, 255);
    if (name === "") fail(`${at}.name`, "空です");
    if (names.has(name.toUpperCase())) fail(`${at}.name`, `グループ「${name}」が重なります`);
    names.add(name.toUpperCase());
    const groupIds = asArray(raw.ids, `${at}.ids`, MAX_PROJECT_ENTITIES).map((id, k) => asString(id, `${at}.ids[${k}]`));
    for (const id of groupIds) {
      if (!ids.has(id)) fail(`${at}.ids`, `図形 ${id} が、図面にありません`);
      if (members.has(id)) fail(`${at}.ids`, `図形 ${id} が、2つのグループに入っています`);
      members.add(id);
    }
    return { name, ids: groupIds };
  });
}

/** 設備一覧の設定(Phase 31)を、書く形にする */
function equipmentListToJson(settings: EquipmentListSettings): Record<string, unknown> {
  return {
    columns: settings.columns.map((column) => ({ key: column.key, visible: column.visible, ...(column.label === undefined ? {} : { label: column.label }) })),
    grouped: settings.grouped,
    includeWithoutAttributes: settings.includeWithoutAttributes,
    sort: settings.sort === null ? null : { key: settings.sort.key, descending: settings.sort.descending },
  };
}

/** 設備一覧の設定を読む(Phase 31)。決まりは、図面に適用するときと同じ(equipmentListProblem) */
function readEquipmentList(value: unknown, path: string): EquipmentListSettings {
  const raw = asObject(value, path);
  const columns = asArray(raw.columns, `${path}.columns`, MAX_EQUIPMENT_COLUMNS_IN_FILE).map((item, i): EquipmentColumnSetting => {
    const at = `${path}.columns[${i}]`;
    const column = asObject(item, at);
    const key = asString(column.key, `${at}.key`, 1000);
    if (typeof column.visible !== "boolean") fail(`${at}.visible`, "true か false ではありません");
    const label = column.label === undefined ? undefined : asString(column.label, `${at}.label`, 1000);
    return { key, visible: column.visible, ...(label === undefined ? {} : { label }) };
  });
  if (typeof raw.grouped !== "boolean") fail(`${path}.grouped`, "true か false ではありません");
  if (typeof raw.includeWithoutAttributes !== "boolean") fail(`${path}.includeWithoutAttributes`, "true か false ではありません");
  let sort: EquipmentListSettings["sort"] = null;
  if (raw.sort !== null) {
    const rawSort = asObject(raw.sort, `${path}.sort`);
    if (typeof rawSort.descending !== "boolean") fail(`${path}.sort.descending`, "true か false ではありません");
    sort = { key: asString(rawSort.key, `${path}.sort.key`, 1000), descending: rawSort.descending };
  }
  const settings: EquipmentListSettings = { columns, grouped: raw.grouped, includeWithoutAttributes: raw.includeWithoutAttributes, sort };
  const problem = equipmentListProblem(settings);
  if (problem !== null) fail(path, problem);
  return settings;
}

/** ファイルから読む列の数の上限(確かめは equipmentListProblem。ここでは、大きすぎる配列を読む前に断る) */
const MAX_EQUIPMENT_COLUMNS_IN_FILE = 10_000;

/** 機械の表を読む(Phase 28)。図の ID は、図面にあるブロックの参照(外部参照ではない)を指すこと。決まりは、図面に適用するときと同じ(machinesProblem) */
function readMachines(value: unknown, path: string, entities: readonly CadEntity[]): CadMachine[] {
  const items = asArray(value ?? [], path, MAX_MACHINES);
  const byId = new Map<string, CadEntity>();
  for (const entity of entities) byId.set(entity.id, entity);
  const machines = items.map((item, i): CadMachine => {
    const at = `${path}[${i}]`;
    const raw = asObject(item, at);
    const name = asString(raw.name, `${at}.name`, MAX_MACHINE_NAME_LENGTH + 1);
    const gap = asNumber(raw.gap, `${at}.gap`, 0, MAX_MACHINE_GAP);
    const rawViews = asObject(raw.views, `${at}.views`);
    const views: Partial<Record<CadMachineViewKind, string>> = {};
    for (const [kind, id] of Object.entries(rawViews)) {
      if (!MACHINE_VIEW_KINDS.includes(kind as CadMachineViewKind)) fail(`${at}.views`, `知らない図の種類です: ${kind}`);
      const viewId = asString(id, `${at}.views.${kind}`);
      const entity = byId.get(viewId);
      if (entity === undefined) fail(`${at}.views.${kind}`, `図形 ${viewId} が、図面にありません`);
      if (entity.type !== "INSERT" || entity.xref !== undefined) fail(`${at}.views.${kind}`, `図形 ${viewId} が、ブロックの参照ではありません`);
      views[kind as CadMachineViewKind] = viewId;
    }
    return { name, gap, views };
  });
  const problem = machinesProblem(machines);
  if (problem !== null) fail(path, problem);
  return machines;
}

/** 外部参照の情報を読む(名前は、ほかの外部参照・ブロックと重ならない。項目名は重ならない) */
function readReferenceInfos(value: unknown, path: string, blocks: readonly CadBlock[]): ProjectReferenceInfo[] {
  const items = asArray(value ?? [], path, MAX_REFERENCES);
  const taken: Array<{ name: string }> = [...blocks];
  const entries = new Set<string>();
  return items.map((item, i) => {
    const at = `${path}[${i}]`;
    const raw = asObject(item, at);
    const name = validateReferenceName(asString(raw.name, `${at}.name`, 255), taken);
    if (!name.ok) fail(`${at}.name`, name.error);
    taken.push({ name: name.value });
    if (typeof raw.fromDwg !== "boolean") fail(`${at}.fromDwg`, "true か false ではありません");
    const byteLength = asNumber(raw.byteLength, `${at}.byteLength`, 0, 1e12);
    if (!Number.isInteger(byteLength)) fail(`${at}.byteLength`, "整数ではありません");
    const entry = asString(raw.entry, `${at}.entry`, 100);
    if (!REFERENCE_ENTRY_PATTERN.test(entry)) fail(`${at}.entry`, "項目名が正しくありません");
    if (entries.has(entry)) fail(`${at}.entry`, `項目「${entry}」が重なります`);
    entries.add(entry);
    return { name: name.value, fileName: asString(raw.fileName, `${at}.fileName`, 1000), fromDwg: raw.fromDwg, byteLength, fingerprint: asString(raw.fingerprint, `${at}.fingerprint`, 200), entry };
  });
}

function readSource(value: unknown, path: string): ProjectSourceInfo | null {
  if (value === null || value === undefined) return null;
  const raw = asObject(value, path);
  const byteLength = asNumber(raw.byteLength, `${path}.byteLength`, 0, 1e12);
  if (!Number.isInteger(byteLength)) fail(`${path}.byteLength`, "整数ではありません");
  if (typeof raw.fromDwg !== "boolean") fail(`${path}.fromDwg`, "true か false ではありません");
  return { fileName: asString(raw.fileName, `${path}.fileName`, 1000), byteLength, fingerprint: asString(raw.fingerprint, `${path}.fingerprint`, 200), fromDwg: raw.fromDwg };
}

/**
 * project.json(いまの版に移行済みのオブジェクト)を確かめて、プロジェクトの中身にする。正しくなければ JsonFormatError。
 * 版・印の確かめと、古い版からの移行は、projectMigration.ts(この関数の前に行う)。
 * loadReference = 外部参照の情報から、定義を得る(外部参照があるのに無ければ、断る)
 */
export function parseProject(value: unknown, loadReference?: ReferenceLoader): ProjectContent {
  const raw = asObject(value, "project");
  if (raw.format !== PROJECT_FORMAT) fail("project.format", "プロジェクトファイルではありません");
  if (raw.projectVersion !== PROJECT_VERSION) fail("project.projectVersion", `版が ${PROJECT_VERSION} ではありません`);
  const savedAt = raw.savedAt === undefined ? "" : asString(raw.savedAt, "project.savedAt", 100);
  const model = asObject(raw.model, "project.model");
  if (model.units !== "mm") fail("project.model.units", "単位が mm ではありません");
  const layers = asArray(model.layers, "project.model.layers", MAX_LAYERS).map((item, i) => readLayer(item, `project.model.layers[${i}]`));
  if (layers.length === 0) fail("project.model.layers", "レイヤーがありません");
  const layerNames = new Set<string>();
  for (const layer of layers) {
    if (layerNames.has(layer.name)) fail("project.model.layers", `レイヤー名「${layer.name}」が重なります`);
    layerNames.add(layer.name);
  }
  const lineTypes = asArray(model.lineTypes ?? [], "project.model.lineTypes", MAX_LINE_TYPES).map((item, i) => readLineType(item, `project.model.lineTypes[${i}]`));
  const ltScale = asNumber(model.ltScale, "project.model.ltScale", Number.MIN_VALUE, 1e9);
  const pointStyle = readPointStyle(model.pointStyle, "project.model.pointStyle");
  const nextNewId = asNumber(model.nextNewId, "project.model.nextNewId", 0, Number.MAX_SAFE_INTEGER);
  if (!Number.isInteger(nextNewId)) fail("project.model.nextNewId", "整数ではありません");
  const importStats = readImportStats(model.importStats, "project.model.importStats");
  const blocks = readBlocks(model.blocks, "project.model.blocks", layerNames);
  const blockByKey = new Map(blocks.map((block) => [block.name.toUpperCase(), block]));
  // 外部参照(Phase 23): 情報を読み、中身は loadReference から得る
  const references = readReferenceInfos(raw.references, "project.references", blocks).map((info, i): CadReference => {
    if (loadReference === undefined) fail(`project.references[${i}]`, `外部参照「${info.name}」の中身がありません`);
    const reference = loadReference(info);
    if (reference.name !== info.name || reference.block.name !== info.name) fail(`project.references[${i}]`, `外部参照「${info.name}」の中身の名前が違います`);
    return reference;
  });
  const referenceByKey = new Map(references.map((reference) => [reference.name.toUpperCase(), reference.block]));
  const ids = new Set<string>();
  const entities = asArray(model.entities, "project.model.entities", MAX_PROJECT_ENTITIES).map((item, i) => {
    const at = `project.model.entities[${i}]`;
    const entity = entityFromProjectJson(item, at, (name, external) => (external ? referenceByKey : blockByKey).get(name.toUpperCase()));
    if (ids.has(entity.id)) fail(`${at}.id`, `図形の ID「${entity.id}」が重なります`);
    ids.add(entity.id);
    if (!layerNames.has(entity.layer)) fail(`${at}.layer`, `レイヤー「${entity.layer}」がありません`);
    return entity;
  });
  // 寸法の関連付けの先が図面に無ければ、切れた関連付けにする(図形を消したときと同じ。あとで同じ ID の図形ができても、追従しない)
  for (let i = 0; i < entities.length; i++) {
    const entity = entities[i];
    if (entity.type !== "DIMENSION" || entity.refs === undefined || entity.refs.every((ref) => ref.broken === true || ids.has(ref.id))) continue;
    entities[i] = { ...entity, refs: entity.refs.map((ref) => (ref.broken === true || ids.has(ref.id) ? ref : { ...ref, broken: true as const })) };
  }
  const groups = readGroups(model.groups, "project.model.groups", ids);
  const printStyles = readPrintStyles(raw.printStyles, "project.printStyles", layerNames);
  const layouts = readLayouts(raw.layouts, "project.layouts", layerNames, printStyles, blockByKey);
  const projectInfo = readProjectInfo(raw.projectInformation, "project.projectInformation");
  const machines = readMachines(raw.machines, "project.machines", entities);
  const equipmentList = readEquipmentList(raw.equipmentList, "project.equipmentList");
  const revisions = readRevisions(raw.revisions, "project.revisions");
  const constraints = readConstraints(raw.constraints, "project.constraints", entities);
  // 非表示にした機械の図(machineHidden)は、機械の表にある図だけ(見えないまま残る参照を、作らない)
  const machineViewIds = new Set(machines.flatMap((machine) => Object.values(machine.views)));
  entities.forEach((entity, i) => {
    if (entity.type === "INSERT" && entity.machineHidden === true && !machineViewIds.has(entity.id)) fail(`project.model.entities[${i}].machineHidden`, `図形 ${entity.id} は、機械の図ではないので、非表示にできません`);
  });
  const styles = asObject(raw.styles ?? {}, "project.styles");
  let document: CadDocument;
  try {
    document = createDocument({ layers, entities, lineTypes, ltScale, groups, blocks, references, layouts, printStyles, projectInfo, machines, equipmentList, revisions, constraints, pointStyle, importStats });
  } catch (error) {
    fail("project.model", error instanceof Error ? error.message : String(error));
  }
  return {
    document: { ...document, nextNewId },
    styles: { text: normalizeTextStyleTable(styles.text), dimension: normalizeDimensionStyleTable(styles.dimension) },
    source: readSource(raw.source, "project.source"),
    savedAt,
  };
}
