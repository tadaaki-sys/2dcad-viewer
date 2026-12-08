// ブロックの属性(Phase 20d。仕様 46): 属性定義(ATTDEF。文字に印を付けたもの)と、参照ごとの値の決まり。
// 画面にも図面データの保存にも依存しない純粋な処理。
//
// - 属性定義は、ブロックの定義の中身(1段目)にある、attribute の印を持つ文字。text がタグ(大文字)。
// - 参照は、タグ(大文字)ごとの値を持つ。値の無いタグは、既定値で描く。定義を直したら、そろえ直す(syncAttributes)。
// - 参照の中身として描くときは、属性定義を、値の文字に置き換える(非表示・値が空なら、描かない)。
import type { CadAttributeDefinition, CadBlock, CadEntity, CadInsert, CadText } from "../../types/cad";
import type { Checked } from "./blockRules";

/** タグの長さの上限 */
export const MAX_ATTRIBUTE_TAG_LENGTH = 255;
/** 問い・既定値・値の長さの上限 */
export const MAX_ATTRIBUTE_TEXT_LENGTH = 1000;
/** 1つのブロックに持てる属性定義の数の上限 */
export const MAX_ATTRIBUTES = 1000;

// 制御文字(U+0000〜U+001F・U+007F〜U+009F)と、Unicode の行区切り(U+2028)・段落区切り(U+2029)。値は1行に限るため
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** 属性定義の1つ(定義の順) */
export type AttributeDefinition = { tag: string; prompt: string; defaultValue: string; invisible: boolean };

/** 文字が、属性定義か */
export function isAttributeDefinition(entity: CadEntity): entity is CadText & { attribute: CadAttributeDefinition } {
  return entity.type === "TEXT" && entity.attribute !== undefined;
}

/** タグを確かめる(前後の空白を除き、大文字にする)。空・空白を含む・長すぎる・制御文字は断る */
export function validateAttributeTag(raw: string): Checked<string> {
  const tag = raw.trim().toUpperCase();
  if (tag === "") return { ok: false, error: "タグを入力してください" };
  if (/\s/.test(tag)) return { ok: false, error: "タグに、空白は使えません" };
  if (tag.length > MAX_ATTRIBUTE_TAG_LENGTH) return { ok: false, error: `タグは ${MAX_ATTRIBUTE_TAG_LENGTH} 文字以内にしてください` };
  if (CONTROL.test(tag)) return { ok: false, error: "タグに、制御文字は使えません" };
  return { ok: true, value: tag };
}

/** 問い・既定値・値を確かめる(1行。空でもよい)。改行・制御文字・長すぎるものは断る。前後の空白は、そのまま */
export function validateAttributeText(raw: string, what = "値"): Checked<string> {
  if (raw.length > MAX_ATTRIBUTE_TEXT_LENGTH) return { ok: false, error: `${what}は ${MAX_ATTRIBUTE_TEXT_LENGTH} 文字以内にしてください` };
  if (CONTROL.test(raw)) return { ok: false, error: `${what}に、改行・制御文字は使えません` };
  return { ok: true, value: raw };
}

/** 参照に入れる値の一覧を確かめる(どれも1行・長さの上限まで)。正しくなければ、理由 */
export function attributeValuesError(values: Readonly<Record<string, string>> | undefined): string | null {
  if (values === undefined) return null;
  for (const key of Object.keys(values)) {
    const checked = validateAttributeText(values[key]);
    if (!checked.ok) return `属性「${key}」: ${checked.error}`;
  }
  return null;
}

const definitionsCache = new WeakMap<CadBlock, readonly AttributeDefinition[]>();

/** ブロックの属性定義(中身の1段目にあるもの。定義の順)。同じタグが重なれば、最初のもの */
export function attributeDefinitionsOf(block: CadBlock): readonly AttributeDefinition[] {
  let definitions = definitionsCache.get(block);
  if (definitions === undefined) {
    const list: AttributeDefinition[] = [];
    const seen = new Set<string>();
    for (const entity of block.entities) {
      if (!isAttributeDefinition(entity)) continue;
      const tag = entity.text.toUpperCase();
      if (seen.has(tag)) continue;
      seen.add(tag);
      list.push({ tag, prompt: entity.attribute.prompt, defaultValue: entity.attribute.defaultValue, invisible: entity.attribute.invisible === true });
    }
    definitions = list;
    definitionsCache.set(block, definitions);
  }
  return definitions;
}

