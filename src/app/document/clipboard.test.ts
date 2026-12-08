// クリップボード(Phase 20c): 写す(編集できる図形・基点・定義とレイヤーの設定)、貼り付ける(同じ図面・別の図面・ブロックとして)。
import { describe, expect, it } from "vitest";
import { createDocument, getBlock } from "../../core/model";
import type { CadDocument } from "../../core/model";
import type { CadBlock, CadEntity, CadInsert, CadLayer, Point2D } from "../../types/cad";
import { BYLAYER_ALL } from "../../core/style/byLayer";
import { clipboardAnchorsOf, copyToClipboard, findClipboardAnchor, pasteBlockName, pasteClipboard, resolvedClipboard } from "./clipboard";
import { createAppEditing } from "./appEditing";
import type { Clipboard, PasteOptions } from "./clipboard";
import { createEditability, withLockedLayers } from "./editability";
import { DocumentSession } from "./documentSession";
import type { InsertStyle } from "./blocks";

const pt = (x: number, y: number): Point2D => ({ x, y });
const STYLE: InsertStyle = { layer: "0", color: "#ffffff", byLayer: BYLAYER_ALL };
const LAYERS: CadLayer[] = [
  { name: "0", color: "#ffffff", visible: true },
  { name: "Frame", color: "#ff0000", visible: true },
  { name: "Lock", color: "#00ff00", visible: true, locked: true },
];
const line = (id: string, x: number, layer = "0"): CadEntity => ({ id, type: "LINE", layer, color: "#ffffff", start: pt(x, 0), end: pt(x + 10, 5) }) as CadEntity;

function motor(): CadBlock {
  return { name: "Motor", basePoint: pt(0, 0), basePoints: [{ name: "Shaft", point: pt(5, 0) }], entities: [{ id: "c", type: "CIRCLE", layer: "Frame", color: "#ff0000", byLayer: BYLAYER_ALL, center: pt(0, 0), radius: 5 } as CadEntity] };
}
const insertOf = (id: string, block: CadBlock, x: number): CadEntity => ({ id, type: "INSERT", layer: "0", color: "#ffffff", block, position: pt(x, 100), rotation: 0, scale: 1 }) as CadEntity;

/** 元の図面: 線 n1(レイヤー 0)・Motor の参照 n2・ロックしたレイヤーの線 n3 */
function sourceSession() {
  const block = motor();
  const session = new DocumentSession(createDocument({ layers: LAYERS, entities: [line("n1", 0), insertOf("n2", block, 50), line("n3", 0, "Lock")], blocks: [block] }));
  const editability = withLockedLayers(createEditability(null), () => session.document);
  return { session, editability, block };
}
function copyAll(): Clipboard {
  const { session, editability } = sourceSession();
  const copied = copyToClipboard(session.document, editability, ["n2", "n1", "n3"], null);
  if (!copied.ok) throw new Error(copied.message);
  return copied.clipboard;
}
const options = (offset: Point2D, extra: Partial<PasteOptions> = {}): PasteOptions => ({ offset, asBlock: false, allowTableChanges: true, style: STYLE, ...extra });
const inserts = (document: CadDocument) => document.entities.filter((e): e is CadInsert & CadEntity => e.type === "INSERT");

describe("copyToClipboard", () => {
  it("copies the editable figures in drawing order, the lower-left of their range as the base, the layers and blocks they use; the drawing is not changed", () => {
    const { session, editability } = sourceSession();
    const before = session.document;
    const copied = copyToClipboard(session.document, editability, ["n2", "n1", "n3"], null);
    expect(copied.ok).toBe(true);
    if (!copied.ok) return;
    expect(copied.clipboard.entities.map((e) => e.id)).toEqual(["n1", "n2"]);
    expect(copied.message).toContain("2個の図形をクリップボードに写しました(基点 0, 0)");
    expect(copied.message).toContain("編集できない図形 1 個は除きました");
    expect(copied.clipboard.source.layers.map((layer) => layer.name)).toEqual(["0", "Frame"]);
    expect(copied.clipboard.anchors).toEqual([{ label: "Shaft", point: pt(55, 100) }]);
    expect(session.document).toBe(before);
  });

  it("COPYBASE uses the given base; nothing editable is refused", () => {
    const { session, editability } = sourceSession();
    const copied = copyToClipboard(session.document, editability, ["n1"], pt(1, 2));
    expect(copied.ok && copied.clipboard.basePoint).toEqual(pt(1, 2));
    expect(copyToClipboard(session.document, editability, ["n3"], null)).toMatchObject({ ok: false, message: expect.stringContaining("写せる図形がありません") });
  });

  it("the clipboard is a snapshot: later edits to the drawing do not change it", () => {
    const { session, editability } = sourceSession();
    const copied = copyToClipboard(session.document, editability, ["n1"], null);
    if (!copied.ok) throw new Error();
    session.apply({ label: "x", changes: [{ kind: "remove", entity: session.document.entities[0], index: 0 }] });
    expect(copied.clipboard.entities[0]).toEqual(line("n1", 0));
  });
});

