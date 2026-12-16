// 図形を JSON(ファイル・ブラウザの保存)に書く形と、読み込んだ JSON の検査(Phase 20b。ブロックライブラリで使う。Phase 21 のプロジェクトファイルでも使う)。
// 画面にも保存先にも依存しない純粋な処理。読み込みは、外から来たデータとして、項目ごとに型・範囲を確かめ、知らない項目は捨てる。
import type {
  CadBlockParameter,
  CadBlockParametric,
  CadParametricPartRule,
  CadAttributeDefinition,
  CadBlock,
  CadDimensionValues,
  CadEntity,
  CadHorizontalAlign,
  CadVerticalAlign,
  CadXrefState,
  DimensionAnchor,
  DimensionRef,
  LineDash,
  Point2D,
  SourceRecord,
} from "../../types/cad";
import { MAX_ATTRIBUTES, validateAttributeTag, validateAttributeText } from "../block/blockAttributes";
import { insertParametersProblem, MAX_PARAMETER_VALUE, MAX_PARAMETERS, parametricProblem } from "../block/parametric";

/** 読み込みを断る理由(どこが、なぜ正しくないか) */
export class JsonFormatError extends Error {}

/** 座標の絶対値の上限(桁あふれする計算を、読み込みの時点で断る) */
export const MAX_JSON_COORDINATE = 1e12;
/** 文字の長さの上限(文字・MTEXT の内容) */
export const MAX_JSON_TEXT_LENGTH = 100_000;
/** 名前・ID などの、短い文字の長さの上限 */
const MAX_SHORT_TEXT = 1000;
/** 折れ線・スプラインの点の数の上限 */
const MAX_JSON_POINTS = 1_000_000;
/** 破線のパターンの要素の数の上限 */
const MAX_DASH_ELEMENTS = 64;

const COLOR = /^#[0-9a-fA-F]{6}$/;
const HORIZONTAL: readonly CadHorizontalAlign[] = ["left", "center", "right"];
const VERTICAL: readonly CadVerticalAlign[] = ["top", "middle", "bottom", "baseline"];
const DIMENSION_KINDS = ["linear", "aligned", "radius", "diameter", "angular"] as const;
const DIMENSION_UNITS = ["mm", "cm", "m"] as const;

// ---- 書く ----

/**
 * 図形を、JSON に書ける形にする。ブロックの参照は、定義の名前(`block` = 名前の文字列)で書く。
 * 元データとの対応(sourceRecord)と、寸法の関連付け(refs)は書かない(図面の外では意味を持たないため)。
 */
export function entityToJson(entity: CadEntity): Record<string, unknown> {
  const { sourceRecord: _source, ...rest } = entity as CadEntity & { refs?: unknown };
  void _source;
  const result: Record<string, unknown> = { ...rest };
  if (entity.type === "DIMENSION") delete result.refs;
  if (entity.type === "INSERT") result.block = entity.block.name;
  return result;
}

/**
 * 図形を、プロジェクトファイル(Phase 21)に書く形にする。entityToJson と同じだが、元データとの対応(sourceRecord)と、
 * 寸法の関連付け(refs)も書く(同じ図面の中で意味を持つため)。
 */
export function entityToProjectJson(entity: CadEntity): Record<string, unknown> {
  const result: Record<string, unknown> = { ...entity };
  if (entity.type === "INSERT") result.block = entity.block.name;
  return result;
}

// ---- 読む ----

type Raw = Record<string, unknown>;

function fail(path: string, why: string): never {
  throw new JsonFormatError(`${path}: ${why}`);
}

export function asObject(value: unknown, path: string): Raw {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(path, "オブジェクトではありません");
  return value as Raw;
}

export function asArray(value: unknown, path: string, max: number): unknown[] {
  if (!Array.isArray(value)) fail(path, "配列ではありません");
  if (value.length > max) fail(path, `要素が多すぎます(${max.toLocaleString()} 個まで)`);
  return value;
}

export function asString(value: unknown, path: string, max = MAX_SHORT_TEXT): string {
  if (typeof value !== "string") fail(path, "文字列ではありません");
  if (value.length > max) fail(path, `長すぎます(${max.toLocaleString()} 文字まで)`);
  return value;
}

