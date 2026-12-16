// パラメトリックなブロックのコマンド(Phase 27): CONVEYOR(長さ L・幅 W → 尾端の中心 → 向き)
import { describe, expect, it } from "vitest";
import { createAppCommandSession } from "./builtinCommands";
import { IN_BLOCK_EDITOR_MESSAGE } from "./blockCommands";
import { makeContext } from "./testHelpers";
import { NO_DOCUMENT_MESSAGE, NO_EDITING } from "./types";
import type { AppCommandContext } from "./types";

function start(overrides: Partial<AppCommandContext> = {}) {
  const previews: Array<[number, number, number, number]> = [];
  const context = makeContext({
    editing: {
      ...NO_EDITING,
      ready: true,
      createConveyorPreview: (length, width) => (position, rotation) => {
        previews.push([length, width, position.x, rotation]);
        return [];
      },
    },
    ...overrides,
  });
  return { s: createAppCommandSession(() => context), previews };
}

describe("MACHINE", () => {
  it("asks for L, W, the gap (Enter = default) and the front view's base point, previews the three outlines, and requests the machine", () => {
    const { s } = start();
    expect(s.submitText("machine").active?.prompt).toContain("長さ L を入力してください(1000〜100000 mm。Enter = 3000)");
    expect(s.submitText("4000").active?.prompt).toContain("幅 W を入力してください(200〜5000 mm。Enter = 600)");
    expect(s.submitText("").active?.prompt).toContain("図の間の隙間を入力してください(0〜100000 mm。Enter = 600)");
    expect(s.submitText("-5").messages[0]).toContain("0〜100000");
    const at = s.submitText("300").active;
    expect(at?.prompt).toContain("正面図の基点(尾端の床の位置)");
    expect(at?.prompt).toContain("L=4000・W=600・隙間 300");
    const shapes = s.previewAt({ x: 100, y: 50 });
    expect(shapes).toHaveLength(3);
    const done = s.submitPoint({ x: 100, y: 50 });
    expect(done.requests).toEqual([{ type: "placeMachine", position: { x: 100, y: 50 }, length: 4000, width: 600, gap: 300 }]);
    expect(done.active).toBeNull();
  });

  it("remembers the last values; Enter at the point ends without placing; refused in the block editor and without a drawing", () => {
    const { s } = start();
    s.submitText("MACH");
    s.submitText("4500");
    s.submitText("700");
    s.submitText("250");
    expect(s.submitText("").messages[0]).toContain("終了しました");
    const again = s.submitText("machine");
    expect(again.active?.prompt).toContain("Enter = 4500");
    expect(s.submitText("").active?.prompt).toContain("Enter = 700");
    expect(s.submitText("").active?.prompt).toContain("Enter = 250");
    expect(start({ isDocumentOpen: false }).s.submitText("machine").messages).toEqual([NO_DOCUMENT_MESSAGE]);
    expect(start({ blockEditing: "X" }).s.submitText("machine").messages).toEqual([IN_BLOCK_EDITOR_MESSAGE]);
  });
});

