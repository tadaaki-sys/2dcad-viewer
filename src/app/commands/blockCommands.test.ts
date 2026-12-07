// ブロックのコマンド(Phase 20a): BLOCK・INSERT・EXPLODE・BLOCKINDEP・BEDIT・BCLOSE・BLOCKS
import { describe, expect, it } from "vitest";
import { createAppCommandSession } from "./builtinCommands";
import { IN_BLOCK_EDITOR_MESSAGE } from "./blockCommands";
import { makeContext } from "./testHelpers";
import { NO_EDITING } from "./types";
import type { AppCommandContext, AppEditing } from "./types";

function start(overrides: Partial<AppCommandContext> = {}) {
  const context = makeContext(overrides);
  return createAppCommandSession(() => context);
}

const editing = (selection: string[], extra: Partial<AppEditing> = {}): Partial<AppCommandContext> => ({
  editing: {
    ...NO_EDITING,
    ready: true,
    getSelection: () => selection,
    resolveTargets: (given) => ({ editable: [...given], skipped: 0, reason: null }),
    blockNames: () => ["Conveyor", "Motor"],
    ...extra,
  },
});

describe("BLOCK", () => {
  it("asks for a name, a category and a base point (alias B), then requests the block", () => {
    const s = start(editing(["n1", "n2"]));
    expect(s.submitText("b").active?.expect).toBe("text");
    expect(s.submitText("a/b").messages[0]).toContain("使えません");
    expect(s.submitText("  Unit ").active?.prompt).toContain("分類");
    expect(s.submitText("コンベヤ").active?.prompt).toContain("基準点");
    expect(s.submitPoint({ x: 5, y: 6 }).requests).toEqual([{ type: "createBlock", ids: ["n1", "n2"], name: "Unit", category: "コンベヤ", basePoint: { x: 5, y: 6 }, redefine: false }]);
  });

  it("an existing name asks whether to redefine (Enter = no); Y continues with redefine", () => {
    const no = start(editing(["n1"]));
    no.submitText("block");
    expect(no.submitText("conveyor").active?.prompt).toContain("定義し直しますか");
    const ended = no.submitText("");
    expect(ended.requests).toEqual([]);
    expect(ended.active).toBeNull();
    expect(ended.messages[0]).toContain("作られませんでした");
    const yes = start(editing(["n1"]));
    yes.submitText("block");
    yes.submitText("CONVEYOR");
    yes.submitText("y");
    yes.submitText("");
    expect(yes.submitPoint({ x: 0, y: 0 }).requests).toEqual([{ type: "createBlock", ids: ["n1"], name: "Conveyor", category: null, basePoint: { x: 0, y: 0 }, redefine: true }]);
  });

  it("without a selection it waits for one; it is refused during block editing", () => {
    const s = start(editing([]));
    expect(s.submitText("block").active?.expect).toBe("selection");
    expect(start({ ...editing(["n1"]), blockEditing: "Motor" }).submitText("block").messages).toEqual([IN_BLOCK_EDITOR_MESSAGE]);
  });
});

describe("INSERT", () => {
  it("asks for a name (with the list), a point (previewing the block), a scale (Enter = 1) and a rotation (Enter = 0)", () => {
    const previews: Array<[number, number]> = [];
    const s = start(editing([], { createBlockPreview: () => (_p, scale, rotation) => (previews.push([scale, rotation]), [{ kind: "polyline", points: [], closed: false }]) }));
    expect(s.submitText("i").active?.prompt).toContain("Conveyor・Motor");
    expect(s.submitText("nope").messages[0]).toContain("ありません");
    expect(s.submitText("motor").active?.prompt).toContain("「Motor」の挿入点");
    expect(s.previewAt({ x: 1, y: 1 })).toHaveLength(1);
    expect(s.submitPoint({ x: 10, y: 20 }).active?.prompt).toContain("倍率");
    expect(s.submitText("abc").messages.length).toBeGreaterThan(0);
    expect(s.submitText("0").messages[0]).toContain("倍率は");
    expect(s.submitText("2").active?.prompt).toContain("回転角");
    s.previewAt({ x: 10, y: 30 });
    expect(previews.at(-1)?.[0]).toBe(2);
    expect(previews.at(-1)?.[1]).toBeCloseTo(Math.PI / 2, 12);
    const done = s.submitText("90");
    expect(done.requests).toHaveLength(1);
    expect(done.requests[0]).toMatchObject({ type: "insertBlock", name: "Motor", position: { x: 10, y: 20 }, scale: 2 });
    expect((done.requests[0] as { rotation: number }).rotation).toBeCloseTo(Math.PI / 2, 12);
  });

  it("Enter at the name re-uses the last inserted block; Enter at the scale and rotation means 1 and 0", () => {
    const s = start(editing([]));
    s.submitText("insert");
    s.submitText("Conveyor");
    s.submitPoint({ x: 0, y: 0 });
    s.submitText("");
    s.submitText("");
    const again = start(editing([]));
    expect(again.submitText("insert").active?.prompt).toContain("Enter = 「Conveyor」");
    again.submitText("");
    again.submitPoint({ x: 3, y: 4 });
    again.submitText("");
    expect(again.submitText("").requests).toEqual([{ type: "insertBlock", name: "Conveyor", position: { x: 3, y: 4 }, scale: 1, rotation: 0 }]);
  });

  it("needs blocks and a drawable layer", () => {
    expect(start(editing([], { blockNames: () => [] })).submitText("insert").messages[0]).toContain("BLOCK");
    expect(start({ ...editing([]), drawTarget: { ok: false, reason: "描けません" } }).submitText("insert").messages).toEqual(["描けません"]);
  });
});

