// ブロックの属性(Phase 20d): タグ・値の決まり、定義の属性定義、新しい参照の値、定義を直したときのそろえ直し、描くときの値への置き換え
import { describe, expect, it } from "vitest";
import type { CadBlock, CadEntity, CadInsert, CadText } from "../../types/cad";
import {
  attributeDefinitionsOf,
  attributeRulesError,
  attributeShown,
  attributeValueOf,
  attributeValuesError,
  duplicateAttributeTag,
  initialAttributes,
  MAX_ATTRIBUTE_TEXT_LENGTH,
  MAX_ATTRIBUTES,
  syncAttributes,
  validateAttributeTag,
  validateAttributeText,
} from "./blockAttributes";
import { expandInsert, flattenInsert } from "./blockGeometry";

const attdef = (id: string, tag: string, defaultValue = "", extra: Partial<CadText["attribute"] & object> = {}, x = 0): CadText => ({
  id,
  type: "TEXT",
  layer: "0",
  color: "#ffffff",
  position: { x, y: 0 },
  text: tag,
  height: 2.5,
  rotation: 0,
  horizontalAlign: "left",
  verticalAlign: "baseline",
  attribute: { prompt: `${tag}?`, defaultValue, ...extra },
});
const line: CadEntity = { id: "l", type: "LINE", layer: "0", color: "#ffffff", start: { x: 0, y: 0 }, end: { x: 10, y: 0 } };
const block = (entities: CadEntity[]): CadBlock => ({ name: "B", basePoint: { x: 0, y: 0 }, entities });
const insertOf = (b: CadBlock, attributes?: Record<string, string>): CadInsert => ({
  id: "i",
  type: "INSERT",
  layer: "P",
  color: "#00ff00",
  block: b,
  position: { x: 100, y: 0 },
  rotation: 0,
  scale: 2,
  ...(attributes === undefined ? {} : { attributes }),
});

describe("tags and values", () => {
  it("a tag is trimmed and upper-cased; empty, blanks inside, control characters and too long are refused", () => {
    expect(validateAttributeTag("  model ")).toEqual({ ok: true, value: "MODEL" });
    expect(validateAttributeTag("").ok).toBe(false);
    expect(validateAttributeTag("A B").ok).toBe(false);
    expect(validateAttributeTag("A\u0001").ok).toBe(false);
    expect(validateAttributeTag("X".repeat(255)).ok).toBe(true);
    expect(validateAttributeTag("X".repeat(256)).ok).toBe(false);
  });

  it("a value is one line (may be empty, spaces are kept); new lines, control characters and too long are refused", () => {
    expect(validateAttributeText("")).toEqual({ ok: true, value: "" });
    expect(validateAttributeText(" a b ")).toEqual({ ok: true, value: " a b " });
    expect(validateAttributeText("a\nb").ok).toBe(false);
    expect(validateAttributeText("a\u0085").ok).toBe(false);
    // Unicode の行区切り・段落区切りも、改行として断る(Codex の指摘)
    expect(validateAttributeText("a\u2028b").ok).toBe(false);
    expect(validateAttributeText("a\u2029b").ok).toBe(false);
    expect(validateAttributeTag("A\u2028B").ok).toBe(false);
    expect(validateAttributeText("x".repeat(MAX_ATTRIBUTE_TEXT_LENGTH)).ok).toBe(true);
    expect(validateAttributeText("x".repeat(MAX_ATTRIBUTE_TEXT_LENGTH + 1), "問い")).toEqual({ ok: false, error: expect.stringContaining("問い") });
    expect(attributeValuesError({ A: "ok", B: "x\ny" })).toContain("B");
    expect(attributeValuesError({ A: "ok" })).toBeNull();
    expect(attributeValuesError(undefined)).toBeNull();
  });
});