describe("clipboardAnchorsOf", () => {
  it("names a point by itself when unique, by block.point when names clash, and adds #n for two inserts of the same block", () => {
    const pump: CadBlock = { name: "Pump", basePoint: pt(0, 0), basePoints: [{ name: "Shaft", point: pt(1, 0) }, { name: "Inlet", point: pt(0, 1) }], entities: [] };
    const m = motor();
    const anchors = clipboardAnchorsOf([insertOf("a", m, 0), insertOf("b", pump, 10), insertOf("c", m, 20)]);
    expect(anchors.map((anchor) => anchor.label)).toEqual(["Motor.Shaft#1", "Pump.Shaft", "Inlet", "Motor.Shaft#2"]);
    expect(findClipboardAnchor(anchors, " motor.shaft#2 ")?.point).toEqual(pt(25, 100));
  });
});

describe("pasteClipboard", () => {
  it("pastes into the same drawing, moved by the offset, as new figures (new IDs, no source link): one undo step", () => {
    const { session } = sourceSession();
    const clipboard = copyAll();
    const before = session.document;
    const result = pasteClipboard(session, clipboard, options(pt(0, 200)));
    expect(result).toMatchObject({ ok: true, message: expect.stringContaining("2個の図形を貼り付けました") });
    // 同じ図面なので、Motor は図面の定義を使う(新しい定義・レイヤーは作らない)
    expect(session.document.blocks).toEqual(before.blocks);
    expect(session.document.layers).toEqual(before.layers);
    const pasted = session.document.entities.slice(3);
    expect(pasted.map((e) => e.type)).toEqual(["LINE", "INSERT"]);
    expect(pasted.every((e) => /^n\d+$/.test(e.id) && !["n1", "n2", "n3"].includes(e.id))).toBe(true);
    expect(pasted[0].type === "LINE" && pasted[0].start).toEqual(pt(0, 200));
    expect(pasted[1].type === "INSERT" && pasted[1].block).toBe(getBlock(session.document, "Motor"));
    session.undo();
    expect(session.document.entities).toEqual(before.entities);
  });

  it("pastes into another drawing: the missing block and layer are created; one undo step removes them all", () => {
    const clipboard = copyAll();
    const target = new DocumentSession(createDocument({ layers: [LAYERS[0]], entities: [], blocks: [] }));
    const before = target.document;
    const result = pasteClipboard(target, clipboard, options(pt(0, 0)));
    expect(result.ok).toBe(true);
    expect(result.message).toContain("レイヤー「Frame」を作りました");
    expect(target.document.blocks.map((block) => block.name)).toEqual(["Motor"]);
    expect(inserts(target.document)[0].block).toBe(getBlock(target.document, "Motor"));
    // 名前付きの基準点も、定義と一緒に来る
    expect(getBlock(target.document, "Motor")?.basePoints).toEqual([{ name: "Shaft", point: pt(5, 0) }]);
    target.undo();
    expect(target.document.blocks).toEqual(before.blocks);
    expect(target.document.layers).toEqual(before.layers);
    expect(target.document.entities).toEqual([]);
  });

  it("a block of the same name in the other drawing is used as it is (not asked, not redefined), and the message says so", () => {
    const clipboard = copyAll();
    const theirs: CadBlock = { name: "MOTOR", basePoint: pt(0, 0), entities: [line("x", 0)] };
    const target = new DocumentSession(createDocument({ layers: LAYERS.slice(0, 2), entities: [], blocks: [theirs] }));
    const result = pasteClipboard(target, clipboard, options(pt(0, 0)));
    expect(result.message).toContain("ブロック「MOTOR」は、図面の定義を使いました");
    expect(target.document.blocks).toEqual([theirs]);
    expect(inserts(target.document)[0].block).toBe(theirs);
  });

  it("during block editing, a paste that would add a layer or a block is refused before touching the drawing; one that needs nothing is allowed", () => {
    const clipboard = copyAll();
    const target = new DocumentSession(createDocument({ layers: [LAYERS[0]], entities: [], blocks: [] }));
    const before = target.document;
    expect(pasteClipboard(target, clipboard, options(pt(0, 0), { allowTableChanges: false }))).toMatchObject({ ok: false, message: expect.stringContaining("ブロック編集中") });
    expect(target.document).toBe(before);
    const { session } = sourceSession();
    expect(pasteClipboard(session, clipboard, options(pt(5, 0), { allowTableChanges: false })).ok).toBe(true);
  });

  it("PASTEBLOCK makes a new block (A$C1, then A$C2) of the copied figures at their copied coordinates, with the base as its base point, and places one insert", () => {
    const { session } = sourceSession();
    const clipboard = copyAll();
    expect(pasteBlockName(session.document)).toBe("A$C1");
    const result = pasteClipboard(session, clipboard, options(pt(100, 0), { asBlock: true }));
    expect(result).toMatchObject({ ok: true, message: expect.stringContaining("ブロック「A$C1」の参照として貼り付けました") });
    const block = getBlock(session.document, "A$C1") as CadBlock;
    expect(block.basePoint).toEqual(pt(0, 0));
    expect(block.entities.map((e) => e.type)).toEqual(["LINE", "INSERT"]);
    expect(block.entities[0].type === "LINE" && block.entities[0].start).toEqual(pt(0, 0));
    const placed = inserts(session.document).at(-1) as CadInsert;
    expect(placed.block).toBe(block);
    expect(placed.position).toEqual(pt(100, 0));
    expect(pasteBlockName(session.document)).toBe("A$C2");
    session.undo();
    expect(getBlock(session.document, "A$C1")).toBeUndefined();
  });

  it("tells when pasted figures land on a hidden or locked layer of the other drawing", () => {
    const clipboard = copyAll();
    const target = new DocumentSession(createDocument({ layers: [LAYERS[0], { name: "FRAME", color: "#0000ff", visible: false }], entities: [], blocks: [] }));
    const result = pasteClipboard(target, clipboard, options(pt(0, 0)));
    // 線はレイヤー 0、参照もレイヤー 0(中身の円は FRAME だが、参照そのものは 0 なので知らせない)
    expect(result.message).not.toContain("非表示");
    const lineOnly = { ...clipboard, entities: [{ ...clipboard.entities[0], layer: "Frame" } as CadEntity] };
    const second = pasteClipboard(target, lineOnly, options(pt(0, 0)));
    expect(second.message).toContain("レイヤー「FRAME」は非表示のため");
  });

  it("refuses a non-finite offset", () => {
    const { session } = sourceSession();
    const before = session.document;
    expect(pasteClipboard(session, copyAll(), options(pt(Number.NaN, 0))).ok).toBe(false);
    expect(session.document).toBe(before);
  });
});