export function asNumber(value: unknown, path: string, min = -Infinity, max = Infinity): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(path, "有限の数ではありません");
  if (value < min || value > max) fail(path, `範囲外です(${min} 〜 ${max})`);
  return value;
}

function asInteger(value: unknown, path: string, min: number, max: number): number {
  const number = asNumber(value, path, min, max);
  if (!Number.isInteger(number)) fail(path, "整数ではありません");
  return number;
}

function asBoolean(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") fail(path, "真偽値ではありません");
  return value;
}

function oneOf<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) fail(path, `${allowed.join("・")} のどれかではありません`);
  return value as T;
}

export function asPoint(value: unknown, path: string): Point2D {
  const raw = asObject(value, path);
  return { x: asNumber(raw.x, `${path}.x`, -MAX_JSON_COORDINATE, MAX_JSON_COORDINATE), y: asNumber(raw.y, `${path}.y`, -MAX_JSON_COORDINATE, MAX_JSON_COORDINATE) };
}

function asPoints(value: unknown, path: string, minCount: number): Point2D[] {
  const items = asArray(value, path, MAX_JSON_POINTS);
  if (items.length < minCount) fail(path, `点が ${minCount} 個以上必要です`);
  return items.map((item, i) => asPoint(item, `${path}[${i}]`));
}

export function asColor(value: unknown, path: string): string {
  const color = asString(value, path, 7);
  if (!COLOR.test(color)) fail(path, "#rrggbb の形の色ではありません");
  return color.toLowerCase();
}

function asLineDash(value: unknown, path: string): LineDash {
  const raw = asObject(value, path);
  const pattern = asArray(raw.pattern, `${path}.pattern`, MAX_DASH_ELEMENTS).map((item, i) => asNumber(item, `${path}.pattern[${i}]`, 0, MAX_JSON_COORDINATE));
  if (pattern.length < 2 || pattern.length % 2 !== 0) fail(`${path}.pattern`, "要素の数が、2 以上の偶数ではありません");
  if (!(pattern.reduce((sum, item) => sum + item, 0) > 0)) fail(`${path}.pattern`, "長さの合計が 0 です");
  return { key: asString(raw.key, `${path}.key`), name: asString(raw.name, `${path}.name`), pattern };
}

function asDimensionValues(value: unknown, path: string): CadDimensionValues {
  const raw = asObject(value, path);
  return {
    textHeight: asNumber(raw.textHeight, `${path}.textHeight`, Number.MIN_VALUE, MAX_JSON_COORDINATE),
    arrowSize: asNumber(raw.arrowSize, `${path}.arrowSize`, Number.MIN_VALUE, MAX_JSON_COORDINATE),
    decimals: asInteger(raw.decimals, `${path}.decimals`, 0, 8),
    angleDecimals: asInteger(raw.angleDecimals, `${path}.angleDecimals`, 0, 8),
    unit: oneOf(raw.unit, `${path}.unit`, DIMENSION_UNITS),
    showUnit: asBoolean(raw.showUnit, `${path}.showUnit`),
    extensionOffset: asNumber(raw.extensionOffset, `${path}.extensionOffset`, 0, MAX_JSON_COORDINATE),
  };
}

/** 任意の項目を、あれば読む */
/** 属性定義の設定(Phase 20d)。問い・既定値は1行の文字、invisible は真偽 */
function asAttributeDefinition(value: unknown, path: string): CadAttributeDefinition {
  const raw = asObject(value, path);
  const prompt = validateAttributeText(asString(raw.prompt, `${path}.prompt`), "問い");
  if (!prompt.ok) fail(`${path}.prompt`, prompt.error);
  const defaultValue = validateAttributeText(asString(raw.defaultValue, `${path}.defaultValue`), "既定値");
  if (!defaultValue.ok) fail(`${path}.defaultValue`, defaultValue.error);
  const invisible = optional(raw, "invisible", (v) => asBoolean(v, `${path}.invisible`));
  return { prompt: prompt.value, defaultValue: defaultValue.value, ...(invisible === true ? { invisible } : {}) };
}