describe("CONVEYOR", () => {
  it("asks for L, W (Enter = default), the tail point and the direction, then requests the conveyor", () => {
    const { s, previews } = start();
    expect(s.submitText("conv").active?.prompt).toContain("長さ L を入力してください(1000〜100000 mm。Enter = 3000)");
    expect(s.submitText("abc").messages.length).toBeGreaterThan(0);
    expect(s.submitText("500").messages[0]).toContain("1000〜100000");
    expect(s.submitText("5000").active?.prompt).toContain("幅 W を入力してください(200〜5000 mm。Enter = 600)");
    expect(s.submitText("").active?.prompt).toContain("コンベヤ(L=5000・W=600)の尾端の中心");
    s.previewAt({ x: 7, y: 0 });
    expect(previews.at(-1)).toEqual([5000, 600, 7, 0]);
    expect(s.submitPoint({ x: 10, y: 20 }).active?.prompt).toContain("向き");
    s.previewAt({ x: 10, y: 30 });
    expect(previews.at(-1)?.[3]).toBeCloseTo(Math.PI / 2, 12);
    expect(s.submitPoint({ x: 10, y: 20 }).messages[0]).toContain("同じ点");
    const done = s.submitText("90");
    const request = done.requests[0] as { type: string; position: { x: number; y: number }; rotation: number; length: number; width: number };
    expect(request).toMatchObject({ type: "placeConveyor", position: { x: 10, y: 20 }, length: 5000, width: 600 });
    expect(request.rotation).toBeCloseTo(Math.PI / 2, 12);
  });

  it("remembers the last size; Enter at the point ends without placing", () => {
    const { s } = start();
    s.submitText("CONVEYOR");
    s.submitText("4000");
    s.submitText("900");
    s.submitPoint({ x: 0, y: 0 });
    expect(s.submitText("").requests).toEqual([{ type: "placeConveyor", position: { x: 0, y: 0 }, rotation: 0, length: 4000, width: 900 }]);
    expect(s.submitText("conveyor").active?.prompt).toContain("Enter = 4000");
    expect(s.submitText("").active?.prompt).toContain("Enter = 900");
    s.submitText("");
    const ended = s.submitText("");
    expect(ended.requests).toEqual([]);
    expect(ended.active).toBeNull();
  });

  it("checks the sizes against the drawing's definition (a range changed by BPARAMETER), not the built-in one", () => {
    const base = NO_EDITING.conveyorParameters();
    const context = makeContext({ editing: { ...NO_EDITING, ready: true, conveyorParameters: () => ({ length: { ...base.length, min: 2000, max: 8000 }, width: base.width }) } });
    const s = createAppCommandSession(() => context);
    expect(s.submitText("conv").active?.prompt).toContain("2000〜8000");
    expect(s.submitText("1500").messages[0]).toContain("2000〜8000");
    expect(s.submitText("9000").messages[0]).toContain("2000〜8000");
    expect(s.submitText("7000").active?.prompt).toContain("幅 W");
  });

  it("is refused without a drawing, during block editing and on a layout tab", () => {
    expect(start({ isDocumentOpen: false }).s.submitText("conveyor").messages).toContain(NO_DOCUMENT_MESSAGE);
    expect(start({ blockEditing: "X" }).s.submitText("conveyor").messages).toContain(IN_BLOCK_EDITOR_MESSAGE);
    expect(start({ layout: { layout: { name: "L", paper: "A4", orientation: "landscape", viewports: [] }, selectedViewportId: null } }).s.submitText("conveyor").messages[0]).toContain("レイアウトのタブでは使えません");
  });
});

// ---- BPARAMETER・BRULE(Phase 27b) ----

const L_PARAMETER = { name: "L", kind: "stretch" as const, axis: "x" as const, mode: "end" as const, base: 3000, origin: 0, split: 2950, min: 1000, max: 100000 };
const infoOf = (parameters = [L_PARAMETER], hasCustomValues = false, customized: Record<string, number> = { L: 2 }) => ({ blockName: "Belt", parameters, inserts: 3, customized, hasCustomValues });

function startWithInsert(info: ReturnType<typeof infoOf> | null = infoOf(), blockEditing?: string) {
  const context = makeContext({
    blockEditing,
    editing: {
      ...NO_EDITING,
      ready: true,
      getSelection: () => ["n1"],
      blockNameOf: () => "Belt",
      resolveTargets: (ids) => ({ editable: [...ids], skipped: 0, reason: null }),
      parametricInfoOf: () => info,
    },
  });
  return createAppCommandSession(() => context);
}