describe("definitions of a block", () => {
  it("are the attribute definitions of the first level, in order (a duplicate tag counts once); other texts are not definitions", () => {
    const plainText: CadText = { ...attdef("t", "NOTE"), attribute: undefined };
    const b = block([attdef("a", "type", "CV"), line, plainText, attdef("b", "L", "1000", { invisible: true }), attdef("c", "TYPE", "x")]);
    expect(attributeDefinitionsOf(b)).toEqual([
      { tag: "TYPE", prompt: "type?", defaultValue: "CV", invisible: false },
      { tag: "L", prompt: "L?", defaultValue: "1000", invisible: true },
    ]);
    expect(duplicateAttributeTag(b.entities)).toBe("TYPE");
    expect(attributeRulesError(b.entities)).toContain("TYPE");
    expect(duplicateAttributeTag([attdef("a", "A"), attdef("b", "B")])).toBeNull();
    expect(attributeRulesError([attdef("a", "A"), line])).toBeNull();
  });

  it("refuses more than the maximum number of definitions", () => {
    const many = Array.from({ length: MAX_ATTRIBUTES + 1 }, (_, i) => attdef(`a${i}`, `T${i}`));
    expect(attributeRulesError(many)).toContain(String(MAX_ATTRIBUTES));
    expect(attributeRulesError(many.slice(1))).toBeNull();
  });
});

describe("values of an insert", () => {
  const b = block([attdef("a", "TYPE", "CV"), attdef("b", "L", "1000")]);

  it("a new insert takes the given values (tags in any case) and the default values for the rest; without definitions, nothing", () => {
    expect(initialAttributes(b, { type: "BC-1" })).toEqual({ TYPE: "BC-1", L: "1000" });
    expect(initialAttributes(b)).toEqual({ TYPE: "CV", L: "1000" });
    expect(initialAttributes(block([line]), { TYPE: "x" })).toBeUndefined();
  });

  it("a missing value reads as the default value", () => {
    expect(attributeValueOf(insertOf(b, { TYPE: "X" }), attributeDefinitionsOf(b)[1])).toBe("1000");
    expect(attributeValueOf(insertOf(b, { TYPE: "X" }), attributeDefinitionsOf(b)[0])).toBe("X");
  });

  it("sync keeps the values of the same tags, gives the default to new tags, drops tags no longer defined; the same insert when already in step", () => {
    const old = insertOf(block([attdef("a", "TYPE"), attdef("x", "OLD")]), { TYPE: "BC-1", OLD: "gone" });
    const synced = syncAttributes({ ...old, block: b });
    expect(synced.attributes).toEqual({ TYPE: "BC-1", L: "1000" });
    const inStep = insertOf(b, { TYPE: "A", L: "B" });
    expect(syncAttributes(inStep)).toBe(inStep);
    // すべてのタグがそろっていても、定義に無いタグが残っていれば、外す
    expect(syncAttributes(insertOf(b, { TYPE: "A", L: "B", OLD: "x" })).attributes).toEqual({ TYPE: "A", L: "B" });
    const noDefinitions = syncAttributes({ ...inStep, block: block([line]) });
    expect("attributes" in noDefinitions).toBe(false);
    const plain = insertOf(block([line]));
    expect(syncAttributes(plain)).toBe(plain);
    // 値を持たない参照に、属性のある定義を指させると、既定値を持つ
    expect(syncAttributes({ ...plain, block: b }).attributes).toEqual({ TYPE: "CV", L: "1000" });
  });
});

describe("drawing an insert", () => {
  it("an attribute definition becomes the value text (without the definition mark); invisible and empty values are not drawn", () => {
    const b = block([line, attdef("a", "TYPE", "CV", {}, 5), attdef("b", "SECRET", "x", { invisible: true }), attdef("c", "NOTE", "")]);
    const insert = insertOf(b, { TYPE: "BC-1", SECRET: "s", NOTE: "  " });
    expect(attributeShown(line, insert)).toBe(line);
    expect(attributeShown(b.entities[2], insert)).toBeNull();
    expect(attributeShown(b.entities[3], insert)).toBeNull();
    const shown = attributeShown(b.entities[1], insert) as CadText;
    expect(shown.text).toBe("BC-1");
    expect("attribute" in shown).toBe(false);
    // 参照の中身: 線と、値の文字(参照の変換で動く)。ID は「参照/中身」
    const children = expandInsert(insert);
    expect(children.map((child) => child.id)).toEqual(["i/l", "i/a"]);
    expect(children[1]).toMatchObject({ type: "TEXT", text: "BC-1", position: { x: 110, y: 0 }, height: 5, layer: "P" });
    // 値の無い参照は、既定値で描く
    expect(flattenInsert(insertOf(b)).map((child) => child.type === "TEXT" && child.text)).toEqual([false, "CV"]);
  });
});