describe("EXPLODE / BLOCKINDEP / BEDIT / BCLOSE / BLOCKS", () => {
  it("EXPLODE (X) and BLOCKINDEP request for the selection", () => {
    expect(start(editing(["n1"])).submitText("x").requests).toEqual([{ type: "explodeInserts", ids: ["n1"] }]);
    expect(start(editing(["n1"])).submitText("blockindep").requests).toEqual([{ type: "makeIndependent", ids: ["n1"] }]);
    expect(start({ ...editing(["n1"]), blockEditing: "Motor" }).submitText("blockindep").messages).toEqual([IN_BLOCK_EDITOR_MESSAGE]);
  });

  it("BEDIT (BE) defaults to the block of the selected insert; BCLOSE asks to save (Enter = save) or discard", () => {
    const s = start(editing(["n1"], { blockNameOf: (id) => (id === "n1" ? "Motor" : null) }));
    expect(s.submitText("be").active?.prompt).toContain("Enter = 「Motor」");
    expect(s.submitText("").requests).toEqual([{ type: "openBlockEditor", name: "Motor" }]);
    expect(start({ ...editing([]), blockEditing: "Motor" }).submitText("bedit").messages).toEqual([IN_BLOCK_EDITOR_MESSAGE]);
    expect(start(editing([])).submitText("bclose").messages[0]).toContain("ブロック編集中ではありません");
    const close = start({ ...editing([]), blockEditing: "Motor" });
    expect(close.submitText("bclose").active?.prompt).toContain("「Motor」");
    expect(close.submitText("").requests).toEqual([{ type: "closeBlockEditor", save: true }]);
    const discard = start({ ...editing([]), blockEditing: "Motor" });
    discard.submitText("bclose");
    expect(discard.submitText("d").requests).toEqual([{ type: "closeBlockEditor", save: false }]);
  });

  it("BLOCKS opens the panel (needs an open drawing)", () => {
    expect(start().submitText("blocks").requests).toEqual([{ type: "openBlocks" }]);
    expect(start({ isDocumentOpen: false }).submitText("blocks").messages).toEqual(["図面が開かれていません"]);
  });
});

