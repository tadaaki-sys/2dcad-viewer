// ブロックの操作(Phase 20a): 作成・再定義・挿入・分解・独立化・定義の直し(BEDIT の保存)・名前・分類・削除と、レイヤーの変更の、定義の中身への反映
import { describe, expect, it } from "vitest";
import { createDocument, getBlock } from "../../core/model";
import type { CadBlock, CadEntity, CadInsert, CadLayer, Point2D } from "../../types/cad";
import { BYLAYER_ALL } from "../../core/style/byLayer";
import { flattenInsert } from "../../core/block/blockGeometry";
import { createEditability, withLockedLayers } from "./editability";
import { DocumentSession } from "./documentSession";
import {
  addBasePoint,
  blockUsage,
  createBlock,
  deleteBasePoint,
  deleteBlock,
  explodeInserts,
  insertBlock,
  makeIndependent,
  redefineBlockContents,
  renameBasePoint,
  renameBlock,
  setBlockCategory,
} from "./blocks";
import type { InsertStyle } from "./blocks";
import { createGroup } from "./grouping";
import { deleteLayer, editLayer, renameLayer, setLayerLocked, setLineTypeScale } from "./layering";
import { copyEntities, deleteEntities, transformEntities } from "./editing";
import { translationMatrix } from "../../core/geometry/transform";

const pt = (x: number, y: number): Point2D => ({ x, y });
const LAYERS: CadLayer[] = [
  { name: "0", color: "#ffffff", visible: true },
  { name: "W", color: "#ff0000", visible: true },
  { name: "P", color: "#00ff00", visible: true },
];
const line = (id: string, x: number, layer = "W", extra: Partial<CadEntity> = {}): CadEntity => ({ id, type: "LINE", layer, color: layer === "W" ? "#ff0000" : "#ffffff", byLayer: BYLAYER_ALL, start: pt(x, 0), end: pt(x + 10, 0), ...extra }) as CadEntity;
const STYLE: InsertStyle = { layer: "P", color: "#00ff00", byLayer: BYLAYER_ALL };

function setup(entities: CadEntity[] = [line("n0", 0), line("n1", 20), line("n2", 40), line("n3", 60)]) {
  const session = new DocumentSession(createDocument({ layers: LAYERS, entities }));
  return { session, editability: withLockedLayers(createEditability(null), () => session.document) };
}
const ids = (session: DocumentSession) => session.document.entities.map((e) => e.id);
const inserts = (session: DocumentSession) => session.document.entities.filter((e): e is CadInsert & CadEntity => e.type === "INSERT");
const make = (session: DocumentSession, editability: ReturnType<typeof setup>["editability"], members: string[], name = "U", base = pt(0, 0), redefine = false) =>
  createBlock(session, editability, members, { name, basePoint: base, category: null, redefine, style: STYLE });