/** 参照の属性の値(Phase 20d)。キーはタグ(大文字にそろえる。重なれば断る)、値は1行の文字。無ければ、空のオブジェクト */
function optionalAttributes(raw: Raw, path: string): { attributes?: Record<string, string> } {
  if (raw.attributes === undefined) return {};
  const at = `${path}.attributes`;
  const source = asObject(raw.attributes, at);
  const keys = Object.keys(source);
  if (keys.length > MAX_ATTRIBUTES) fail(at, `属性が多すぎます(${MAX_ATTRIBUTES} 個まで)`);
  const attributes: Record<string, string> = {};
  for (const key of keys) {
    const tag = validateAttributeTag(key);
    if (!tag.ok) fail(at, `「${key}」: ${tag.error}`);
    if (Object.prototype.hasOwnProperty.call(attributes, tag.value)) fail(at, `タグ「${tag.value}」が重なります`);
    const value = validateAttributeText(asString(source[key], `${at}.${tag.value}`));
    if (!value.ok) fail(`${at}.${tag.value}`, value.error);
    attributes[tag.value] = value.value;
  }
  return { attributes };
}

/** パラメトリックなブロックの参照の値(Phase 27)。キーはパラメータの名前、値は有限の数。定義に合うかは、呼ぶ側で確かめる */
function optionalParameters(raw: Raw, path: string): { parameters?: Record<string, number> } {
  if (raw.parameters === undefined) return {};
  const at = `${path}.parameters`;
  const source = asObject(raw.parameters, at);
  const keys = Object.keys(source);
  if (keys.length > MAX_PARAMETERS) fail(at, `パラメータが多すぎます(${MAX_PARAMETERS} 個まで)`);
  const parameters: Record<string, number> = {};
  for (const key of keys) parameters[asString(key, at, 16)] = asNumber(source[key], `${at}.${key}`, -MAX_PARAMETER_VALUE, MAX_PARAMETER_VALUE);
  return keys.length === 0 ? {} : { parameters };
}

/** パラメトリックなブロックの定義(Phase 27)を、JSON に書く形にする */
export function parametricToJson(parametric: CadBlockParametric): Record<string, unknown> {
  return {
    parameters: parametric.parameters.map((p) => ({ name: p.name, kind: p.kind, axis: p.axis, mode: p.mode, base: p.base, origin: p.origin, split: p.split, min: p.min, max: p.max })),
    ...(parametric.rules === undefined ? {} : { rules: Object.fromEntries(Object.entries(parametric.rules).map(([id, rule]) => [id, { ...rule }])) }),
  };
}

/** パラメトリックなブロックの定義(Phase 27)を読む(entities = 定義の中身。きまりが指す図形があるか確かめる)。知らない項目は捨てる */
export function readParametric(value: unknown, path: string, entities: readonly CadEntity[]): CadBlockParametric {
  const problem = parametricProblem(value, new Set(entities.map((entity) => entity.id)));
  if (problem !== null) fail(path, problem);
  const raw = value as CadBlockParametric;
  const parameters = raw.parameters.map((p): CadBlockParameter => ({ name: p.name, kind: p.kind, axis: p.axis, mode: p.mode, base: p.base, origin: p.origin, split: p.split, min: p.min, max: p.max }));
  if (raw.rules === undefined) return { parameters };
  const rules: Record<string, CadParametricPartRule> = {};
  for (const [id, rule] of Object.entries(raw.rules)) rules[id] = { ...(rule.x === undefined ? {} : { x: rule.x }), ...(rule.y === undefined ? {} : { y: rule.y }) };
  return { parameters, rules };
}

function optional<T>(raw: Raw, key: string, read: (value: unknown) => T): T | undefined {
  return raw[key] === undefined ? undefined : read(raw[key]);
}

/**
 * JSON の図形を確かめて、図形にする。知らない項目は捨てる。ブロックの参照の `block`(名前)は、resolveBlock で定義にする
 * (見つからなければ断る)。正しくなければ JsonFormatError。
 */
/**
 * resolveBlock(name, external): 参照(INSERT)の定義を、名前で引く。external = 外部参照(Phase 23)として置いた参照か(外部参照の表から引く)。
 * 引けなければ undefined(読み込みを断る)
 */