describe("Phase 20b: named base points at INSERT, the library, BPOINT", () => {
  const anchors = { basePoint: { x: 0, y: 0 }, points: [{ name: "Inlet", point: { x: 0, y: 0 } }, { name: "Outlet", point: { x: 100, y: 0 } }] };

  it("INSERT offers [base point (B)] when the block has named points; the chosen point lands on the picked point, also after scaling and rotating", () => {
    const previews: Array<{ x: number; y: number }> = [];
    const s = start(
      editing([], {
        blockAnchors: (name) => (name === "Conveyor" ? anchors : { basePoint: { x: 0, y: 0 }, points: [] }),
        createBlockPreview: () => (position) => (previews.push(position), []),
      }),
    );
    s.submitText("insert");
    expect(s.submitText("motor").active?.prompt).not.toContain("基準点(B)");
    const t = start(editing([], { blockAnchors: () => anchors, createBlockPreview: () => (position) => (previews.push(position), []) }));
    t.submitText("insert");
    expect(t.submitText("conveyor").active?.prompt).toContain("[基準点(B)]");
    expect(t.submitText("b").active?.prompt).toContain("Inlet・Outlet");
    expect(t.submitText("nope").messages[0]).toContain("ありません");
    expect(t.submitText("outlet").active?.prompt).toContain("基準点「Outlet」を合わせます");
    t.previewAt({ x: 500, y: 0 });
    expect(previews.at(-1)).toEqual({ x: 400, y: 0 });
    t.submitPoint({ x: 500, y: 0 });
    t.submitText("2");
    const done = t.submitText("90");
    const request = done.requests[0] as { position: { x: number; y: number }; scale: number };
    // Outlet(定義の 100, 0)が、倍率2・回転90°で (500, 0) に来る: 挿入点は (500, -200)
    expect(request.position.x).toBeCloseTo(500, 9);
    expect(request.position.y).toBeCloseTo(-200, 9);
    expect(request.scale).toBe(2);
  });

  it("INSERT finds a name that is only in the library and asks to import it (useDrawing); a name in neither is refused", () => {
    const s = start(editing([], { libraryNames: () => ["Pump"] }));
    s.submitText("insert");
    expect(s.submitText("nothing").messages[0]).toContain("図面にもブロックライブラリにもありません");
    const point = s.submitText("pump");
    expect(point.messages[0]).toContain("ブロックライブラリから");
    s.submitPoint({ x: 1, y: 2 });
    s.submitText("");
    expect(s.submitText("").requests).toEqual([{ type: "insertBlock", name: "Pump", position: { x: 1, y: 2 }, scale: 1, rotation: 0, library: { mode: "useDrawing" } }]);
    // 図面にもライブラリにも無いときは、始めから断る
    expect(start(editing([], { blockNames: () => [] })).submitText("insert").messages[0]).toContain("ブロックがありません");
  });

  it("LIBINSERT asks which to use when the drawing has the same name: Enter = the drawing's (a plain insert), R = redefine from the library", () => {
    const useDrawing = start(editing([], { libraryNames: () => ["conveyor"] }));
    useDrawing.submitText("libinsert");
    expect(useDrawing.submitText("CONVEYOR").active?.prompt).toContain("図面に、ブロック「Conveyor」があります");
    useDrawing.submitText("");
    useDrawing.submitPoint({ x: 0, y: 0 });
    useDrawing.submitText("");
    expect(useDrawing.submitText("").requests).toEqual([{ type: "insertBlock", name: "Conveyor", position: { x: 0, y: 0 }, scale: 1, rotation: 0 }]);
    const redefine = start(editing([], { libraryNames: () => ["conveyor"] }));
    redefine.submitText("libinsert");
    redefine.submitText("conveyor");
    expect(redefine.submitText("x").messages[0]).toContain("U(図面のものを使う)か R");
    expect(redefine.submitText("r").messages[0]).toContain("定義し直されます");
    redefine.submitPoint({ x: 0, y: 0 });
    redefine.submitText("");
    expect(redefine.submitText("").requests).toEqual([{ type: "insertBlock", name: "conveyor", position: { x: 0, y: 0 }, scale: 1, rotation: 0, library: { mode: "redefine" } }]);
    // ライブラリだけにある名前は、聞かずに挿入点へ
    const fresh = start(editing([], { libraryNames: () => ["Pump"] }));
    fresh.submitText("libinsert");
    expect(fresh.submitText("pump").active?.prompt).toContain("「Pump」の挿入点");
  });

  it("BPOINT uses a single selected insert, asks for a name (an existing one asks to replace) and a point", () => {
    const s = start(editing(["n7"], { blockNameOf: (id) => (id === "n7" ? "Conveyor" : null), blockAnchors: () => anchors }));
    expect(s.submitText("bpoint").active?.prompt).toContain("ブロック「Conveyor」に付ける基準点の名前");
    expect(s.submitText("inlet").active?.prompt).toContain("付け直しますか");
    expect(s.submitText("y").active?.prompt).toContain("基準点「Inlet」の位置");
    expect(s.submitPoint({ x: 3, y: 4 }).requests).toEqual([{ type: "addBasePoint", id: "n7", name: "Inlet", point: { x: 3, y: 4 }, replace: true }]);
    const fresh = start(editing(["n7"], { blockNameOf: () => "Conveyor", blockAnchors: () => anchors }));
    fresh.submitText("bpoint");
    expect(fresh.submitText("\u0001").messages[0]).toContain("制御文字");
    fresh.submitText(" Motor Side ");
    expect(fresh.submitPoint({ x: 1, y: 1 }).requests).toEqual([{ type: "addBasePoint", id: "n7", name: "Motor Side", point: { x: 1, y: 1 }, replace: false }]);
  });

  it("BPOINT without a selected insert asks to click one (picking inserts only); it is refused during block editing", () => {
    const picks: string[] = [];
    const s = start(
      editing([], {
        pickEntity: (_point, _name, kind) => (picks.push(String(kind)), { ok: true, id: "n9" }),
        blockNameOf: (id) => (id === "n9" ? "Motor" : null),
      }),
    );
    expect(s.submitText("bpoint").active?.prompt).toContain("クリックしてください");
    expect(s.submitPoint({ x: 0, y: 0 }).active?.prompt).toContain("ブロック「Motor」");
    expect(picks).toEqual(["insert"]);
    expect(start({ ...editing(["n1"]), blockEditing: "Motor" }).submitText("bpoint").messages).toEqual([IN_BLOCK_EDITOR_MESSAGE]);
  });

  it("BLOCKLIB opens the library panel", () => {
    expect(start(editing([])).submitText("blocklib").requests).toEqual([{ type: "openBlockLibrary" }]);
  });
});
