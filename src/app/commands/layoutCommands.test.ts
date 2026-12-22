// レイアウトのコマンド(Phase 24): LAYOUT・PAGESETUP・MVIEW・VPSCALE・VPLOCK と、レイアウトのタブで断るコマンド
import { describe, expect, it } from "vitest";
import type { CadLayout, CadViewport } from "../../types/cad";
import { createAppCommandRegistry, createAppCommandSession } from "./builtinCommands";
import { IN_BLOCK_EDITOR_MESSAGE } from "./blockCommands";
import { LAYOUT_TAB_COMMANDS, NOT_IN_LAYOUT_MESSAGE } from "./layoutCommands";
import { makeContext } from "./testHelpers";
import { NO_DOCUMENT_MESSAGE, NO_EDITING } from "./types";
import type { AppCommandContext } from "./types";

const vp = (id: string, extra: Partial<CadViewport> = {}): CadViewport => ({
  id,
  center: { x: 100 + Number(id) * 100, y: 100 },
  width: 80,
  height: 80,
  viewCenter: { x: 0, y: 0 },
  scale: 50,
  locked: false,
  hiddenLayers: [],
  ...extra,
});
const LAYOUT: CadLayout = { name: "平面図", paper: "A3", orientation: "landscape", viewports: [vp("1"), vp("2", { locked: true, scale: 100 })] };

function start(overrides: Partial<AppCommandContext> = {}) {
  const context = makeContext({ editing: { ...NO_EDITING, ready: true }, layoutNames: ["平面図", "立面図"], ...overrides });
  return createAppCommandSession(() => context);
}
const inLayout = (layout: CadLayout = LAYOUT, selectedViewportId: string | null = null): Partial<AppCommandContext> => ({ layout: { layout, selectedViewportId } });

describe("LAYOUT", () => {
  it("Enter or L opens the list; N asks a name (Enter = automatic) and requests the layout", () => {
    expect(start().submitText("layout").active?.prompt).toContain("新規(N)/名前変更(R)/複写(C)/削除(D)/一覧(L)");
    const list = start();
    list.submitText("lo");
    expect(list.submitText("").requests).toEqual([{ type: "openLayoutPanel" }]);
    const auto = start();
    auto.submitText("layout");
    expect(auto.submitText("n").active?.prompt).toContain("新しいレイアウトの名前");
    expect(auto.submitText("").requests).toEqual([{ type: "createLayout" }]);
    const named = start();
    named.submitText("layout");
    named.submitText("N");
    expect(named.submitText(" 詳細図 ").requests).toEqual([{ type: "createLayout", name: "詳細図" }]);
  });

  it("R, C, D pick a layout by name (any case; Enter = the shown layout)", () => {
    const rename = start(inLayout());
    rename.submitText("layout");
    expect(rename.submitText("r").active?.prompt).toContain("Enter = 平面図");
    expect(rename.submitText("").active?.prompt).toContain("レイアウト「平面図」の新しい名前");
    expect(rename.submitText("").messages[0]).toBe("新しい名前を入力してください");
    expect(rename.submitText("1階平面図").requests).toEqual([{ type: "renameLayout", from: "平面図", to: "1階平面図" }]);
    const copy = start();
    copy.submitText("layout");
    copy.submitText("c");
    expect(copy.submitText("none").messages[0]).toBe("レイアウト「none」はありません");
    expect(copy.submitText("立面図").requests).toEqual([{ type: "copyLayout", from: "立面図" }]);
    const remove = start();
    remove.submitText("layout");
    remove.submitText("d");
    // モデルのタブでは、Enter で決めない
    expect(remove.submitText("").messages[0]).toBe("レイアウトの名前を入力してください");
    expect(remove.submitText("立面図").requests).toEqual([{ type: "deleteLayout", name: "立面図" }]);
  });

  it("R/C/D without layouts, an unknown option, no drawing, block editing", () => {
    const none = start({ layoutNames: [] });
    none.submitText("layout");
    expect(none.submitText("d").messages[0]).toContain("レイアウトがありません");
    const wrong = start();
    wrong.submitText("layout");
    expect(wrong.submitText("x").messages[0]).toContain("どれかを入力してください");
    expect(start({ isDocumentOpen: false }).submitText("layout").messages).toEqual([NO_DOCUMENT_MESSAGE]);
    expect(start({ blockEditing: "B" }).submitText("layout").messages).toEqual([IN_BLOCK_EDITOR_MESSAGE]);
    const cancel = start();
    cancel.submitText("layout");
    expect(cancel.cancel().messages[0]).toBe("LAYOUT を終了しました(変更はありません)");
  });
});