export function entityFromJson(value: unknown, path: string, resolveBlock: (name: string, external: boolean) => CadBlock | undefined): CadEntity {
  const raw = asObject(value, path);
  const id = asString(raw.id, `${path}.id`);
  if (id === "") fail(`${path}.id`, "空です");
  const common = {
    id,
    layer: asString(raw.layer, `${path}.layer`),
    color: asColor(raw.color, `${path}.color`),
  };
  const extras: { byLayer?: number; lineTypeScale?: number } = {};
  const byLayer = optional(raw, "byLayer", (v) => asInteger(v, `${path}.byLayer`, 0, 7));
  if (byLayer !== undefined && byLayer !== 0) extras.byLayer = byLayer;
  const lineTypeScale = optional(raw, "lineTypeScale", (v) => asNumber(v, `${path}.lineTypeScale`, Number.MIN_VALUE, 1e9));
  if (lineTypeScale !== undefined) extras.lineTypeScale = lineTypeScale;
  const lineDash = optional(raw, "lineDash", (v) => asLineDash(v, `${path}.lineDash`));
  const lineWeight = optional(raw, "lineWeight", (v) => asNumber(v, `${path}.lineWeight`, 0, 1000));
  const stroke = { ...(lineDash === undefined ? {} : { lineDash }), ...(lineWeight === undefined ? {} : { lineWeight }) };
  const type = asString(raw.type, `${path}.type`, 20);
  switch (type) {
    case "LINE":
      return { ...common, ...stroke, ...extras, type, start: asPoint(raw.start, `${path}.start`), end: asPoint(raw.end, `${path}.end`) };
    case "LWPOLYLINE":
    case "POLYLINE":
      return { ...common, ...stroke, ...extras, type, vertices: asPoints(raw.vertices, `${path}.vertices`, 1), closed: asBoolean(raw.closed, `${path}.closed`) };
    case "CIRCLE":
      return { ...common, ...stroke, ...extras, type, center: asPoint(raw.center, `${path}.center`), radius: asNumber(raw.radius, `${path}.radius`, 0, MAX_JSON_COORDINATE) };
    case "ARC":
      return {
        ...common,
        ...stroke,
        ...extras,
        type,
        center: asPoint(raw.center, `${path}.center`),
        radius: asNumber(raw.radius, `${path}.radius`, 0, MAX_JSON_COORDINATE),
        startAngle: asNumber(raw.startAngle, `${path}.startAngle`, -1e6, 1e6),
        endAngle: asNumber(raw.endAngle, `${path}.endAngle`, -1e6, 1e6),
      };
    case "ELLIPSE":
      return {
        ...common,
        ...stroke,
        ...extras,
        type,
        center: asPoint(raw.center, `${path}.center`),
        majorRadius: asNumber(raw.majorRadius, `${path}.majorRadius`, 0, MAX_JSON_COORDINATE),
        minorRadius: asNumber(raw.minorRadius, `${path}.minorRadius`, 0, MAX_JSON_COORDINATE),
        rotation: asNumber(raw.rotation, `${path}.rotation`, -1e6, 1e6),
        startParam: asNumber(raw.startParam, `${path}.startParam`, -1e6, 1e6),
        endParam: asNumber(raw.endParam, `${path}.endParam`, -1e6, 1e6),
      };
    case "SPLINE":
      return { ...common, ...stroke, ...extras, type, points: asPoints(raw.points, `${path}.points`, 1), closed: asBoolean(raw.closed, `${path}.closed`) };
    case "POINT":
      return { ...common, ...extras, type, position: asPoint(raw.position, `${path}.position`) };
    case "TEXT": {
      const text = {
        ...common,
        ...extras,
        type,
        position: asPoint(raw.position, `${path}.position`),
        text: asString(raw.text, `${path}.text`, MAX_JSON_TEXT_LENGTH),
        height: asNumber(raw.height, `${path}.height`, Number.MIN_VALUE, MAX_JSON_COORDINATE),
        rotation: asNumber(raw.rotation, `${path}.rotation`, -1e6, 1e6),
        horizontalAlign: oneOf(raw.horizontalAlign, `${path}.horizontalAlign`, HORIZONTAL),
        verticalAlign: oneOf(raw.verticalAlign, `${path}.verticalAlign`, VERTICAL),
      } as CadEntity & { type: "TEXT" };
      const widthFactor = optional(raw, "widthFactor", (v) => asNumber(v, `${path}.widthFactor`, Number.MIN_VALUE, 1e3));
      const fontFamily = optional(raw, "fontFamily", (v) => asString(v, `${path}.fontFamily`, 100));
      const italic = optional(raw, "italic", (v) => asBoolean(v, `${path}.italic`));
      const boxWidth = optional(raw, "boxWidth", (v) => asNumber(v, `${path}.boxWidth`, Number.MIN_VALUE, MAX_JSON_COORDINATE));
      const isMText = optional(raw, "isMText", (v) => asBoolean(v, `${path}.isMText`));
      const styleName = optional(raw, "styleName", (v) => asString(v, `${path}.styleName`));
      // 属性定義(Phase 20d): text がタグ(大文字にそろえる)。問い・既定値は1行
      const attribute = optional(raw, "attribute", (v) => asAttributeDefinition(v, `${path}.attribute`));
      if (attribute !== undefined) {
        const tag = validateAttributeTag(text.text);
        if (!tag.ok) fail(`${path}.text`, tag.error);
        text.text = tag.value;
        if (isMText === true) fail(`${path}.isMText`, "属性定義は、1行の文字です");
      }
      return {
        ...text,
        ...(widthFactor === undefined ? {} : { widthFactor }),
        ...(fontFamily === undefined ? {} : { fontFamily }),
        ...(italic === undefined ? {} : { italic }),
        ...(boxWidth === undefined ? {} : { boxWidth }),
        ...(isMText === undefined ? {} : { isMText }),
        ...(styleName === undefined ? {} : { styleName }),
        ...(attribute === undefined ? {} : { attribute }),
      };
    }
    case "DIMENSION": {
      const p3 = optional(raw, "p3", (v) => asPoint(v, `${path}.p3`));
      const rotation = optional(raw, "rotation", (v) => asNumber(v, `${path}.rotation`, -1e6, 1e6));
      const styleName = optional(raw, "styleName", (v) => asString(v, `${path}.styleName`));
      return {
        ...common,
        ...(lineDash === undefined ? {} : { lineDash }),
        ...extras,
        type,
        kind: oneOf(raw.kind, `${path}.kind`, DIMENSION_KINDS),
        p1: asPoint(raw.p1, `${path}.p1`),
        p2: asPoint(raw.p2, `${path}.p2`),
        ...(p3 === undefined ? {} : { p3 }),
        position: asPoint(raw.position, `${path}.position`),
        ...(rotation === undefined ? {} : { rotation }),
        values: asDimensionValues(raw.values, `${path}.values`),
        ...(styleName === undefined ? {} : { styleName }),
      };
    }
    case "INSERT": {
      const name = asString(raw.block, `${path}.block`);
      // 外部参照(Phase 23)として置いた参照は、表示・ロックの状態を持ち、外部参照の表の中身を指す
      const xref = optional(raw, "xref", (v) => asXrefState(v, `${path}.xref`));
      const block = resolveBlock(name, xref !== undefined);
      if (block === undefined) fail(`${path}.block`, xref !== undefined ? `外部参照「${name}」がありません` : `ブロック「${name}」の定義がありません`);
      const mirrored = optional(raw, "mirrored", (v) => asBoolean(v, `${path}.mirrored`));
      // 非表示にした機械の図(Phase 28)。true だけを持つ(機械の図であることは、読み込みの最後に確かめる)
      const machineHidden = optional(raw, "machineHidden", (v) => asBoolean(v, `${path}.machineHidden`));
      return {
        ...common,
        ...stroke,
        ...extras,
        type,
        block,
        ...(machineHidden === true ? { machineHidden: true as const } : {}),
        position: asPoint(raw.position, `${path}.position`),
        rotation: asNumber(raw.rotation, `${path}.rotation`, -1e6, 1e6),
        scale: asNumber(raw.scale, `${path}.scale`, 1e-6, 1e6),
        ...(mirrored === true ? { mirrored } : {}),
        ...optionalAttributes(raw, path),
        ...(xref === undefined ? {} : { xref }),
        ...optionalParameters(raw, path),
      };
    }
    default:
      return fail(`${path}.type`, `知らない図形の種類です: ${type}`);
  }
}

