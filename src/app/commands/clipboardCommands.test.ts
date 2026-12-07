// クリップボードのコマンド(Phase 20c): COPYCLIP・COPYBASE・CUTCLIP・PASTECLIP・PASTEORIG・PASTEBLOCK
import { describe, expect, it } from "vitest";
import { createAppCommandSession } from "./builtinCommands";
import { EMPTY_CLIPBOARD_MESSAGE } from "./clipboardCommands";
import { makeContext } from "./testHelpers";
import { NO_EDITING } from "./types";
import type { AppCommandContext, AppEditing, ClipboardInfo } from "./types";

function start(overrides: Partial<AppCommandContext> = {}) {
  const context = makeContext(overrides);
  return createAppCommandSession(() => context);
}

const editing = (selection: string[], extra: Partial<AppEditing> = {}): Partial<AppCommandContext> => ({
  editing: {
    ...NO_EDITING,
    ready: true,
    getSelection: () => selection,
    resolveTargets: (given) => ({ editable: given.filter((id) => id !== "locked"), skipped: given.includes("locked") ? 1 : 0, reason: given.includes("locked") ? "ロックされています" : null }),
    ...extra,
  },
});

const INFO: ClipboardInfo = { count: 3, basePoint: { x: 10, y: 20 }, anchors: [{ label: "Inlet", point: { x: 0, y: 0 } }, { label: "Conveyor.Outlet", point: { x: 100, y: 0 } }] };

describe("copy commands", () => {
  it("COPYCLIP and CUTCLIP copy the selection with the lower-left base (null); editable figures only, with a notice", () => {
    expect(start(editing(["n1", "locked"])).submitText("copyclip")).toMatchObject({
      requests: [{ type: "copyToClipboard", ids: ["n1"], base: null, cut: false }],
      messages: [expect.stringContaining("編集できない図形 1 個は除きました")],
    });
    expect(start(editing(["n1"])).submitText("cutclip").requests).toEqual([{ type: "copyToClipboard", ids: ["n1"], base: null, cut: true }]);
  });

  it("without a selection, they wait for one (like COPY)", () => {
    const s = start(editing([]));
    expect(s.submitText("copyclip").active?.expect).toBe("selection");
    expect(s.submitSelection(["n2"]).requests).toEqual([{ type: "copyToClipboard", ids: ["n2"], base: null, cut: false }]);
  });

  it("COPYBASE asks for the base point; Enter ends without changing the clipboard", () => {
    const s = start(editing(["n1"]));
    expect(s.submitText("copybase").active?.prompt).toContain("基点");
    expect(s.submitPoint({ x: 5, y: 6 }).requests).toEqual([{ type: "copyToClipboard", ids: ["n1"], base: { x: 5, y: 6 }, cut: false }]);
    const t = start(editing(["n1"]));
    t.submitText("copybase");
    const ended = t.submitText("");
    expect(ended.requests).toEqual([]);
    expect(ended.messages[0]).toContain("クリップボードは変わりませんでした");
  });

  it("need an open, ready drawing", () => {
    expect(start({ isDocumentOpen: false }).submitText("copyclip").messages).toEqual(["図面が開かれていません"]);
  });
});

describe("paste commands", () => {
  it("an empty clipboard is refused at the start (PASTECLIP, PASTEORIG, PASTEBLOCK)", () => {
    for (const name of ["pasteclip", "pasteorig", "pasteblock"]) {
      const result = start(editing([])).submitText(name);
      expect(result.messages).toEqual([EMPTY_CLIPBOARD_MESSAGE]);
      expect(result.active).toBeNull();
    }
  });

  it("PASTECLIP moves the base point to the picked point, with a preview of the moved figures", () => {
    const offsets: Array<{ x: number; y: number }> = [];
    const s = start(editing([], { clipboardInfo: () => ({ ...INFO, anchors: [] }), createClipboardPreview: () => (offset) => (offsets.push(offset), []) }));
    const first = s.submitText("pasteclip");
    expect(first.messages[0]).toContain("3 個の図形");
    expect(first.active?.prompt).not.toContain("基準点(B)");
    s.previewAt({ x: 15, y: 25 });
    expect(offsets.at(-1)).toEqual({ x: 5, y: 5 });
    expect(s.submitPoint({ x: 110, y: 20 }).requests).toEqual([{ type: "pasteClipboard", offset: { x: 100, y: 0 }, asBlock: false }]);
  });

  it("B chooses a named base point of a block in the clipboard (requirement 41): that point lands on the picked point; Enter goes back to the base point", () => {
    const offsets: Array<{ x: number; y: number }> = [];
    const s = start(editing([], { clipboardInfo: () => INFO, createClipboardPreview: () => (offset) => (offsets.push(offset), []) }));
    expect(s.submitText("pasteclip").active?.prompt).toContain("[基準点(B)]");
    expect(s.submitText("b").active?.prompt).toContain("Inlet・Conveyor.Outlet");
    expect(s.submitText("outlet").messages[0]).toContain("ありません");
    expect(s.submitText("conveyor.outlet").active?.prompt).toContain("基準点「Conveyor.Outlet」を合わせます");
    s.previewAt({ x: 300, y: 50 });
    expect(offsets.at(-1)).toEqual({ x: 200, y: 50 });
    expect(s.submitPoint({ x: 300, y: 50 }).requests).toEqual([{ type: "pasteClipboard", offset: { x: 200, y: 50 }, asBlock: false }]);
    const back = start(editing([], { clipboardInfo: () => INFO }));
    back.submitText("pasteclip");
    back.submitText("b");
    expect(back.submitText("").active?.prompt).not.toContain("を合わせます");
    expect(back.submitPoint({ x: 10, y: 20 }).requests).toEqual([{ type: "pasteClipboard", offset: { x: 0, y: 0 }, asBlock: false }]);
  });

  it("PASTEORIG pastes at the copied coordinates at once; PASTEBLOCK asks for the point and pastes as a block", () => {
    expect(start(editing([], { clipboardInfo: () => INFO })).submitText("pasteorig").requests).toEqual([{ type: "pasteClipboard", offset: { x: 0, y: 0 }, asBlock: false }]);
    const s = start(editing([], { clipboardInfo: () => INFO }));
    expect(s.submitText("pasteblock").active?.prompt).toContain("ブロックとして貼り付ける位置");
    expect(s.submitPoint({ x: 0, y: 0 }).requests).toEqual([{ type: "pasteClipboard", offset: { x: -10, y: -20 }, asBlock: true }]);
  });

  it("Enter at the paste point ends without pasting", () => {
    const s = start(editing([], { clipboardInfo: () => INFO }));
    s.submitText("pasteclip");
    const ended = s.submitText("");
    expect(ended.requests).toEqual([]);
    expect(ended.messages[0]).toContain("貼り付けませんでした");
  });
});
