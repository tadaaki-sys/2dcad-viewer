// 機械のコマンド(Phase 28b): MSHOW(図ごとの表示・非表示)・MALIGN(整列)・MACHINES・MGUIDE
import { describe, expect, it } from "vitest";
import { createAppCommandSession } from "./builtinCommands";
import { makeContext } from "./testHelpers";
import { NO_DOCUMENT_MESSAGE, NO_EDITING } from "./types";
import type { AppCommandContext, MachineInfo } from "./types";

const machine = (name: string, hidden: ReadonlyArray<"top" | "front" | "side"> = []): MachineInfo => ({
  name,
  length: 3000,
  width: 600,
  gap: 600,
  views: {
    top: { id: `${name}-t`, shown: !hidden.includes("top") },
    front: { id: `${name}-f`, shown: !hidden.includes("front") },
    side: { id: `${name}-s`, shown: !hidden.includes("side") },
  },
});

function start(machines: readonly MachineInfo[], overrides: Partial<AppCommandContext> = {}) {
  const context = makeContext({ editing: { ...NO_EDITING, ready: true, machines: () => machines }, ...overrides });
  return createAppCommandSession(() => context);
}

describe("MSHOW", () => {
  it("toggles the named views: T/F/S flip the current state; the same letter twice flips back", () => {
    const s = start([machine("機械1", ["side"])]);
    expect(s.submitText("mshow").active?.prompt).toContain("機械の名前を入力してください(機械1。Enter = 機械1)");
    const prompt = s.submitText("").active?.prompt ?? "";
    expect(prompt).toContain("平面図=表示・正面図=表示・側面図=非表示");
    const done = s.submitText("t s");
    expect(done.requests).toEqual([{ type: "setMachineViews", name: "機械1", visibility: { top: false, side: true } }]);
    const twice = start([machine("機械1")]);
    twice.submitText("mshow");
    twice.submitText("機械1");
    expect(twice.submitText("F F").requests).toEqual([{ type: "setMachineViews", name: "機械1", visibility: { front: true } }]);
  });

  it("A shows every view; a wrong letter or machine name asks again; Enter ends without changing", () => {
    const s = start([machine("A", ["top"]), machine("B")]);
    expect(s.submitText("mshow").active?.prompt).toContain("(A・B)");
    expect(s.submitText("zzz").messages[0]).toContain("機械「zzz」はありません");
    s.submitText("a");
    expect(s.submitText("x").messages[0]).toContain("図の種類ではありません");
    expect(s.submitText("a").requests).toEqual([{ type: "setMachineViews", name: "A", visibility: { top: true, front: true, side: true } }]);
    const ended = start([machine("A"), machine("B")]);
    ended.submitText("mshow");
    expect(ended.submitText("").messages[0]).toContain("終了しました");
    const none = start([machine("A")]);
    none.submitText("mshow");
    none.submitText("");
    expect(none.submitText("").messages[0]).toContain("表示は変わりませんでした");
  });

  it("says so when there is no machine or no drawing", () => {
    expect(start([]).submitText("mshow").messages).toEqual(["機械がありません(MACHINE で置けます)"]);
    expect(start([], { isDocumentOpen: false }).submitText("mshow").messages).toEqual([NO_DOCUMENT_MESSAGE]);
  });
});

describe("MALIGN", () => {
  it("asks rule or projection (Enter = rule)", () => {
    const s = start([machine("機械1")]);
    s.submitText("malign");
    expect(s.submitText("").active?.prompt).toContain("規則の位置へ(R)/投影基準線だけ(P)");
    expect(s.submitText("").requests).toEqual([{ type: "alignMachine", name: "機械1", mode: "rule" }]);
    const p = start([machine("機械1")]);
    p.submitText("malign");
    p.submitText("");
    expect(p.submitText("x").messages[0]).toContain("R(規則の位置へ)か P");
    expect(p.submitText("p").requests).toEqual([{ type: "alignMachine", name: "機械1", mode: "projection" }]);
  });

  it("says so when there is no machine", () => {
    expect(start([]).submitText("malign").messages).toEqual(["機械がありません(MACHINE で置けます)"]);
  });
});

describe("MACHINES and MGUIDE", () => {
  it("open the panel / toggle the guides", () => {
    const s = start([]);
    expect(s.submitText("machines").requests).toEqual([{ type: "openMachines" }]);
    expect(s.submitText("mguide").requests).toEqual([{ type: "toggleMachineGuides" }]);
    expect(start([], { isDocumentOpen: false }).submitText("mguide").messages).toEqual([NO_DOCUMENT_MESSAGE]);
  });
});
