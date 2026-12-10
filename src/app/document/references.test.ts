// 外部参照(Phase 23a)の編集: 置く・外す・表示とロック、履歴の確かめ、ブロック・複写・編集可否・表示・選択・スナップでの扱い
import { describe, expect, it } from "vitest";
import { createDocument } from "../../core/model";
import type { CadBlock, CadEntity, CadInsert, CadLayer, CadReference, Point2D } from "../../types/cad";
import { BYLAYER_ALL } from "../../core/style/byLayer";
import { expandInsert, isXref } from "../../core/block/blockGeometry";
import { distanceFromEntity, isEntityFullyInsideBox, isEntityTouchingBox } from "../../core/selection/Selection";
import { flattenVisibleEntitiesNear, LEAF_FILTER_THRESHOLD } from "../../core/snap/insertLeaves";
import { createEditability, withLockedLayers } from "./editability";
import { DocumentSession } from "./documentSession";
import { attachReference, detachReference, referenceRows, setXrefState } from "./references";
import { createBlock, explodeInserts, insertBlock, makeIndependent, takenBlockNames } from "./blocks";
import type { InsertStyle } from "./blocks";
import { copyToClipboard } from "./clipboard";
import { createGroup } from "./grouping";
import { setLayerLocked } from "./layering";

const pt = (x: number, y: number): Point2D => ({ x, y });
const LAYERS: CadLayer[] = [
  { name: "0", color: "#ffffff", visible: true },
  { name: "P", color: "#00ff00", visible: true },
];
const STYLE: InsertStyle = { layer: "P", color: "#00ff00", byLayer: BYLAYER_ALL };
const line = (id: string, x: number, layer = "0", extra: Partial<CadEntity> = {}): CadEntity =>
  ({ id, type: "LINE", layer, color: "#ffffff", start: pt(x, 0), end: pt(x + 10, 0), ...extra }) as CadEntity;

/** 外部参照の定義(中身: レイヤー A の線 2 本。A は図面に無いレイヤー) */
function makeReference(name = "plan", fileName = "plan.dxf", fingerprint = "f1", leaves: CadEntity[] = [line("e0", 0, "A", { color: "#ff0000", byLayer: BYLAYER_ALL }), line("e1", 100, "A", { color: "#ff0000" })]): CadReference {
  const block: CadBlock = { name, basePoint: pt(0, 0), entities: leaves };
  return { name, fileName, fromDwg: false, bytes: new Uint8Array([1, 2, 3]), fingerprint, block, layers: [{ name: "A", color: "#ff0000", visible: true }] };
}

function setup(entities: CadEntity[] = [line("n0", 0), line("n1", 20)]) {
  const session = new DocumentSession(createDocument({ layers: LAYERS, entities }));
  return { session, editability: withLockedLayers(createEditability(null), () => session.document) };
}
const xrefs = (session: DocumentSession) => session.document.entities.filter(isXref);
const attach = (session: DocumentSession, reference: CadReference, position = pt(1000, 0), scale = 1, rotation = 0) => attachReference(session, { reference, position, scale, rotation, style: STYLE });