describe("BLOCK", () => {
  it("turns the selected figures into a definition and replaces them with one insert at the frontmost member's position (one undo step)", () => {
    const { session, editability } = setup();
    const result = make(session, editability, ["n2", "n0"], "Unit", pt(5, 0));
    expect(result.ok).toBe(true);
    expect(ids(session)).toEqual(["n1", "n4", "n3"]);
    const insert = inserts(session)[0];
    expect(insert).toMatchObject({ layer: "P", position: pt(5, 0), scale: 1, rotation: 0 });
    expect(insert.block).toBe(getBlock(session.document, "unit"));
    expect(insert.block.entities.map((e) => e.id)).toEqual(["n0", "n2"]);
    // 見た目は変わらない(中身は、元の位置に描かれる)
    expect(flattenInsert(insert).map((e) => e.type === "LINE" && e.start.x)).toEqual([0, 40]);
    session.undo();
    expect(ids(session)).toEqual(["n0", "n1", "n2", "n3"]);
    expect(session.document.blocks).toEqual([]);
  });

  it("refuses an existing name unless redefining, bad names, and figures on a locked layer; the selected figures may not contain the block itself", () => {
    const { session, editability } = setup();
    make(session, editability, ["n0"], "U");
    expect(make(session, editability, ["n1"], "u").ok).toBe(false);
    expect(make(session, editability, ["n1"], "a/b").ok).toBe(false);
    expect(make(session, editability, ["n1"], "*X").ok).toBe(false);
    setLayerLocked(session, "W", true);
    const locked = make(session, editability, ["n1"], "V");
    expect(locked.ok).toBe(false);
    expect(locked.message).toContain("ロック");
    setLayerLocked(session, "W", false);
    // U の参照を含めて U を定義し直すことはできない
    const self = make(session, editability, [inserts(session)[0].id, "n1"], "U", pt(0, 0), true);
    expect(self.ok).toBe(false);
    expect(self.message).toContain("自身");
  });

  it("a block may not contain itself through another block either (checked before applying, with a clear message)", () => {
    const { session, editability } = setup();
    make(session, editability, ["n0"], "A");
    make(session, editability, [inserts(session)[0].id], "OUTER");
    const viaOuter = make(session, editability, [inserts(session)[0].id, "n1"], "A", pt(0, 0), true);
    expect(viaOuter.ok).toBe(false);
    expect(viaOuter.message).toContain("参照が含まれています");
    const saved = redefineBlockContents(session, "A", [inserts(session)[0]]);
    expect(saved.ok).toBe(false);
    expect(saved.message).toContain("置くことはできません");
  });

  it("redefining with the same name redraws every other insert with the new contents (one undo step)", () => {
    const { session, editability } = setup();
    make(session, editability, ["n0"], "U");
    const first = inserts(session)[0];
    insertBlock(session, "U", pt(100, 0), 2, 0, STYLE);
    expect(make(session, editability, ["n1", "n2"], "U", pt(20, 0), true).ok).toBe(true);
    const all = inserts(session);
    expect(all).toHaveLength(3);
    const table = getBlock(session.document, "U")!;
    expect(all.every((i) => i.block === table)).toBe(true);
    expect(table.entities.map((e) => e.id)).toEqual(["n1", "n2"]);
    session.undo();
    expect(inserts(session)[0]).toBe(first);
    expect(getBlock(session.document, "U")!.entities.map((e) => e.id)).toEqual(["n0"]);
  });

  it("a grouped member leaves its group; an associative dimension inside the block loses its references", () => {
    const dimension = { id: "n9", type: "DIMENSION", layer: "W", color: "#fff", kind: "aligned", p1: pt(0, 0), p2: pt(10, 0), position: pt(5, 5), values: { textHeight: 1, arrowSize: 1, decimals: 0, angleDecimals: 0, unit: "mm", showUnit: false, extensionOffset: 0 }, refs: [{ slot: "p1", id: "n0", anchor: { kind: "start" } }] } as CadEntity;
    const { session, editability } = setup([line("n0", 0), line("n1", 20), dimension]);
    createGroup(session, editability, ["n0", "n1"], "G");
    expect(make(session, editability, ["n0", "n9"], "U").ok).toBe(true);
    expect(session.document.groups).toEqual([{ name: "G", ids: ["n1"] }]);
    const contents = getBlock(session.document, "U")!.entities;
    expect(contents.find((e) => e.id === "n9")).not.toHaveProperty("refs");
  });

  it("refuses a definition that would expand to more than the figure limit through nesting (BLOCK and BEDIT save); nothing changes", () => {
    // B0 = 線1本、Bk = B(k-1) を2回参照。B19 は、展開すると 2^19 本。B19 の参照を2つ選ぶと 2^20 本で、上限(100万)を超える
    const blocks: CadBlock[] = [{ name: "B0", basePoint: pt(0, 0), entities: [line("b0", 0)] }];
    for (let k = 1; k <= 19; k++) {
      const child = blocks[k - 1];
      const ref = (id: string): CadEntity => ({ id, type: "INSERT", layer: "W", color: "#ff0000", block: child, position: pt(0, 0), rotation: 0, scale: 1 }) as CadEntity;
      blocks.push({ name: `B${k}`, basePoint: pt(0, 0), entities: [ref(`x${k}`), ref(`y${k}`)] });
    }
    const top = (id: string): CadEntity => ({ id, type: "INSERT", layer: "W", color: "#ff0000", block: blocks[19], position: pt(0, 0), rotation: 0, scale: 1 }) as CadEntity;
    const session = new DocumentSession(createDocument({ layers: LAYERS, entities: [top("n0"), top("n1")], blocks }));
    const editability = withLockedLayers(createEditability(null), () => session.document);
    const before = session.document;
    const refused = make(session, editability, ["n0", "n1"], "HUGE");
    expect(refused.ok).toBe(false);
    expect(refused.message).toContain("上限");
    expect(session.document).toBe(before);
    // 1つなら上限内(2^19)なので作れる
    expect(make(session, editability, ["n0"], "HALF").ok).toBe(true);
    const afterHalf = session.document;
    const saved = redefineBlockContents(session, "HALF", [top("z1"), top("z2")]);
    expect(saved.ok).toBe(false);
    expect(saved.message).toContain("上限");
    expect(session.document).toBe(afterHalf);
  });
});