describe("PAGESETUP", () => {
  it("asks paper (Enter = current) and orientation (L/P, Enter = current)", () => {
    const s = start(inLayout());
    expect(s.submitText("pagesetup").active?.prompt).toContain("[A4/A3/A2/A1](Enter = A3)");
    expect(s.submitText("a0").messages[0]).toContain("A4・A3・A2・A1");
    expect(s.submitText("a1").active?.prompt).toContain("横(L)/縦(P)](Enter = 横)");
    expect(s.submitText("p").requests).toEqual([{ type: "setPageSetup", layout: "平面図", paper: "A1", orientation: "portrait" }]);
    const keep = start(inLayout());
    keep.submitText("pagesetup");
    keep.submitText("");
    expect(keep.submitText("").requests).toEqual([{ type: "setPageSetup", layout: "平面図", paper: "A3", orientation: "landscape" }]);
  });

  it("needs a layout tab", () => {
    expect(start().submitText("pagesetup").messages).toEqual([NOT_IN_LAYOUT_MESSAGE]);
  });
});

describe("MVIEW", () => {
  it("two paper corners request a viewport (alias MV); the same point asks again", () => {
    const s = start(inLayout());
    expect(s.submitText("mv").active?.prompt).toContain("用紙 A3: 420 × 297 mm");
    expect(s.submitPoint({ x: 10, y: 20 }).active?.prompt).toContain("もう一方の角");
    expect(s.previewAt({ x: 50, y: 60 })).toEqual([
      {
        kind: "polyline",
        closed: true,
        points: expect.arrayContaining([
          { x: 10, y: 20 },
          { x: 50, y: 60 },
        ]),
      },
    ]);
    expect(s.submitPoint({ x: 10, y: 20 }).messages[0]).toContain("同じ点");
    expect(s.submitPoint({ x: 50, y: 60 }).requests).toEqual([{ type: "addViewport", layout: "平面図", a: { x: 10, y: 20 }, b: { x: 50, y: 60 } }]);
  });

  it("needs a layout tab; canceling places nothing", () => {
    expect(start().submitText("mview").messages).toEqual([NOT_IN_LAYOUT_MESSAGE]);
    const s = start(inLayout());
    s.submitText("mview");
    expect(s.cancel().messages[0]).toContain("ビューポートは置かれませんでした");
  });
});

describe("VPSCALE and VPLOCK", () => {
  it("VPSCALE uses the selected viewport and parses the scale", () => {
    const s = start(inLayout(LAYOUT, "1"));
    expect(s.submitText("vpscale").active?.prompt).toContain("ビューポート 1 の尺度");
    expect(s.submitText("1:0").messages[0]).toContain("正しくありません");
    expect(s.submitText("1/200").requests).toEqual([{ type: "setViewportScale", layout: "平面図", id: "1", scale: 200 }]);
  });

  it("VPSCALE without a selection asks for a click (a miss asks again); a locked viewport is refused", () => {
    const s = start(inLayout());
    expect(s.submitText("vpscale").active?.prompt).toContain("クリックしてください");
    expect(s.submitPoint({ x: 400, y: 280 }).messages[0]).toContain("ビューポートがありません");
    expect(s.submitPoint({ x: 200, y: 100 }).active?.prompt).toContain("ビューポート 1 の尺度");
    const locked = start(inLayout(LAYOUT, "2"));
    expect(locked.submitText("vpscale").messages[0]).toContain("ロックされています");
    const single = start(inLayout({ ...LAYOUT, viewports: [vp("1")] }));
    expect(single.submitText("vpscale").active?.prompt).toContain("ビューポート 1 の尺度");
    expect(start(inLayout({ ...LAYOUT, viewports: [] })).submitText("vpscale").messages[0]).toContain("ビューポートがありません");
  });

  it("VPLOCK toggles with Enter, or takes L/U", () => {
    const toggle = start(inLayout(LAYOUT, "2"));
    expect(toggle.submitText("vplock").active?.prompt).toContain("Enter = 解除");
    expect(toggle.submitText("").requests).toEqual([{ type: "setViewportLocked", layout: "平面図", id: "2", locked: false }]);
    const lock = start(inLayout(LAYOUT, "1"));
    lock.submitText("vplock");
    expect(lock.submitText("z").messages[0]).toContain("ロック(L)か解除(U)");
    expect(lock.submitText("l").requests).toEqual([{ type: "setViewportLocked", layout: "平面図", id: "1", locked: true }]);
    expect(start().submitText("vplock").messages).toEqual([NOT_IN_LAYOUT_MESSAGE]);
  });
});