describe("Codex review fixes (Phase 20c)", () => {
  it("PASTEBLOCK does not take the name of a block the same paste imports (the copied figures use A$C1 of another drawing)", () => {
    // 元の図面: A$C1(線1本)の参照を写す。貼り付け先には A$C1 が無い
    const inner: CadBlock = { name: "A$C1", basePoint: pt(0, 0), entities: [line("i", 0)] };
    const source = new DocumentSession(createDocument({ layers: [LAYERS[0]], entities: [insertOf("n1", inner, 0)], blocks: [inner] }));
    const copied = copyToClipboard(source.document, createEditability(null), ["n1"], null);
    if (!copied.ok) throw new Error(copied.message);
    const target = new DocumentSession(createDocument({ layers: [LAYERS[0]], entities: [], blocks: [] }));
    const result = pasteClipboard(target, copied.clipboard, options(pt(0, 0), { asBlock: true }));
    expect(result).toMatchObject({ ok: true, message: expect.stringContaining("ブロック「A$C2」の参照として") });
    expect(target.document.blocks.map((block) => block.name)).toEqual(["A$C1", "A$C2"]);
    const outer = getBlock(target.document, "A$C2") as CadBlock;
    expect(outer.entities[0].type === "INSERT" && outer.entities[0].block).toBe(getBlock(target.document, "A$C1"));
  });

  it("B's points and the preview follow the target drawing's definition of the same name (where the pasted insert will point)", () => {
    const clipboard = copyAll();
    // 貼り付け先の Motor: 形は線、Shaft は (9, 0)
    const theirs: CadBlock = { name: "Motor", basePoint: pt(0, 0), basePoints: [{ name: "Shaft", point: pt(9, 0) }], entities: [line("x", 0)] };
    const document = createDocument({ layers: LAYERS.slice(0, 2), entities: [], blocks: [theirs] });
    expect(resolvedClipboard(document, clipboard).anchors).toEqual([{ label: "Shaft", point: pt(59, 100) }]);
    // 点を消した定義なら、選べる点は無い
    const bare = createDocument({ layers: LAYERS.slice(0, 2), entities: [], blocks: [{ ...theirs, basePoints: undefined }] });
    expect(resolvedClipboard(bare, clipboard).anchors).toEqual([]);
    // 図面が無ければ(念のため)、写したときのもの
    expect(resolvedClipboard(null, clipboard).anchors).toEqual(clipboard.anchors);
    // 仕様41: 貼り付け先の Shaft を (300, 300) に合わせて貼り付けると、参照の Shaft が (300, 300) に来る
    const target = new DocumentSession(document);
    const app = createAppEditing({
      ready: true,
      getSession: () => target,
      getEditability: () => createEditability(null),
      getSelection: () => [],
      getVisibleLayerNames: () => new Set(["0", "Frame"]),
      getPickTolerance: () => 1,
      takePendingGrip: () => null,
      getClipboard: () => clipboard,
    });
    const info = app.clipboardInfo();
    expect(info?.anchors).toEqual([{ label: "Shaft", point: pt(59, 100) }]);
    // 仮表示は、図面の Motor(線)で描く: 元の Motor の円は出ない
    const shapes = app.createClipboardPreview()(pt(0, 0));
    expect(shapes.some((shape) => shape.kind === "circle")).toBe(false);
    const anchor = info!.anchors[0].point;
    pasteClipboard(target, clipboard, options(pt(300 - anchor.x, 300 - anchor.y)));
    const placed = inserts(target.document)[0];
    expect(placed.block).toBe(theirs);
    expect({ x: placed.position.x + 9, y: placed.position.y }).toEqual(pt(300, 300));
  });
});