describe("INSERT / EXPLODE / BLOCKINDEP", () => {
  it("inserts at the end of the draw order with a scale and rotation; refuses unknown blocks and bad scales", () => {
    const { session, editability } = setup();
    make(session, editability, ["n0"], "U");
    expect(insertBlock(session, "u", pt(50, 50), 2, Math.PI / 2, STYLE).ok).toBe(true);
    expect(session.document.entities.at(-1)).toMatchObject({ type: "INSERT", position: pt(50, 50), scale: 2, rotation: Math.PI / 2 });
    expect(insertBlock(session, "NOPE", pt(0, 0), 1, 0, STYLE).ok).toBe(false);
    expect(insertBlock(session, "U", pt(0, 0), 0, 0, STYLE).ok).toBe(false);
    expect(insertBlock(session, "U", pt(0, 0), Number.NaN, 0, STYLE).ok).toBe(false);
  });

  it("EXPLODE puts the contents back in drawing coordinates at the insert's place in the draw order, one level only (one undo step)", () => {
    const { session, editability } = setup();
    make(session, editability, ["n0", "n1"], "IN");
    const inner = inserts(session)[0];
    make(session, editability, [inner.id, "n2"], "OUT");
    const outer = inserts(session)[0];
    transformEntities(session, editability, [outer.id], translationMatrix(0, 100), "移動", "移動");
    const before = ids(session);
    expect(explodeInserts(session, editability, [inserts(session)[0].id]).ok).toBe(true);
    const after = session.document.entities;
    // 中身は、参照があった位置に、定義の順で入る。入れ子の参照は、参照のまま(1段だけ)
    expect(after.map((e) => e.type)).toEqual(["INSERT", "LINE", "LINE"]);
    expect(after[1]).toMatchObject({ type: "LINE", start: pt(40, 100) });
    expect((after[0] as CadInsert).block).toBe(getBlock(session.document, "IN"));
    expect(after.slice(-1)[0].id).toBe("n3");
    session.undo();
    expect(ids(session)).toEqual(before);
  });

  it("EXPLODE of two inserts puts each one's contents at its own place (the later one shifts by the removed earlier one and the added contents)", () => {
    const { session, editability } = setup([line("n0", 0), line("n1", 20), line("n2", 40)]);
    make(session, editability, ["n0"], "U");
    insertBlock(session, "U", pt(100, 0), 1, 0, STYLE);
    // 並び: [参照 U(n3), n1, n2, 参照 U(n4)]
    expect(session.document.entities.map((e) => e.type)).toEqual(["INSERT", "LINE", "LINE", "INSERT"]);
    expect(explodeInserts(session, editability, inserts(session).map((i) => i.id)).ok).toBe(true);
    expect(session.document.entities.map((e) => (e.type === "LINE" ? e.start.x : -1))).toEqual([0, 20, 40, 100]);
  });

  it("EXPLODE keeps the look of layer-0 contents (they move to the insert's layer, ByLayer marks stay consistent)", () => {
    const { session, editability } = setup([{ ...line("n0", 0, "0"), color: "#ffffff" }]);
    make(session, editability, ["n0"], "Z");
    const child = flattenInsert(inserts(session)[0])[0];
    expect(child).toMatchObject({ layer: "P", color: "#00ff00" });
    explodeInserts(session, editability, [inserts(session)[0].id]);
    expect(session.document.entities[0]).toMatchObject({ layer: "P", color: "#00ff00", byLayer: BYLAYER_ALL });
  });

  it("BLOCKINDEP gives the selected inserts their own copy of the definition; changing the original no longer affects them", () => {
    const { session, editability } = setup();
    make(session, editability, ["n0"], "U");
    insertBlock(session, "U", pt(100, 0), 1, 0, STYLE);
    const [a, b] = inserts(session);
    expect(makeIndependent(session, editability, [b.id]).ok).toBe(true);
    expect(session.document.blocks.map((block) => block.name)).toEqual(["U", "U_1"]);
    expect(redefineBlockContents(session, "U", [line("x", 500)]).ok).toBe(true);
    const [a2, b2] = inserts(session);
    expect(a2.block.entities.map((e) => e.id)).toEqual(["x"]);
    expect(b2.block.name).toBe("U_1");
    expect(b2.block.entities.map((e) => e.id)).toEqual(["n0"]);
    expect(a.id).toBe(a2.id);
    expect(explodeInserts(session, editability, ["n1"]).ok).toBe(false);
  });

  it("BLOCKINDEP of several inserts of one block shares one copy; names skip names in use", () => {
    const { session, editability } = setup();
    make(session, editability, ["n0"], "U");
    make(session, editability, ["n1"], "U_1");
    insertBlock(session, "U", pt(100, 0), 1, 0, STYLE);
    const both = inserts(session).filter((i) => i.block.name === "U").map((i) => i.id);
    expect(both).toHaveLength(2);
    expect(makeIndependent(session, editability, both).ok).toBe(true);
    expect(session.document.blocks.map((block) => block.name)).toEqual(["U", "U_1", "U_2"]);
    const copies = inserts(session).filter((i) => i.block.name === "U_2");
    expect(copies).toHaveLength(2);
    expect(copies[0].block).toBe(copies[1].block);
  });

  it("copying and moving an insert keeps pointing at the same definition", () => {
    const { session, editability } = setup();
    make(session, editability, ["n0"], "U");
    const insert = inserts(session)[0];
    expect(copyEntities(session, editability, [insert.id], [translationMatrix(10, 10)], "複写").ok).toBe(true);
    expect(inserts(session).every((i) => i.block === getBlock(session.document, "U"))).toBe(true);
    expect(deleteEntities(session, editability, [insert.id], "削除").ok).toBe(true);
  });
});