describe("XATTACH (attachReference)", () => {
  it("adds the definition to the reference table and one placement (one undo step); undo removes both", () => {
    const { session } = setup();
    const reference = makeReference();
    const outcome = attach(session, reference, pt(1000, 50), 2, Math.PI / 2);
    expect(outcome).toEqual({ ok: true, message: "外部参照「plan」を置きました(2 個の図形)" });
    expect(session.document.references).toEqual([reference]);
    const [placed] = xrefs(session);
    expect(placed).toMatchObject({ layer: "P", position: { x: 1000, y: 50 }, scale: 2, rotation: Math.PI / 2, xref: { hidden: false, locked: false } });
    expect(placed.block).toBe(reference.block);
    expect(session.document.blocks).toEqual([]);
    expect(session.nextUndoLabel).toBe("外部参照「plan」を置く");
    session.undo();
    expect(session.document.references).toEqual([]);
    expect(xrefs(session)).toEqual([]);
    session.redo();
    expect(xrefs(session)[0].block).toBe(session.document.references[0].block);
  });

  it("the same file again (same name of file and same mark) shares the definition", () => {
    const { session } = setup();
    attach(session, makeReference());
    const again = attach(session, makeReference("plan_1"), pt(2000, 0));
    expect(again.ok && again.message).toContain("中身を共有します");
    expect(session.document.references.map((reference) => reference.name)).toEqual(["plan"]);
    const placed = xrefs(session);
    expect(placed).toHaveLength(2);
    expect(placed[1].block).toBe(placed[0].block);
  });

  it("refuses a bad scale, and a name already used by another reference", () => {
    const { session } = setup();
    expect(attach(session, makeReference(), pt(0, 0), 0).ok).toBe(false);
    attach(session, makeReference());
    const clash = attach(session, makeReference("plan", "other.dxf", "f2"));
    expect(clash).toEqual({ ok: false, message: "外部参照を置けませんでした: 名前「plan」は、すでに使われています" });
  });

  it("the history refuses a reference named like a block, and a placement whose contents are not in the reference table", () => {
    const { session, editability } = setup();
    createBlock(session, editability, ["n0"], { name: "plan", basePoint: pt(0, 0), category: null, redefine: false, style: STYLE });
    expect(attach(session, makeReference()).ok).toBe(false);
    const reference = makeReference("other");
    const stray: CadInsert = { id: "x", type: "INSERT", layer: "0", color: "#ffffff", block: reference.block, position: pt(0, 0), rotation: 0, scale: 1, xref: { hidden: false, locked: false } };
    expect(session.apply({ label: "t", changes: [{ kind: "add", entity: stray, index: session.document.entities.length }] }).ok).toBe(false);
    expect(takenBlockNames(session.document).map((item) => item.name)).toEqual(["plan"]);
  });
});

describe("XDETACH and the panel", () => {
  it("removes every placement, takes them out of groups, and removes the definition (one undo step)", () => {
    const { session, editability } = setup();
    attach(session, makeReference());
    attach(session, makeReference(), pt(2000, 0));
    const [a, b] = xrefs(session).map((entity) => entity.id);
    createGroup(session, editability, [a, "n0"], "G");
    createGroup(session, editability, [b], "H");
    expect(referenceRows(session.document).map((row) => [row.reference.name, row.placements.length])).toEqual([["plan", 2]]);
    const outcome = detachReference(session, "PLAN");
    expect(outcome).toEqual({ ok: true, message: "外部参照「plan」を外しました(置いた 2 個を取り除きました)" });
    expect(session.document.references).toEqual([]);
    expect(xrefs(session)).toEqual([]);
    expect(session.document.groups).toEqual([{ name: "G", ids: ["n0"] }]);
    session.undo();
    expect(xrefs(session)).toHaveLength(2);
    expect(session.document.groups.map((group) => group.name)).toEqual(["G", "H"]);
    expect(detachReference(session, "none").ok).toBe(false);
  });

  it("a hidden or locked reference can be detached; a placement on a locked layer stops the detach (nothing changes)", () => {
    const { session } = setup();
    attach(session, makeReference());
    const [placed] = xrefs(session);
    setXrefState(session, [placed.id], { hidden: true, locked: true });
    setLayerLocked(session, "P", true);
    expect(detachReference(session, "plan")).toEqual({ ok: false, message: "外部参照「plan」を外せませんでした: レイヤー「P」はロックされています(置いた参照があります)" });
    expect(xrefs(session)).toHaveLength(1);
    setLayerLocked(session, "P", false);
    expect(detachReference(session, "plan").ok).toBe(true);
    expect(session.document.references).toEqual([]);
  });

  it("hide / lock are one undo step each; a placement on a locked layer is not changed", () => {
    const { session } = setup();
    attach(session, makeReference());
    const [placed] = xrefs(session);
    expect(setXrefState(session, [placed.id], { hidden: true })).toEqual({ ok: true, message: "外部参照 1 個を非表示にしました" });
    expect(xrefs(session)[0].xref).toEqual({ hidden: true, locked: false });
    expect(setXrefState(session, [placed.id], { hidden: true })).toEqual({ ok: false, message: "変更がありません" });
    setXrefState(session, [placed.id], { locked: true });
    expect(xrefs(session)[0].xref).toEqual({ hidden: true, locked: true });
    session.undo();
    expect(xrefs(session)[0].xref).toEqual({ hidden: true, locked: false });
    setLayerLocked(session, "P", true);
    expect(setXrefState(session, [placed.id], { hidden: false })).toEqual({ ok: false, message: "レイヤー「P」はロックされています" });
  });
});