/** 置いた外部参照の状態(Phase 23) */
function asXrefState(value: unknown, path: string): CadXrefState {
  const raw = asObject(value, path);
  return { hidden: asBoolean(raw.hidden, `${path}.hidden`), locked: asBoolean(raw.locked, `${path}.locked`) };
}

const REF_SLOTS = ["p1", "p2", "p3", "figure", "line1", "line2"] as const;
const ANCHOR_KINDS = ["start", "end", "mid", "center", "vertex", "whole"] as const;
/** 寸法の関連付けの数の上限(1つの寸法が持てる参照は、最大で3つ) */
const MAX_REFS = 16;
/** 元データとの対応の変換の、要素の絶対値の上限(倍率・移動量) */
const MAX_MATRIX_VALUE = 1e15;

function asSourceRecord(value: unknown, path: string): SourceRecord {
  const raw = asObject(value, path);
  const id = asString(raw.id, `${path}.id`);
  if (id === "") fail(`${path}.id`, "空です");
  const items = asArray(raw.matrix, `${path}.matrix`, 6);
  if (items.length !== 6) fail(`${path}.matrix`, "要素が 6 個ではありません");
  const m = items.map((item, i) => asNumber(item, `${path}.matrix[${i}]`, -MAX_MATRIX_VALUE, MAX_MATRIX_VALUE));
  const reshaped = optional(raw, "reshaped", (v) => asBoolean(v, `${path}.reshaped`));
  return { id, matrix: [m[0], m[1], m[2], m[3], m[4], m[5]], ...(reshaped === true ? { reshaped } : {}) };
}