describe("attributes in the clipboard (Phase 20d)", () => {
  const attdef = (id: string, tag: string, defaultValue: string): CadEntity =>
    ({ id, type: "TEXT", layer: "0", color: "#ffffff", position: pt(0, 0), text: tag, height: 2.5, rotation: 0, horizontalAlign: "left", verticalAlign: "baseline", attribute: { prompt: tag, defaultValue } }) as CadEntity;
  const tagged = (defs: CadEntity[]): CadBlock => ({ name: "Tag", basePoint: pt(0, 0), entities: [line("l", 0), ...defs] });

  it("the values come along; pasted into a drawing whose same-name block has other definitions, they are put in step with the drawing's block", () => {
    const sourceBlock = tagged([attdef("a", "MODEL", "M"), attdef("b", "OLD", "o")]);
    const source = new DocumentSession(
      createDocument({ layers: LAYERS, entities: [{ ...insertOf("n1", sourceBlock, 0), attributes: { MODEL: "BC-7", OLD: "x" } } as CadEntity], blocks: [sourceBlock] }),
    );
    const copied = copyToClipboard(source.document, createEditability(null), ["n1"], null);
    if (!copied.ok) throw new Error(copied.message);
    // 同じ図面: そのまま
    expect(pasteClipboard(source, copied.clipboard, options(pt(10, 0))).ok).toBe(true);
    expect(inserts(source.document)[1].attributes).toEqual({ MODEL: "BC-7", OLD: "x" });
    // 別の図面の Tag には、MODEL と NEW がある: MODEL は残り、NEW は既定値、OLD は外れる
    const targetBlock = tagged([attdef("c", "MODEL", "M"), attdef("d", "NEW", "n")]);
    const target = new DocumentSession(createDocument({ layers: LAYERS, entities: [], blocks: [targetBlock] }));
    expect(pasteClipboard(target, copied.clipboard, options(pt(0, 0))).ok).toBe(true);
    const pasted = inserts(target.document)[0];
    expect(pasted.block).toBe(targetBlock);
    expect(pasted.attributes).toEqual({ MODEL: "BC-7", NEW: "n" });
  });

  it("PASTEBLOCK makes copied attribute definitions the new block's attributes (default values); duplicate tags are refused", () => {
    const session = new DocumentSession(createDocument({ layers: LAYERS, entities: [line("n1", 0), attdef("n2", "MODEL", "M"), attdef("n3", "model", "x")] }));
    const editability = createEditability(null);
    const one = copyToClipboard(session.document, editability, ["n1", "n2"], null);
    if (!one.ok) throw new Error(one.message);
    expect(pasteClipboard(session, one.clipboard, options(pt(0, 0), { asBlock: true })).ok).toBe(true);
    expect(inserts(session.document)[0].attributes).toEqual({ MODEL: "M" });
    const both = copyToClipboard(session.document, editability, ["n2", "n3"], null);
    if (!both.ok) throw new Error(both.message);
    const refused = pasteClipboard(session, both.clipboard, options(pt(0, 0), { asBlock: true }));
    expect(refused.ok).toBe(false);
    expect(refused.message).toContain("重なって");
  });
});
