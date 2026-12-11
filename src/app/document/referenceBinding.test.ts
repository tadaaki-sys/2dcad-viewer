// 外部参照(Phase 23b)の再読み込み(XRELOAD)と取り込み(XBIND の全体・一部)
import { describe, expect, it } from "vitest";
import { createDocument } from "../../core/model";
import type { CadBlock, CadEntity, CadInsert, CadLayer, CadReference, Point2D } from "../../types/cad";
import { BYLAYER_ALL, BYLAYER_COLOR, BYLAYER_LINETYPE, BYLAYER_LINEWEIGHT } from "../../core/style/byLayer";
import { expandInsert, isXref } from "../../core/block/blockGeometry";
import { boundLayerName, bindEntityToLayer, createLayerBinder } from "../../core/reference/referenceRules";
import { DocumentSession } from "./documentSession";
import { attachReference, bindReference, bindReferencePart, detachReference, reloadReference, setXrefState } from "./references";
import { createAppEditing } from "./appEditing";
import { createEditability, withLockedLayers } from "./editability";
import { createBlock, insertBlock } from "./blocks";
import type { InsertStyle } from "./blocks";
import { setLayerLocked } from "./layering";

const pt = (x: number, y: number): Point2D => ({ x, y });
const LAYERS: CadLayer[] = [
  { name: "0", color: "#ffffff", visible: true },
  { name: "P", color: "#00ff00", visible: true },
];
const STYLE: InsertStyle = { layer: "P", color: "#00ff00", byLayer: BYLAYER_ALL };
const line = (id: string, x: number, layer = "0", extra: Partial<CadEntity> = {}): CadEntity =>
  ({ id, type: "LINE", layer, color: "#ffffff", start: pt(x, 0), end: pt(x + 10, 0), ...extra }) as CadEntity;

/** 外部参照の定義(中身: レイヤー A の線 2 本。e0 は ByLayer(色は A と同じ赤)、e1 は青で ByLayer の印あり) */
function makeReference(fingerprint = "f1", leaves: CadEntity[] = [line("e0", 0, "A", { color: "#ff0000", byLayer: BYLAYER_ALL }), line("e1", 100, "A", { color: "#0000ff", byLayer: BYLAYER_ALL })], fileName = "plan.dxf"): CadReference {
  const block: CadBlock = { name: "XREF", basePoint: pt(0, 0), entities: leaves };
  return { name: "XREF", fileName, fromDwg: false, bytes: new TextEncoder().encode(fingerprint), fingerprint, block, layers: [{ name: "A", color: "#ff0000", visible: true }] };
}

function setup(layers: CadLayer[] = LAYERS) {
  const session = new DocumentSession(createDocument({ layers, entities: [line("n0", 0)] }));
  const reference = { ...makeReference(), name: "plan", block: { ...makeReference().block, name: "plan" } };
  attachReference(session, { reference, position: pt(1000, 0), scale: 2, rotation: 0, style: STYLE });
  attachReference(session, { reference, position: pt(5000, 0), scale: 1, rotation: 0, style: STYLE });
  return { session, reference };
}
const xrefs = (session: DocumentSession) => session.document.entities.filter(isXref);
const inserts = (session: DocumentSession) => session.document.entities.filter((entity): entity is CadInsert => entity.type === "INSERT");