function asDimensionRef(value: unknown, path: string): DimensionRef {
  const raw = asObject(value, path);
  const id = asString(raw.id, `${path}.id`);
  if (id === "") fail(`${path}.id`, "空です");
  const anchorRaw = asObject(raw.anchor, `${path}.anchor`);
  const kind = oneOf(anchorRaw.kind, `${path}.anchor.kind`, ANCHOR_KINDS);
  const anchor: DimensionAnchor = kind === "vertex" ? { kind, index: asInteger(anchorRaw.index, `${path}.anchor.index`, 0, MAX_JSON_POINTS) } : { kind };
  const broken = optional(raw, "broken", (v) => asBoolean(v, `${path}.broken`));
  return { slot: oneOf(raw.slot, `${path}.slot`, REF_SLOTS), id, anchor, ...(broken === true ? { broken: true as const } : {}) };
}

/**
 * プロジェクトファイル(Phase 21)の図形を確かめて、図形にする。entityFromJson と同じだが、元データとの対応(sourceRecord)と、
 * 寸法の関連付け(refs)も読む(どちらも、形を確かめる。指す図形があるかは、図面全体を読んでから確かめる)。
 */
export function entityFromProjectJson(value: unknown, path: string, resolveBlock: (name: string, external: boolean) => CadBlock | undefined): CadEntity {
  const entity = entityFromJson(value, path, resolveBlock);
  const raw = value as Raw;
  const sourceRecord = optional(raw, "sourceRecord", (v) => asSourceRecord(v, `${path}.sourceRecord`));
  let result: CadEntity = sourceRecord === undefined ? entity : { ...entity, sourceRecord };
  // パラメトリックなブロックの参照(Phase 27)の値は、定義のパラメータ・範囲に合うこと(プロジェクトファイルでは、黙って直さない)
  if (result.type === "INSERT") {
    const problem = insertParametersProblem(result);
    if (problem !== null) fail(`${path}.parameters`, problem);
  }
  if (result.type === "DIMENSION" && raw.refs !== undefined) {
    const refs = asArray(raw.refs, `${path}.refs`, MAX_REFS).map((item, i) => asDimensionRef(item, `${path}.refs[${i}]`));
    if (refs.length > 0) result = { ...result, refs };
  }
  return result;
}
