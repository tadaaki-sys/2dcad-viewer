// ブロックの属性の編集(Phase 20d): 参照の値(ATTEDIT・プロパティ欄)と、属性定義の設定(プロパティ欄・TEXTEDIT)
import { describe, expect, it } from "vitest";
import { createDocument } from "../../core/model";
import type { CadBlock, CadEntity, CadInsert, CadLayer, CadText, Point2D } from "../../types/cad";
import { flattenInsert } from "../../core/block/blockGeometry";
import { createEditability, withLockedLayers } from "./editability";
import { DocumentSession } from "./documentSession";
import { insertAttributesOf, setAttributeDefinition, setAttributeValues } from "./attributeEditing";
import { setLayerLocked } from "./layering";
import { editTextContent } from "./texting";

const pt = (x: number, y: number): Point2D => ({ x, y });
const LAYERS: CadLayer[] = [
  { name: "0", color: "#ffffff", visible: true },
  { name: "P", color: "#00ff00", visible: true },
];
const attdef = (id: string, tag: string, defaultValue: string, extra: Record<string, unknown> = {}): CadText => ({
  id,
  type: "TEXT",
  layer: "0",
  color: "#ffffff",
  position: pt(0, 0),
  text: tag,
  height: 2.5,
  rotation: 0,
  horizontalAlign: "left",
  verticalAlign: "baseline",
  attribute: { prompt: `${tag}?`, defaultValue, ...extra },
});
const BLOCK: CadBlock = { name: "Conv", basePoint: pt(0, 0), entities: [attdef("d1", "TYPE", "CV"), attdef("d2", "MEMO", "", { invisible: true })] };
const insert = (id: string, layer = "P"): CadEntity => ({ id, type: "INSERT", layer, color: "#00ff00", block: BLOCK, position: pt(0, 0), rotation: 0, scale: 1, attributes: { TYPE: "BC-1", MEMO: "" } }) as CadEntity;
const plainInsert: CadEntity = { id: "n9", type: "INSERT", layer: "P", color: "#00ff00", block: { name: "Plain", basePoint: pt(0, 0), entities: [] }, position: pt(0, 0), rotation: 0, scale: 1 } as CadEntity;

function setup(entities: CadEntity[]) {
  const session = new DocumentSession(createDocument({ layers: LAYERS, entities, blocks: [BLOCK, (plainInsert as CadInsert).block] }));
  return { session, editability: withLockedLayers(createEditability(null), () => session.document) };
}
const insertOf = (session: DocumentSession, id: string) => session.document.entities.find((e) => e.id === id) as CadInsert;

describe("setAttributeValues", () => {
  it("changes the values of tags (any case) as one undo step; the list shows every attribute with its current value", () => {
    const { session, editability } = setup([insert("n1")]);
    expect(insertAttributesOf(insertOf(session, "n1"))).toEqual([
      { tag: "TYPE", prompt: "TYPE?", value: "BC-1", invisible: false },
      { tag: "MEMO", prompt: "MEMO?", value: "", invisible: true },
    ]);
    const result = setAttributeValues(session, editability, "n1", { type: "BC-2", MEMO: "note" });
    expect(result).toMatchObject({ ok: true, message: expect.stringContaining("「TYPE」「MEMO」") });
    expect(insertOf(session, "n1").attributes).toEqual({ TYPE: "BC-2", MEMO: "note" });
    expect(flattenInsert(insertOf(session, "n1")).map((e) => e.type === "TEXT" && e.text)).toEqual(["BC-2"]);
    expect(session.nextUndoLabel).toBe("属性 2 個の値を変更");
    session.undo();
    expect(insertOf(session, "n1").attributes).toEqual({ TYPE: "BC-1", MEMO: "" });
  });

  it("refuses an unknown tag, a multi-line value, no change, an insert without attributes, a figure that is not an insert, and a locked layer", () => {
    const { session, editability } = setup([insert("n1"), plainInsert, attdef("n2", "X", "")]);
    expect(setAttributeValues(session, editability, "n1", { NOPE: "x" }).message).toContain("「NOPE」はありません");
    expect(setAttributeValues(session, editability, "n1", { TYPE: "a\nb" }).message).toContain("改行");
    expect(setAttributeValues(session, editability, "n1", { TYPE: "BC-1" }).message).toContain("変わっていません");
    expect(setAttributeValues(session, editability, "n9", { TYPE: "x" }).message).toContain("属性がありません");
    expect(setAttributeValues(session, editability, "n2", { X: "x" }).message).toContain("参照が見つかりません");
    setLayerLocked(session, "P", true);
    expect(setAttributeValues(session, editability, "n1", { TYPE: "x" }).message).toContain("ロック");
    expect(session.document.entities.find((e) => e.id === "n1")).toMatchObject({ attributes: { TYPE: "BC-1" } });
  });
});

describe("setAttributeDefinition", () => {
  it("changes the tag (upper-cased), the prompt, the default value and invisibility, one undo step each", () => {
    const { session, editability } = setup([attdef("n1", "TYPE", "CV")]);
    const text = () => session.document.entities[0] as CadText;
    expect(setAttributeDefinition(session, editability, "n1", { kind: "tag", value: "model" }).ok).toBe(true);
    expect(text().text).toBe("MODEL");
    expect(setAttributeDefinition(session, editability, "n1", { kind: "prompt", value: "型式" }).ok).toBe(true);
    expect(setAttributeDefinition(session, editability, "n1", { kind: "defaultValue", value: "" }).ok).toBe(true);
    expect(setAttributeDefinition(session, editability, "n1", { kind: "invisible", value: true }).ok).toBe(true);
    expect(text().attribute).toEqual({ prompt: "型式", defaultValue: "", invisible: true });
    expect(setAttributeDefinition(session, editability, "n1", { kind: "invisible", value: false }).ok).toBe(true);
    expect(text().attribute).toEqual({ prompt: "型式", defaultValue: "" });
    session.undo();
    expect(text().attribute?.invisible).toBe(true);
  });

  it("refuses a bad tag, a multi-line prompt, no change, and a text that is not a definition", () => {
    const { session, editability } = setup([attdef("n1", "TYPE", "CV"), { ...attdef("n2", "plain", ""), attribute: undefined }]);
    expect(setAttributeDefinition(session, editability, "n1", { kind: "tag", value: "A B" }).message).toContain("空白");
    expect(setAttributeDefinition(session, editability, "n1", { kind: "prompt", value: "a\nb" }).message).toContain("問い");
    expect(setAttributeDefinition(session, editability, "n1", { kind: "tag", value: "type" }).message).toContain("変わっていません");
    expect(setAttributeDefinition(session, editability, "n1", { kind: "invisible", value: false }).message).toContain("変わっていません");
    expect(setAttributeDefinition(session, editability, "n2", { kind: "prompt", value: "x" }).message).toContain("見つかりません");
  });

  it("TEXTEDIT on a definition edits its tag (upper-cased, no blanks)", () => {
    const { session, editability } = setup([attdef("n1", "TYPE", "CV")]);
    expect(editTextContent(session, editability, "n1", "A B").message).toContain("空白");
    expect(editTextContent(session, editability, "n1", "type").message).toContain("変わっていません");
    expect(editTextContent(session, editability, "n1", "model").ok).toBe(true);
    expect((session.document.entities[0] as CadText).text).toBe("MODEL");
    expect(session.nextUndoLabel).toBe("属性定義のタグを変更");
  });
});