describe("XRELOAD (reloadReference)", () => {
  it("replaces the contents; every placement keeps its place and state and shows the new contents (one undo step)", () => {
    const { session, reference } = setup();
    const [first] = xrefs(session);
    setXrefState(session, [first.id], { locked: true });
    const loaded = makeReference("f2", [line("k0", 0, "A", { color: "#ff0000" }), line("k1", 50, "A"), line("k2", 90, "A")]);
    const outcome = reloadReference(session, "PLAN", loaded);
    expect(outcome).toEqual({ ok: true, message: "外部参照「plan」を再読み込みしました(図形 2 個 → 3 個)" });
    const [definition] = session.document.references;
    expect(definition).toMatchObject({ name: "plan", fingerprint: "f2", fileName: "plan.dxf" });
    expect(definition.block.name).toBe("plan");
    const placed = xrefs(session);
    expect(placed.map((entity) => entity.block === definition.block)).toEqual([true, true]);
    expect(placed.map((entity) => [entity.position.x, entity.scale, entity.xref.locked])).toEqual([
      [1000, 2, true],
      [5000, 1, false],
    ]);
    expect(expandInsert(placed[0])).toHaveLength(3);
    expect(session.nextUndoLabel).toBe("外部参照「plan」を再読み込み");
    session.undo();
    expect(session.document.references[0]).toBe(reference);
    expect(xrefs(session).every((entity) => entity.block === reference.block)).toBe(true);
  });

  it("the same contents are refused (nothing changes); another file name is told; an unknown name is refused", () => {
    const { session } = setup();
    const same = reloadReference(session, "plan", makeReference());
    expect(same).toEqual({ ok: false, message: "外部参照「plan」は、変更がありません(読み込んだファイルの中身が同じです)" });
    expect(session.canUndo && session.nextUndoLabel).not.toBe("外部参照「plan」を再読み込み");
    const renamed = reloadReference(session, "plan", makeReference("f3", undefined, "plan_rev2.dxf"));
    expect(renamed.ok && renamed.message).toContain("ファイルが「plan.dxf」から「plan_rev2.dxf」に変わりました");
    expect(session.document.references[0].fileName).toBe("plan_rev2.dxf");
    expect(reloadReference(session, "none", makeReference("f4")).ok).toBe(false);
  });

  it("a definition that changed while the file was being read is not overwritten (detached and attached again under the same name)", () => {
    const { session, reference } = setup();
    detachReference(session, "plan");
    const other = { ...makeReference("g1"), name: "plan", block: { ...makeReference("g1").block, name: "plan" } };
    attachReference(session, { reference: other, position: pt(0, 0), scale: 1, rotation: 0, style: STYLE });
    const outcome = reloadReference(session, "plan", makeReference("f2"), reference);
    expect(outcome).toEqual({ ok: false, message: "読み込みの間に外部参照「plan」が変わったため、差し替えませんでした" });
    expect(session.document.references[0]).toBe(other);
    // 同じ定義のままなら、差し替える
    expect(reloadReference(session, "plan", makeReference("f2"), other).ok).toBe(true);
  });

  it("a placement on a locked layer does not stop a reload (the placement itself does not move)", () => {
    const { session } = setup();
    setLayerLocked(session, "P", true);
    expect(reloadReference(session, "plan", makeReference("f2")).ok).toBe(true);
  });
});

describe("XBIND whole (bindReference)", () => {
  it("turns the reference into a block of the same name, the placements into its inserts, and adds the plan$0$A layer (one undo step)", () => {
    const { session, reference } = setup();
    const outcome = bindReference(session, "plan");
    expect(outcome).toEqual({ ok: true, message: "外部参照「plan」を、ブロックとして取り込みました(置いた 2 個は、ブロック「plan」の参照になりました。レイヤー 1 個を足しました)" });
    expect(session.document.references).toEqual([]);
    const [block] = session.document.blocks;
    expect(block.name).toBe("plan");
    expect(block.entities.map((entity) => entity.layer)).toEqual(["plan$0$A", "plan$0$A"]);
    expect(session.document.layers.at(-1)).toEqual({ name: "plan$0$A", color: "#ff0000", visible: true });
    const placed = inserts(session);
    expect(placed).toHaveLength(2);
    expect(placed.every((entity) => entity.xref === undefined && entity.block === block)).toBe(true);
    expect(placed.map((entity) => entity.position.x)).toEqual([1000, 5000]);
    expect(session.nextUndoLabel).toBe("外部参照「plan」を取り込む");
    session.undo();
    expect(session.document.references).toEqual([reference]);
    expect(session.document.blocks).toEqual([]);
    expect(session.document.layers.map((layer) => layer.name)).toEqual(["0", "P"]);
    expect(xrefs(session)).toHaveLength(2);
  });

  it("looks the same as before: the colors stay; by-layer marks stay only where the new layer gives the same look", () => {
    const { session } = setup();
    const before = expandInsert(xrefs(session)[0]).map((entity) => entity.color);
    bindReference(session, "plan");
    const [e0, e1] = session.document.blocks[0].entities as Array<CadEntity & { byLayer?: number }>;
    // e0 は、レイヤーの色(赤)と同じなので ByLayer のまま。e1 は青で、レイヤーと違うので、色だけ図形自身のものにする
    expect(e0.byLayer).toBe(BYLAYER_ALL);
    expect(e1.byLayer).toBe(BYLAYER_LINETYPE | BYLAYER_LINEWEIGHT);
    expect(expandInsert(inserts(session)[0]).map((entity) => entity.color)).toEqual(before);
  });

  it("hidden and locked placements become ordinary inserts (told); a placement on a locked layer stops the bind", () => {
    const { session } = setup();
    const [first, second] = xrefs(session);
    setXrefState(session, [first.id], { hidden: true });
    setXrefState(session, [second.id], { locked: true });
    setLayerLocked(session, "P", true);
    const refused = bindReference(session, "plan");
    expect(refused).toEqual({ ok: false, message: "外部参照「plan」を取り込めませんでした: レイヤー「P」はロックされています(置いた参照があります)" });
    expect(session.document.references).toHaveLength(1);
    setLayerLocked(session, "P", false);
    const outcome = bindReference(session, "plan");
    expect(outcome.ok && outcome.message).toContain("非表示だった 1 個も表示されます");
    expect(inserts(session).every((entity) => entity.xref === undefined)).toBe(true);
  });

  it("an existing plan$0$A layer is used as it is (no new layer)", () => {
    const { session } = setup([...LAYERS, { name: "PLAN$0$a", color: "#123456", visible: true }]);
    const outcome = bindReference(session, "plan");
    expect(outcome.ok && outcome.message).not.toContain("レイヤー");
    expect(session.document.layers).toHaveLength(3);
    expect(session.document.blocks[0].entities.map((entity) => entity.layer)).toEqual(["PLAN$0$a", "PLAN$0$a"]);
  });
});

