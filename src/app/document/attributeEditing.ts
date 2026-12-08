// ブロックの属性(Phase 20d)の編集を、図面に適用する: 参照の値(ATTEDIT・プロパティ欄)と、属性定義の設定(プロパティ欄)。
// React にも画面にも依存しない。どれも、DocumentSession.apply を通る1つの変更(Undo は1段階)。
import { attributeDefinitionsOf, attributeValueOf, validateAttributeTag, validateAttributeText } from "../../core/block/blockAttributes";
import { replaceEntitiesChangeSet } from "../../core/history";
import { getEntity } from "../../core/model";
import type { EntityId } from "../../core/model";
import type { CadAttributeDefinition, CadInsert, CadText } from "../../types/cad";
import type { Editability } from "./editability";
import type { DocumentSession } from "./documentSession";
import type { EditOutcome } from "./editing";

const fail = (message: string): EditOutcome => ({ ok: false, message });

/** 参照の属性(定義の順): タグ・問い・いまの値・非表示か。参照でない・属性が無ければ、空 */
export type InsertAttribute = { tag: string; prompt: string; value: string; invisible: boolean };

export function insertAttributesOf(insert: CadInsert): InsertAttribute[] {
  return attributeDefinitionsOf(insert.block).map((definition) => ({
    tag: definition.tag,
    prompt: definition.prompt,
    value: attributeValueOf(insert, definition),
    invisible: definition.invisible,
  }));
}

/**
 * 参照 id の属性の値を変える(values: タグ[大文字小文字を区別しない] → 新しい値)。定義に無いタグ・正しくない値は断る。
 * 値が変わらなければ、断る(Undo の段階を作らない)
 */
export function setAttributeValues(session: DocumentSession, editability: Editability, id: EntityId, values: Readonly<Record<string, string>>): EditOutcome {
  const NAME = "属性の値を変更";
  const insert = getEntity(session.document, id);
  if (insert === undefined || insert.type !== "INSERT") return fail(`${NAME}できませんでした: ブロックの参照が見つかりません`);
  const why = editability.reasonFor(id);
  if (why !== null) return fail(`${NAME}できません: ${why}`);
  const definitions = attributeDefinitionsOf(insert.block);
  if (definitions.length === 0) return fail(`${NAME}できません: ブロック「${insert.block.name}」には、属性がありません`);
  const next: Record<string, string> = {};
  for (const definition of definitions) next[definition.tag] = attributeValueOf(insert, definition);
  const changed: string[] = [];
  for (const key of Object.keys(values)) {
    const tag = key.toUpperCase();
    if (!definitions.some((definition) => definition.tag === tag)) return fail(`${NAME}できません: ブロック「${insert.block.name}」に、属性「${tag}」はありません`);
    const checked = validateAttributeText(values[key]);
    if (!checked.ok) return fail(`${NAME}できません: 属性「${tag}」: ${checked.error}`);
    if (next[tag] !== checked.value) {
      next[tag] = checked.value;
      changed.push(tag);
    }
  }
  if (changed.length === 0) return fail(`${NAME}: 値が変わっていません`);
  try {
    const outcome = session.apply(replaceEntitiesChangeSet(session.document, [{ ...insert, attributes: next }], changed.length === 1 ? `属性「${changed[0]}」の値を変更` : `属性 ${changed.length} 個の値を変更`));
    if (!outcome.ok) return fail(`${NAME}できませんでした: ${outcome.error}`);
  } catch (error) {
    return fail(`${NAME}できませんでした: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { ok: true, message: `ブロック「${insert.block.name}」の属性 ${changed.map((tag) => `「${tag}」`).join("")} の値を変更しました` };
}

/** 属性定義の設定の変更(プロパティ欄)。tag は、属性定義の文字(タグ)そのものを変える */
export type AttributeDefinitionChange = { kind: "tag"; value: string } | { kind: "prompt"; value: string } | { kind: "defaultValue"; value: string } | { kind: "invisible"; value: boolean };

const CHANGE_LABELS: Record<AttributeDefinitionChange["kind"], string> = { tag: "タグ", prompt: "問い", defaultValue: "既定値", invisible: "表示" };

/**
 * 属性定義 id(ブロックの外、または BEDIT の中の文字)の設定を変える。
 * ブロックの定義の中の属性定義は、BEDIT で直して保存すると、その参照の値がそろえ直される(タグを変えると、その値は既定値になる)
 */
export function setAttributeDefinition(session: DocumentSession, editability: Editability, id: EntityId, change: AttributeDefinitionChange): EditOutcome {
  const label = CHANGE_LABELS[change.kind];
  const NAME = `属性定義の${label}を変更`;
  const target = getEntity(session.document, id);
  if (target === undefined || target.type !== "TEXT" || target.attribute === undefined) return fail(`${NAME}できませんでした: 属性定義が見つかりません`);
  const why = editability.reasonFor(id);
  if (why !== null) return fail(`${NAME}できません: ${why}`);
  let next: CadText;
  if (change.kind === "tag") {
    const tag = validateAttributeTag(change.value);
    if (!tag.ok) return fail(`${NAME}できません: ${tag.error}`);
    next = { ...target, text: tag.value };
  } else if (change.kind === "invisible") {
    const { invisible: _old, ...rest } = target.attribute;
    void _old;
    const attribute: CadAttributeDefinition = change.value ? { ...rest, invisible: true } : rest;
    next = { ...target, attribute };
  } else {
    const checked = validateAttributeText(change.value, label);
    if (!checked.ok) return fail(`${NAME}できません: ${checked.error}`);
    next = { ...target, attribute: { ...target.attribute, [change.kind]: checked.value } };
  }
  const same = next.text === target.text && next.attribute?.prompt === target.attribute.prompt && next.attribute?.defaultValue === target.attribute.defaultValue && (next.attribute?.invisible === true) === (target.attribute.invisible === true);
  if (same) return fail(`${NAME}: 値が変わっていません`);
  try {
    const outcome = session.apply(replaceEntitiesChangeSet(session.document, [next], `属性定義の${label}を変更`));
    if (!outcome.ok) return fail(`${NAME}できませんでした: ${outcome.error}`);
  } catch (error) {
    return fail(`${NAME}できませんでした: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { ok: true, message: `属性定義「${next.text}」の${label}を変更しました` };
}