/** 中身(定義の1段目にする図形)の属性定義のタグが重なっていれば、そのタグ。重ならなければ null */
export function duplicateAttributeTag(entities: readonly CadEntity[]): string | null {
  const seen = new Set<string>();
  for (const entity of entities) {
    if (!isAttributeDefinition(entity)) continue;
    const tag = entity.text.toUpperCase();
    if (seen.has(tag)) return tag;
    seen.add(tag);
  }
  return null;
}

/** 中身の属性定義の決まり(タグの重なり・数の上限)に合わなければ、その理由。合えば null */
export function attributeRulesError(entities: readonly CadEntity[]): string | null {
  const duplicate = duplicateAttributeTag(entities);
  if (duplicate !== null) return `属性のタグ「${duplicate}」が重なっています(1つのブロックの中で、タグは重ならないようにしてください)`;
  let count = 0;
  for (const entity of entities) if (isAttributeDefinition(entity)) count++;
  return count > MAX_ATTRIBUTES ? `1つのブロックに入れられる属性は ${MAX_ATTRIBUTES} 個までです` : null;
}

const own = (record: Readonly<Record<string, string>> | undefined, key: string): boolean => record !== undefined && Object.prototype.hasOwnProperty.call(record, key);

/** 参照の、タグの値(無ければ既定値) */
export function attributeValueOf(insert: CadInsert, definition: AttributeDefinition): string {
  return own(insert.attributes, definition.tag) ? (insert.attributes as Record<string, string>)[definition.tag] : definition.defaultValue;
}

/**
 * 新しい参照の値: ブロックの属性定義のタグごとに、values の値(大文字小文字を区別しないタグで探す)か、既定値。
 * 属性定義が無ければ undefined(参照に attributes を持たせない)
 */
export function initialAttributes(block: CadBlock, values?: Readonly<Record<string, string>>): Record<string, string> | undefined {
  const definitions = attributeDefinitionsOf(block);
  if (definitions.length === 0) return undefined;
  const given = new Map<string, string>();
  if (values !== undefined) for (const key of Object.keys(values)) given.set(key.toUpperCase(), values[key]);
  const result: Record<string, string> = {};
  for (const definition of definitions) result[definition.tag] = given.get(definition.tag) ?? definition.defaultValue;
  return result;
}

/**
 * 参照の値を、参照が指す定義の属性定義にそろえる: 同じタグの値は残し、新しいタグは既定値、定義に無いタグは外す。
 * そろっていれば、同じ参照を返す(変更を作らない)
 */
export function syncAttributes(insert: CadInsert): CadInsert {
  const definitions = attributeDefinitionsOf(insert.block);
  const current = insert.attributes;
  if (definitions.length === 0) {
    if (current === undefined) return insert;
    const { attributes: _drop, ...rest } = insert;
    void _drop;
    return rest;
  }
  const next: Record<string, string> = {};
  let same = current !== undefined && Object.keys(current).length === definitions.length;
  for (const definition of definitions) {
    if (own(current, definition.tag)) next[definition.tag] = (current as Record<string, string>)[definition.tag];
    else {
      next[definition.tag] = definition.defaultValue;
      same = false;
    }
  }
  return same ? insert : { ...insert, attributes: next };
}

/**
 * 参照の中身として描く、属性定義の文字(値に置き換えたもの。属性定義の印は外す)。非表示・値が空なら null。
 * 属性定義でない図形は、そのまま返す
 */
export function attributeShown(child: CadEntity, insert: CadInsert): CadEntity | null {
  if (!isAttributeDefinition(child)) return child;
  if (child.attribute.invisible === true) return null;
  const tag = child.text.toUpperCase();
  const value = own(insert.attributes, tag) ? (insert.attributes as Record<string, string>)[tag] : child.attribute.defaultValue;
  if (value.trim() === "") return null;
  const { attribute: _definition, ...text } = child;
  void _definition;
  return { ...text, text: value };
}