describe("in a layout tab", () => {
  it("drawing and editing commands are refused with a reason; view, file and layout commands work", () => {
    const s = start(inLayout());
    expect(s.submitText("line").messages).toEqual(["LINE は、レイアウトのタブでは使えません(モデルの作図・編集は、モデルのタブで行ってください)"]);
    expect(s.submitText("m").messages[0]).toContain("MEASURE は、レイアウトのタブでは使えません");
    expect(s.submitText("delete").messages[0]).toContain("レイアウトのタブでは使えません");
    expect(s.submitText("fit").requests).toEqual([{ type: "fitDrawing" }]);
    expect(s.submitText("u").requests).toEqual([{ type: "undo" }]);
    expect(s.submitText("qsave").requests).toEqual([{ type: "saveProject", saveAs: false }]);
  });

  it("every command allowed in a layout tab exists", () => {
    const registered = new Set(createAppCommandRegistry().list().map((definition) => definition.name));
    for (const name of LAYOUT_TAB_COMMANDS) expect(registered.has(name), name).toBe(true);
  });

  it("the model tab is unaffected", () => {
    expect(start().submitText("line").active?.prompt).toBeDefined();
  });
});

describe("PROJINFO and TITLEBLOCK (Phase 26)", () => {
  it("PROJINFO opens the dialog (in model and layout tabs); refused without a document", () => {
    expect(start().submitText("projinfo").requests).toEqual([{ type: "openProjectInfo" }]);
    expect(start({ isDocumentOpen: false }).submitText("projinfo").messages).toEqual([NO_DOCUMENT_MESSAGE]);
    expect(LAYOUT_TAB_COMMANDS.has("PROJINFO")).toBe(true);
    expect(LAYOUT_TAB_COMMANDS.has("TITLEBLOCK")).toBe(true);
  });

  it("REVISION (alias REV. Phase 32) opens the revision dialog in model and layout tabs; refused without a document", () => {
    expect(start().submitText("revision").requests).toEqual([{ type: "openRevisions" }]);
    expect(start(inLayout()).submitText("rev").requests).toEqual([{ type: "openRevisions" }]);
    expect(start({ isDocumentOpen: false }).submitText("revision").messages).toEqual([NO_DOCUMENT_MESSAGE]);
    expect(LAYOUT_TAB_COMMANDS.has("REVISION")).toBe(true);
  });

  it("TITLEBLOCK: Enter or S places the standard title block; B and L pick a name; F sets the frame", () => {
    expect(start().submitText("titleblock").messages).toEqual([NOT_IN_LAYOUT_MESSAGE]);
    const standard = start(inLayout());
    expect(standard.submitText("tb").active?.prompt).toContain("Enter = 標準");
    expect(standard.submitText("").requests).toEqual([{ type: "placeTitleBlock", layout: "平面図", source: { kind: "standard" } }]);
    const block = start({ ...inLayout(), editing: { ...NO_EDITING, ready: true, blockNames: () => ["自社表題欄"] } });
    block.submitText("titleblock");
    block.submitText("b");
    expect(block.submitText("無い").messages[0]).toContain("ありません");
    expect(block.submitText("自社表題欄").requests).toEqual([{ type: "placeTitleBlock", layout: "平面図", source: { kind: "block", name: "自社表題欄" } }]);
    const library = start(inLayout());
    library.submitText("titleblock");
    expect(library.submitText("l").messages[0]).toBe("ライブラリのブロックがありません");
    const frame = start(inLayout());
    frame.submitText("titleblock");
    frame.submitText("f");
    expect(frame.submitText("x").messages[0]).toContain("Y・B・N");
    expect(frame.submitText("b").requests).toEqual([{ type: "setLayoutFrame", layout: "平面図", frame: { binding: true } }]);
  });

  it("TITLEBLOCK with a title block: P asks a point, C goes to the corner, R removes", () => {
    const placed: CadLayout = { ...LAYOUT, titleBlock: { block: "表題欄_標準", position: { x: 410, y: 10 }, scale: 1 } };
    const position = start(inLayout(placed));
    expect(position.submitText("titleblock").active?.prompt).toContain("位置(P)/右下(C)/外す(R)");
    expect(position.submitText("p").active?.prompt).toContain("用紙の上で指示");
    expect(position.submitPoint({ x: 300, y: 20 }).requests).toEqual([{ type: "moveTitleBlock", layout: "平面図", position: { x: 300, y: 20 } }]);
    const corner = start(inLayout(placed));
    corner.submitText("titleblock");
    expect(corner.submitText("c").requests).toEqual([{ type: "moveTitleBlock", layout: "平面図", position: null }]);
    const remove = start(inLayout(placed));
    remove.submitText("titleblock");
    expect(remove.submitText("r").requests).toEqual([{ type: "removeTitleBlock", layout: "平面図" }]);
    // 表題欄が無いときは、P・C・R は使えない
    const none = start(inLayout());
    none.submitText("titleblock");
    expect(none.submitText("r").messages[0]).toContain("S・B・L・F");
  });
});