describe("what a reference is not (block commands, copy, editing)", () => {
  it("BLOCK / EXPLODE / BLOCKINDEP do not take references; copy leaves them out", () => {
    const { session, editability } = setup();
    attach(session, makeReference());
    const [placed] = xrefs(session);
    expect(createBlock(session, editability, [placed.id, "n0"], { name: "B", basePoint: pt(0, 0), category: null, redefine: false, style: STYLE }).ok).toBe(false);
    const exploded = explodeInserts(session, editability, [placed.id]);
    expect(exploded.ok).toBe(false);
    expect(xrefs(session)).toHaveLength(1);
    expect(makeIndependent(session, editability, [placed.id]).ok).toBe(false);
    const copied = copyToClipboard(session.document, editability, [placed.id, "n0"], null);
    expect(copied.ok).toBe(true);
    if (copied.ok) {
      expect(copied.clipboard.entities.map((entity) => entity.id)).toEqual(["n0"]);
      expect(copied.message).toContain("外部参照 1 個は写せないため除きました");
    }
  });

  it("a hidden or locked reference cannot be edited (with the reason); a visible, unlocked one can", () => {
    const { session, editability } = setup();
    attach(session, makeReference());
    const [placed] = xrefs(session);
    expect(editability.reasonFor(placed.id)).toBeNull();
    setXrefState(session, [placed.id], { locked: true });
    expect(editability.reasonFor(placed.id)).toBe("外部参照「plan」はロックされています");
    setXrefState(session, [placed.id], { locked: false, hidden: true });
    expect(editability.reasonFor(placed.id)).toBe("外部参照「plan」は非表示です");
  });

  it("an ordinary block insert is not affected (INSERT still works next to references)", () => {
    const { session, editability } = setup();
    createBlock(session, editability, ["n0"], { name: "B", basePoint: pt(0, 0), category: null, redefine: false, style: STYLE });
    attach(session, makeReference());
    expect(insertBlock(session, "B", pt(5, 5), 1, 0, STYLE).ok).toBe(true);
  });
});

describe("drawing, picking and snapping a reference", () => {
  const placedReference = (extra: Partial<CadInsert> = {}): CadInsert & CadEntity => ({
    id: "x",
    type: "INSERT",
    layer: "P",
    color: "#00ff00",
    byLayer: BYLAYER_ALL,
    block: makeReference().block,
    position: pt(1000, 0),
    rotation: 0,
    scale: 1,
    xref: { hidden: false, locked: false },
    ...extra,
  }) as CadInsert & CadEntity;

  it("the contents are drawn on the placement's layer, with the colors read from the referenced file (not by layer)", () => {
    const leaves = expandInsert(placedReference());
    expect(leaves.map((leaf) => [leaf.layer, leaf.color, leaf.byLayer])).toEqual([
      ["P", "#ff0000", undefined],
      ["P", "#ff0000", undefined],
    ]);
    expect(leaves[0]).toMatchObject({ start: pt(1000, 0), end: pt(1010, 0) });
  });

  it("a hidden reference has no contents: it is never picked, touched or inside a window", () => {
    const hidden = placedReference({ xref: { hidden: true, locked: false } });
    expect(expandInsert(hidden)).toEqual([]);
    expect(distanceFromEntity(hidden, pt(1005, 0))).toBe(Infinity);
    expect(isEntityTouchingBox(hidden, { min: pt(-1e6, -1e6), max: pt(1e6, 1e6) })).toBe(false);
    expect(isEntityFullyInsideBox(hidden, { min: pt(-1e6, -1e6), max: pt(1e6, 1e6) })).toBe(false);
    expect(distanceFromEntity(placedReference(), pt(1005, 0))).toBe(0);
  });

  it("snapping near a large reference only looks at the leaves near the cursor", () => {
    const leaves = Array.from({ length: LEAF_FILTER_THRESHOLD + 10 }, (_, i) => line(`e${i}`, i * 100, "A"));
    const big = placedReference({ block: makeReference("big", "big.dxf", "f9", leaves).block, position: pt(0, 0) });
    const near = flattenVisibleEntitiesNear([big], new Set(["P"]), { minX: 195, minY: -5, maxX: 305, maxY: 5 });
    // 枠 (195〜305) に掛かる線は、200〜210 と 300〜310 の2本。遠くの線は来ない
    const starts = near.map((leaf) => (leaf.type === "LINE" ? leaf.start.x : NaN));
    expect(starts).toEqual(expect.arrayContaining([200, 300]));
    expect(starts.every((x) => x >= 100 && x <= 400)).toBe(true);
  });
});