describe("BPARAMETER", () => {
  it("adds a parameter: name → axis → how it stretches → split point → drawn size → min → max (Enter = defaults)", () => {
    const s = startWithInsert();
    expect(s.submitText("bparameter").active?.prompt).toContain("パラメータの名前を入力してください");
    expect(s.submitText("1x").messages[0]).toContain("英大文字");
    expect(s.submitText("w").active?.prompt).toContain("伸ばす方向");
    expect(s.submitText("z").messages[0]).toContain("X か Y");
    expect(s.submitText("y").active?.prompt).toContain("伸び方");
    expect(s.submitText("b").active?.prompt).toContain("伸縮線の位置");
    expect(s.submitPoint({ x: 5, y: 6 }).active?.prompt).toContain("作図した長さ");
    expect(s.submitText("abc").messages.length).toBeGreaterThan(0);
    expect(s.submitText("-5").messages[0]).toContain("0 より大きく");
    expect(s.submitText("600").active?.prompt).toContain("Enter = 60");
    expect(s.submitText("900").messages[0]).toContain("以下にしてください");
    expect(s.submitText("").active?.prompt).toContain("Enter = 6000");
    const done = s.submitText("");
    expect(done.requests).toEqual([{ type: "addBlockParameter", id: "n1", spec: { name: "W", axis: "y", mode: "both", splitAt: { x: 5, y: 6 }, base: 600, min: 60, max: 6000 } }]);
  });

  it("refuses a name that is too many, and a customized reference; Enter at the first prompt ends", () => {
    const full = startWithInsert(infoOf(Array.from({ length: 8 }, (_, i) => ({ ...L_PARAMETER, name: `P${i}` }))));
    full.submitText("bparameter");
    expect(full.submitText("x").messages[0]).toContain("8 個まで");
    const custom = startWithInsert(infoOf([L_PARAMETER], true));
    custom.submitText("bparameter");
    expect(custom.submitText("w").messages[0]).toContain("寸法を変えてあります");
    const ended = startWithInsert();
    ended.submitText("bparameter");
    expect(ended.submitText("").requests).toEqual([]);
  });

  it("changes the range of an existing name (case-insensitive) with the checks against the drawn size", () => {
    const s = startWithInsert();
    s.submitText("bparameter");
    expect(s.submitText("l").active?.prompt).toContain("範囲を変える(R)/削除(D)");
    expect(s.submitText("x").messages[0]).toContain("R(範囲を変える)か D(削除)");
    expect(s.submitText("r").active?.prompt).toContain("最小値");
    expect(s.submitText("4000").messages[0]).toContain("3000 以下");
    expect(s.submitText("500").active?.prompt).toContain("最大値");
    expect(s.submitText("2000").messages[0]).toContain("3000 以上");
    expect(s.submitText("50000").requests).toEqual([{ type: "setParameterRange", id: "n1", name: "L", min: 500, max: 50000 }]);
  });

  it("removes a parameter only after a yes, showing how many references return to the drawn size", () => {
    const s = startWithInsert();
    s.submitText("bparameter");
    s.submitText("L");
    expect(s.submitText("d").active?.prompt).toContain("2 個は、作図した長さの形に戻ります");
    expect(s.submitText("").requests).toEqual([]);
    const again = startWithInsert();
    again.submitText("bparameter");
    again.submitText("L");
    again.submitText("D");
    expect(again.submitText("y").requests).toEqual([{ type: "removeBlockParameter", id: "n1", name: "L" }]);
  });

  it("is refused without a drawing, during block editing; a reference that is not a block is refused", () => {
    expect(start({ isDocumentOpen: false }).s.submitText("bparameter").messages).toContain(NO_DOCUMENT_MESSAGE);
    expect(startWithInsert(infoOf(), "Belt").submitText("bparameter").messages).toContain(IN_BLOCK_EDITOR_MESSAGE);
    expect(startWithInsert(null).submitText("bparameter").messages[0]).toContain("参照ではありません");
  });
});

describe("BRULE", () => {
  function startRules(rules: Record<string, { x?: "fixed" }> = {}, axes: ("x" | "y")[] = ["x"], blockEditing: string | null = "Belt", selection: string[] = ["a"]) {
    const context = makeContext({
      blockEditing,
      editing: { ...NO_EDITING, ready: true, getSelection: () => selection, resolveTargets: (ids) => ({ editable: [...ids], skipped: 0, reason: null }), partRulesInEditor: () => (blockEditing === null ? null : { axes, rules }) },
    });
    return createAppCommandSession(() => context);
  }

  it("asks the rule per axis for the selected parts, showing the current rule for a single part", () => {
    const s = startRules({ a: { x: "fixed" } }, ["x", "y"]);
    expect(s.submitText("brule").active?.prompt).toContain("X 方向のきまり");
    expect(s.submitText("brule").active).not.toBeNull();
  });

  it("requests the rules; Enter keeps an axis; auto clears; nothing chosen changes nothing", () => {
    const s = startRules({ a: { x: "fixed" } }, ["x", "y"], "Belt", ["a", "b"]);
    const first = s.submitText("BRULE");
    expect(first.active?.prompt).toContain("X 方向のきまり");
    expect(first.active?.prompt).not.toContain("いま:");
    expect(s.submitText("q").messages[0]).toContain("A(自動)");
    expect(s.submitText("比例").active?.prompt).toContain("Y 方向のきまり");
    expect(s.submitText("").requests).toEqual([{ type: "setPartRules", ids: ["a", "b"], x: "proportional" }]);
    const none = startRules();
    none.submitText("brule");
    const ended = none.submitText("");
    expect(ended.requests).toEqual([]);
    expect(ended.messages[0]).toContain("変わりませんでした");
    const clear = startRules();
    clear.submitText("brule");
    expect(clear.submitText("a").requests).toEqual([{ type: "setPartRules", ids: ["a"], x: "auto" }]);
  });

  it("is refused outside block editing and for a block without parameters", () => {
    expect(startRules({}, ["x"], null).submitText("brule").messages.join("")).toContain("ブロック編集中");
    expect(startRules({}, [], "Belt").submitText("brule").messages.join("")).toContain("パラメータがありません");
  });
});