describe("XBIND part (bindReferencePart)", () => {
  // 1つ目の参照は (1000, 0) に尺度 2: e0 は x = 1000〜1020、e1 は x = 1200〜1220
  it("window takes only contents fully inside; they are placed as shown, on plan$0$A, and the reference stays (one undo step)", () => {
    const { session } = setup();
    const [first] = xrefs(session);
    const outcome = bindReferencePart(session, { id: first.id, box: { min: pt(990, -5), max: pt(1210, 5) }, mode: "window" });
    expect(outcome.ok && outcome.message).toBe("外部参照「plan」から、図形 1 個を取り込みました。レイヤー 1 個を足しました");
    const added = session.document.entities.filter((entity) => outcome.ids?.includes(entity.id));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ type: "LINE", layer: "plan$0$A", color: "#ff0000", start: { x: 1000, y: 0 }, end: { x: 1020, y: 0 } });
    expect(session.document.references).toHaveLength(1);
    expect(xrefs(session)).toHaveLength(2);
    expect(session.nextUndoLabel).toBe("外部参照「plan」の一部を取り込む");
    session.undo();
    expect(session.document.entities).toHaveLength(3);
    expect(session.document.layers).toHaveLength(2);
  });

  it("crossing takes contents that touch; a second part reuses the layer", () => {
    const { session } = setup();
    const [first] = xrefs(session);
    const crossing = bindReferencePart(session, { id: first.id, box: { min: pt(1010, -5), max: pt(1210, 5) }, mode: "crossing" });
    expect(crossing.ids).toHaveLength(2);
    const again = bindReferencePart(session, { id: first.id, box: { min: pt(1010, -5), max: pt(1015, 5) }, mode: "crossing" });
    expect(again.ok && again.message).toBe("外部参照「plan」から、図形 1 個を取り込みました");
    expect(session.document.layers).toHaveLength(3);
  });

  it("a locked reference can give contents; a hidden one, an empty box, a non-reference, and a locked target layer are refused", () => {
    const { session } = setup();
    const [first, second] = xrefs(session);
    setXrefState(session, [first.id], { locked: true });
    const box = { min: pt(990, -5), max: pt(1230, 5) };
    expect(bindReferencePart(session, { id: first.id, box, mode: "window" }).ok).toBe(true);
    setXrefState(session, [second.id], { hidden: true });
    expect(bindReferencePart(session, { id: second.id, box: { min: pt(4990, -5), max: pt(5200, 5) }, mode: "window" }).message).toContain("非表示");
    expect(bindReferencePart(session, { id: first.id, box: { min: pt(0, 500), max: pt(10, 510) }, mode: "crossing" }).message).toBe("範囲に、取り込める図形がありません");
    expect(bindReferencePart(session, { id: "n0", box, mode: "window" }).message).toBe("外部参照ではありません");
    setLayerLocked(session, "plan$0$A", true);
    expect(bindReferencePart(session, { id: first.id, box, mode: "window" }).message).toContain("レイヤー「plan$0$A」はロックされています");
  });
});