describe("redefining (BEDIT save), names, categories and deleting", () => {
  it("saving new contents redraws nested uses too (the outer definition is rebuilt and its inserts repointed)", () => {
    const { session, editability } = setup();
    make(session, editability, ["n0"], "IN");
    make(session, editability, [inserts(session)[0].id, "n1"], "OUT");
    const outer = inserts(session)[0];
    expect(redefineBlockContents(session, "IN", [line("z", 300)]).ok).toBe(true);
    const outer2 = inserts(session)[0];
    expect(outer2.id).toBe(outer.id);
    expect(outer2.block).toBe(getBlock(session.document, "OUT"));
    expect(flattenInsert(outer2).map((e) => e.id)).toEqual([`${outer.id}/${outer.block.entities[0].id}/z`, `${outer.id}/n1`]);
    session.undo();
    expect(inserts(session)[0]).toBe(outer);
    // 自分自身を中身に入れることはできない
    const self = redefineBlockContents(session, "OUT", [outer]);
    expect(self.ok).toBe(false);
  });

  it("redefining an inner block that sits later in the table than its outer block still rebuilds the outer one (inner blocks first)", () => {
    const { session, editability } = setup();
    make(session, editability, ["n0"], "X");
    make(session, editability, ["n1"], "Y");
    // X(表の先頭)を、Y の参照を含む形に定義し直す: X の中に Y(表では X より後ろ)
    const yInsert = inserts(session).find((i) => i.block.name === "Y")!;
    expect(make(session, editability, [yInsert.id, "n2"], "X", pt(0, 0), true).ok).toBe(true);
    expect(session.document.blocks.map((block) => block.name)).toEqual(["X", "Y"]);
    expect(redefineBlockContents(session, "Y", [line("z", 900)]).ok).toBe(true);
    const x = getBlock(session.document, "X")!;
    const inner = x.entities.find((e) => e.type === "INSERT") as CadInsert;
    expect(inner.block).toBe(getBlock(session.document, "Y"));
  });

  it("rename, category and delete (only unused blocks); usage counts references and nested uses", () => {
    const { session, editability } = setup();
    make(session, editability, ["n0"], "A");
    make(session, editability, ["n1"], "B");
    make(session, editability, [inserts(session)[1].id], "C");
    expect(blockUsage(session.document).get("B")).toEqual({ references: 0, usedIn: ["C"], titleBlockOf: [] });
    expect(renameBlock(session, "A", "c").ok).toBe(false);
    expect(renameBlock(session, "A", "Conveyor").ok).toBe(true);
    expect(inserts(session)[0].block.name).toBe("Conveyor");
    expect(setBlockCategory(session, "Conveyor", "  コンベヤ ").ok).toBe(true);
    expect(getBlock(session.document, "conveyor")!.category).toBe("コンベヤ");
    expect(setBlockCategory(session, "Conveyor", "").ok).toBe(true);
    expect(getBlock(session.document, "conveyor")!.category).toBeUndefined();
    expect(deleteBlock(session, "Conveyor").message).toContain("参照");
    expect(deleteBlock(session, "B").message).toContain("「C」");
    explodeInserts(session, editability, [inserts(session)[0].id]);
    expect(deleteBlock(session, "Conveyor").ok).toBe(true);
    session.undo();
    expect(getBlock(session.document, "Conveyor")).toBeDefined();
  });
});

