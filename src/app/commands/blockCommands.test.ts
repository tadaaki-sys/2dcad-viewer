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