describe("pointing at a reference for XBIND part", () => {
  it("a block insert on top does not hide the reference below; a locked reference can be pointed at", () => {
    const { session } = setup();
    const editability = withLockedLayers(createEditability(null), () => session.document);
    // (1000,0)〜(1020,0) の参照の線の上に、同じ形のブロックの参照を重ねる
    createBlock(session, editability, ["n0"], { name: "B", basePoint: pt(0, 0), category: null, redefine: false, style: STYLE });
    expect(insertBlock(session, "B", pt(1000, 0), 1, 0, STYLE).ok).toBe(true);
    const [first] = xrefs(session);
    setXrefState(session, [first.id], { locked: true });
    const app = createAppEditing({
      ready: true,
      getSession: () => session,
      getEditability: () => editability,
      getSelection: () => [],
      getVisibleLayerNames: () => new Set(["0", "P"]),
      getPickTolerance: () => 1,
      takePendingGrip: () => null,
    });
    expect(app.pickEntity(pt(1005, 0), "外部参照の一部の取り込み", "xref")).toEqual({ ok: true, id: first.id });
    // 何でも指せる指し方(reference)なら、上のブロックの参照が先に当たる(xref の指し方は、それを飛ばす)
    expect(app.pickEntity(pt(1005, 0), "確かめ", "reference")).not.toEqual({ ok: true, id: first.id });
    expect(app.referenceNameOf(first.id)).toBe("plan");
    // ブロックの参照だけの所では、外部参照ではないと断る
    expect(app.pickEntity(pt(5, 0), "外部参照の一部の取り込み", "xref")).toMatchObject({ ok: false });
  });
});

describe("the layer binder (shared with DXF export)", () => {
  it("names layers like AutoCAD, copies color and line weight, and a line type only when the drawing knows it", () => {
    const reference = { name: "R", layers: [{ name: "A", color: "#ff0000", visible: false, lineType: "DASHED", lineWeight: 50 }, { name: "B", color: "#00ff00", visible: true, lineType: "Mine" }] };
    const binder = createLayerBinder(reference, LAYERS, new Set(["CONTINUOUS", "DASHED"]));
    expect(boundLayerName("R", "A")).toBe("R$0$A");
    expect(binder.layerFor("A")).toEqual({ name: "R$0$A", color: "#ff0000", visible: true, lineType: "DASHED", lineWeight: 50 });
    expect(binder.layerFor("B")).toEqual({ name: "R$0$B", color: "#00ff00", visible: true });
    expect(binder.layerFor("A")).toBe(binder.layerFor("A"));
    // 参照したファイルに無いレイヤー(念のため)は、白
    expect(binder.layerFor("?").color).toBe("#ffffff");
    expect(binder.added.map((layer) => layer.name)).toEqual(["R$0$A", "R$0$B", "R$0$?"]);
  });

  it("bindEntityToLayer keeps a by-layer mark only when the layer surely gives the same look (a dashed line type is kept on the entity)", () => {
    const layer: CadLayer = { name: "L", color: "#FF0000", visible: true, lineType: "DASHED", lineWeight: 50 };
    // 同じ名前の破線でも、図面の線の並びと違うことがあるので、線種は図形自身のものにする
    const dashed = line("a", 0, "A", { color: "#ff0000", byLayer: BYLAYER_ALL, lineDash: { key: "dashed", name: "dashed", pattern: [1, 1] }, lineWeight: 50 } as Partial<CadEntity>);
    expect(bindEntityToLayer(dashed, layer)).toMatchObject({ layer: "L", byLayer: BYLAYER_COLOR | BYLAYER_LINEWEIGHT, lineDash: { name: "dashed" } });
    const solidLayer: CadLayer = { name: "S", color: "#ff0000", visible: true, lineType: "Continuous", lineWeight: 50 };
    const solid = line("s", 0, "A", { color: "#ff0000", byLayer: BYLAYER_ALL, lineWeight: 50 } as Partial<CadEntity>);
    expect(bindEntityToLayer(solid, solidLayer)).toMatchObject({ byLayer: BYLAYER_ALL });
    const differs = line("b", 0, "A", { color: "#00ff00", byLayer: BYLAYER_ALL });
    expect((bindEntityToLayer(differs, layer) as { byLayer?: number }).byLayer).toBeUndefined();
    const colorOnly = line("c", 0, "A", { color: "#ff0000", byLayer: BYLAYER_COLOR });
    expect((bindEntityToLayer(colorOnly, layer) as { byLayer?: number }).byLayer).toBe(BYLAYER_COLOR);
  });
});