describe("layer edits reach inside definitions", () => {
  it("changing a layer's colour restyles ByLayer contents on that layer; renaming renames them; a layer used only inside a block cannot be deleted; LTSCALE rebuilds dashes", () => {
    const { session, editability } = setup([line("n0", 0, "W"), line("n1", 20, "P")]);
    make(session, editability, ["n0"], "U");
    expect(editLayer(session, "W", { color: "#0000ff" }).ok).toBe(true);
    expect(getBlock(session.document, "U")!.entities[0].color).toBe("#0000ff");
    expect(inserts(session)[0].block).toBe(getBlock(session.document, "U"));
    expect(renameLayer(session, "W", "WALL").ok).toBe(true);
    expect(getBlock(session.document, "U")!.entities[0].layer).toBe("WALL");
    const refused = deleteLayer(session, "WALL", "0");
    expect(refused.ok).toBe(false);
    expect(refused.message).toContain("「U」");
    expect(refused.message).toContain("使っているため");
    session.undo();
    session.undo();
    expect(getBlock(session.document, "U")!.entities[0]).toMatchObject({ layer: "W", color: "#ff0000" });
    expect(setLineTypeScale(session, 2).ok).toBe(true);
  });
});

describe("named base points (Phase 20b)", () => {
  /** n0 でブロック U を作り(基準点 0,0)、参照を、倍率 2・回転 90°・鏡像で、(100, 100) にもう1つ置く */
  function placed() {
    const { session, editability } = setup();
    make(session, editability, ["n0"], "U");
    insertBlock(session, "U", pt(100, 100), 2, Math.PI / 2, STYLE);
    const second = inserts(session)[1];
    const mirrored = { ...second, mirrored: true };
    session.apply({ label: "mirror", changes: [{ kind: "replace", before: second, after: mirrored, index: session.document.entities.indexOf(second) }] });
    return { session, editability, first: inserts(session)[0], second: inserts(session)[1] };
  }

  it("BPOINT on a transformed insert stores the point in definition coordinates; every insert of the block gets it; one undo step", () => {
    const { session, editability, second } = placed();
    // 回転・鏡像・倍率2 の参照で、定義の (10, 0) は、(100, 120)
    const result = addBasePoint(session, editability, second.id, " Outlet ", pt(100, 120), false);
    expect(result.ok).toBe(true);
    expect(result.message).toContain("10, 0");
    const block = getBlock(session.document, "U")!;
    expect(block.basePoints).toHaveLength(1);
    expect(block.basePoints![0].name).toBe("Outlet");
    expect(block.basePoints![0].point.x).toBeCloseTo(10, 9);
    expect(block.basePoints![0].point.y).toBeCloseTo(0, 9);
    expect(inserts(session).every((insert) => insert.block === block)).toBe(true);
    session.undo();
    expect(getBlock(session.document, "U")!.basePoints).toBeUndefined();
  });

  it("a name already used is refused unless replacing; rename and delete work and are undoable; bad names and too many points are refused", () => {
    const { session, editability, first } = placed();
    addBasePoint(session, editability, first.id, "Inlet", pt(0, 0), false);
    const again = addBasePoint(session, editability, inserts(session)[0].id, "INLET", pt(5, 0), false);
    expect(again.ok).toBe(false);
    expect(again.message).toContain("すでにあります");
    expect(addBasePoint(session, editability, inserts(session)[0].id, "inlet", pt(5, 0), true).ok).toBe(true);
    expect(getBlock(session.document, "U")!.basePoints).toEqual([{ name: "Inlet", point: pt(5, 0) }]);
    expect(addBasePoint(session, editability, inserts(session)[0].id, "", pt(5, 0), false).ok).toBe(false);
    expect(renameBasePoint(session, "u", "inlet", "In").ok).toBe(true);
    expect(getBlock(session.document, "U")!.basePoints![0].name).toBe("In");
    expect(renameBasePoint(session, "U", "nope", "x").ok).toBe(false);
    expect(deleteBasePoint(session, "U", "IN").ok).toBe(true);
    expect(getBlock(session.document, "U")!.basePoints).toBeUndefined();
    session.undo();
    expect(getBlock(session.document, "U")!.basePoints![0].name).toBe("In");
    for (let i = 1; i < 64; i++) addBasePoint(session, editability, inserts(session)[0].id, `P${i}`, pt(i, 0), false);
    expect(getBlock(session.document, "U")!.basePoints).toHaveLength(64);
    expect(addBasePoint(session, editability, inserts(session)[0].id, "P64", pt(0, 0), false).message).toContain("64 個まで");
  });

  it("refuses an insert on a locked layer and a figure that is not an insert", () => {
    const { session, editability, first } = placed();
    setLayerLocked(session, "P", true);
    const locked = addBasePoint(session, editability, first.id, "A", pt(0, 0), false);
    expect(locked.ok).toBe(false);
    expect(locked.message).toContain("ロック");
    expect(addBasePoint(session, editability, "n1", "A", pt(0, 0), false).ok).toBe(false);
  });

  it("the points survive BEDIT saving, redefinition by BLOCK, renaming and BLOCKINDEP (the copy keeps them)", () => {
    const { session, editability, first } = placed();
    addBasePoint(session, editability, first.id, "Inlet", pt(0, 0), false);
    redefineBlockContents(session, "U", [line("z", 0)]);
    expect(getBlock(session.document, "U")!.basePoints).toHaveLength(1);
    make(session, editability, ["n1"], "U", pt(0, 0), true);
    expect(getBlock(session.document, "U")!.basePoints).toHaveLength(1);
    renameBlock(session, "U", "V");
    expect(getBlock(session.document, "V")!.basePoints).toHaveLength(1);
    makeIndependent(session, editability, [inserts(session)[0].id]);
    expect(getBlock(session.document, "V_1")!.basePoints).toEqual(getBlock(session.document, "V")!.basePoints);
  });
});

describe("attributes (Phase 20d)", () => {
  const attdef = (id: string, tag: string, defaultValue: string, x = 0, extra: Record<string, unknown> = {}): CadEntity =>
    ({
      id,
      type: "TEXT",
      layer: "W",
      color: "#ff0000",
      position: pt(x, 5),
      text: tag,
      height: 2.5,
      rotation: 0,
      horizontalAlign: "left",
      verticalAlign: "baseline",
      attribute: { prompt: `${tag}?`, defaultValue, ...extra },
    }) as CadEntity;
  const texts = (insert: CadInsert) => flattenInsert(insert).flatMap((e) => (e.type === "TEXT" ? [e.text] : []));

  it("BLOCK takes attribute definitions with the figures; the new insert has the default values and draws them", () => {
    const { session, editability } = setup([line("n0", 0), attdef("n10", "TYPE", "CV"), attdef("n11", "L", "1000", 20)]);
    const result = make(session, editability, ["n0", "n10", "n11"], "Conv");
    expect(result.ok).toBe(true);
    expect(result.message).toContain("属性 2 個");
    const insert = inserts(session)[0];
    expect(insert.attributes).toEqual({ TYPE: "CV", L: "1000" });
    expect(texts(insert)).toEqual(["CV", "1000"]);
  });

  it("BLOCK and BEDIT's save refuse duplicate tags (any case)", () => {
    const { session, editability } = setup([line("n0", 0), attdef("n10", "TYPE", "CV"), attdef("n11", "type", "x")]);
    const refused = make(session, editability, ["n0", "n10", "n11"], "Conv");
    expect(refused.ok).toBe(false);
    expect(refused.message).toContain("重なって");
    make(session, editability, ["n0", "n10"], "Conv");
    const block = getBlock(session.document, "Conv") as CadBlock;
    const saved = redefineBlockContents(session, "Conv", [...block.entities, attdef("n19", "Type", "y")]);
    expect(saved.ok).toBe(false);
    expect(saved.message).toContain("TYPE");
  });

  it("INSERT takes the given values (one undo step); a multi-line value is refused", () => {
    const { session, editability } = setup([line("n0", 0), attdef("n10", "TYPE", "CV"), attdef("n11", "L", "1000", 20)]);
    make(session, editability, ["n0", "n10", "n11"], "Conv");
    expect(insertBlock(session, "Conv", pt(100, 0), 1, 0, STYLE, { type: "BC-2" }).ok).toBe(true);
    const placed = inserts(session)[1];
    expect(placed.attributes).toEqual({ TYPE: "BC-2", L: "1000" });
    expect(insertBlock(session, "Conv", pt(100, 0), 1, 0, STYLE, { TYPE: "a\nb" }).ok).toBe(false);
    session.undo();
    expect(inserts(session)).toHaveLength(1);
  });

  it("EXPLODE turns attributes into texts of the current values (invisible and empty ones are left out, like BURST)", () => {
    const { session, editability } = setup([line("n0", 0), attdef("n10", "TYPE", "CV"), attdef("n11", "SECRET", "s", 10, { invisible: true }), attdef("n12", "NOTE", "", 20)]);
    make(session, editability, ["n0", "n10", "n11", "n12"], "Conv");
    insertBlock(session, "Conv", pt(100, 0), 1, 0, STYLE, { TYPE: "BC-3" });
    const placed = inserts(session)[1];
    expect(explodeInserts(session, editability, [placed.id]).ok).toBe(true);
    const tail = session.document.entities.slice(-2);
    expect(tail.map((e) => e.type)).toEqual(["LINE", "TEXT"]);
    expect(tail[1]).toMatchObject({ text: "BC-3", position: pt(100, 5) });
    expect("attribute" in tail[1]).toBe(false);
  });

  it("redefining (BEDIT's save, BLOCK with the same name) keeps the values of kept tags, gives new tags the default and drops removed tags, on every insert", () => {
    const { session, editability } = setup([line("n0", 0), attdef("n10", "TYPE", "CV"), attdef("n11", "L", "1000", 20)]);
    make(session, editability, ["n0", "n10", "n11"], "Conv");
    insertBlock(session, "Conv", pt(100, 0), 1, 0, STYLE, { TYPE: "BC-4", L: "2000" });
    const block = getBlock(session.document, "Conv") as CadBlock;
    // L を消し、W を足す
    const saved = redefineBlockContents(session, "Conv", [block.entities[0], block.entities[1], attdef("n13", "W", "600", 40)]);
    expect(saved.ok).toBe(true);
    expect(inserts(session).map((insert) => insert.attributes)).toEqual([
      { TYPE: "CV", W: "600" },
      { TYPE: "BC-4", W: "600" },
    ]);
    expect(texts(inserts(session)[1])).toEqual(["BC-4", "600"]);
    session.undo();
    expect(inserts(session)[1].attributes).toEqual({ TYPE: "BC-4", L: "2000" });
    // 名前の変更では、値は変わらない
    renameBlock(session, "Conv", "Conveyor");
    expect(inserts(session)[1].attributes).toEqual({ TYPE: "BC-4", L: "2000" });
  });

  it("COPY and BLOCKINDEP keep the values", () => {
    const { session, editability } = setup([line("n0", 0), attdef("n10", "TYPE", "CV")]);
    make(session, editability, ["n0", "n10"], "Conv");
    insertBlock(session, "Conv", pt(100, 0), 1, 0, STYLE, { TYPE: "BC-5" });
    const placed = inserts(session)[1];
    copyEntities(session, editability, [placed.id], [translationMatrix(0, 50)], "複写");
    expect(inserts(session)[2].attributes).toEqual({ TYPE: "BC-5" });
    makeIndependent(session, editability, [placed.id]);
    expect(inserts(session)[1]).toMatchObject({ attributes: { TYPE: "BC-5" } });
    expect(inserts(session)[1].block.name).toBe("Conv_1");
  });
});
