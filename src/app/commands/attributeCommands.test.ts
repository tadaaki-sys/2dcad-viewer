// ブロックの属性のコマンド(Phase 20d): ATTDEF・ATTEDIT・ATTEXT と、INSERT で属性の値を順に聞く段階
import { describe, expect, it } from "vitest";
import type { CadText } from "../../types/cad";
import { createAppCommandSession } from "./builtinCommands";
import { makeContext } from "./testHelpers";
import { NO_EDITING } from "./types";
import type { AppCommandContext, AppEditing, AppRequest } from "./types";

function start(overrides: Partial<AppCommandContext> = {}) {
  const context = makeContext(overrides);
  return createAppCommandSession(() => context);
}
const editing = (extra: Partial<AppEditing>): Partial<AppCommandContext> => ({ editing: { ...NO_EDITING, ready: true, ...extra } });
const added = (requests: readonly AppRequest[]): CadText => {
  const request = requests[0];
  if (request?.type !== "addEntities") throw new Error("addEntities がありません");
  return request.entities[0] as CadText;
};

describe("ATTDEF", () => {
  it("asks tag → prompt → default → visibility → point → rotation, and adds one attribute definition (the tag as the text, upper-cased)", () => {
    const s = start(editing({}));
    expect(s.submitText("attdef").active?.prompt).toContain("タグ");
    expect(s.submitText("model no").messages[0]).toContain("空白");
    expect(s.submitText("model").active?.prompt).toContain("Enter = 「MODEL」");
    expect(s.submitText("型式").active?.prompt).toContain("既定値");
    expect(s.submitText("CV-100").active?.prompt).toContain("表示しない");
    expect(s.submitText("x").messages[0]).toContain("Y(はい)か N(いいえ)");
    expect(s.submitText("y").active?.prompt).toContain("属性定義「MODEL」の挿入点");
    s.submitPoint({ x: 10, y: 20 });
    const done = s.submitText("");
    const text = added(done.requests);
    expect(text).toMatchObject({ type: "TEXT", text: "MODEL", position: { x: 10, y: 20 }, rotation: 0, attribute: { prompt: "型式", defaultValue: "CV-100", invisible: true } });
    expect(done.messages[0]).toContain("BLOCK");
  });

  it("Enter takes the tag as the prompt, an empty default, and visible", () => {
    const s = start(editing({}));
    s.submitText("att");
    s.submitText("L");
    s.submitText("");
    s.submitText("");
    s.submitText("");
    s.submitPoint({ x: 0, y: 0 });
    const text = added(s.submitText("90").requests);
    expect(text.attribute).toEqual({ prompt: "L", defaultValue: "" });
    expect(text.rotation).toBeCloseTo(Math.PI / 2);
  });

  it("needs an open, ready drawing and a layer to draw on", () => {
    expect(start({ isDocumentOpen: false }).submitText("attdef").messages).toEqual(["図面が開かれていません"]);
    expect(start(editing({})).submitText("attdef").active).not.toBeNull();
    expect(start({ ...editing({}), drawTarget: { ok: false, reason: "ロックされています" } }).submitText("attdef").messages).toEqual(["ロックされています"]);
  });
});

describe("INSERT asks the attribute values", () => {
  it("after the point, scale and rotation, asks each value in order (Enter = default) and puts them in the request", () => {
    const s = start(
      editing({
        blockNames: () => ["Conv"],
        blockAttributes: () => [
          { tag: "MODEL", prompt: "型式", defaultValue: "CV" },
          { tag: "L", prompt: "", defaultValue: "1000" },
        ],
      }),
    );
    s.submitText("insert");
    s.submitText("Conv");
    s.submitPoint({ x: 5, y: 5 });
    s.submitText("");
    const first = s.submitText("");
    expect(first.active?.prompt).toContain("型式(属性 MODEL。1/2)");
    expect(first.active?.prompt).toContain("Enter = 「CV」");
    expect(s.submitText("a\u0001").messages[0]).toContain("制御文字");
    expect(s.submitText("BC-1").active?.prompt).toContain("L(属性 L。2/2)");
    expect(s.submitText("").requests).toEqual([{ type: "insertBlock", name: "Conv", position: { x: 5, y: 5 }, scale: 1, rotation: 0, attributes: { MODEL: "BC-1", L: "1000" } }]);
  });

  it("a block without attributes is inserted at once (no attributes in the request)", () => {
    const s = start(editing({ blockNames: () => ["Plain"] }));
    s.submitText("insert");
    s.submitText("Plain");
    s.submitPoint({ x: 0, y: 0 });
    s.submitText("");
    expect(s.submitText("").requests).toEqual([{ type: "insertBlock", name: "Plain", position: { x: 0, y: 0 }, scale: 1, rotation: 0 }]);
  });
});

describe("ATTEDIT", () => {
  const attributes = [
    { tag: "MODEL", prompt: "型式", value: "BC-1" },
    { tag: "L", prompt: "長さ", value: "1000" },
  ];

  it("with one insert selected, asks each value (Enter = current) and requests only the changed ones", () => {
    const s = start(editing({ getSelection: () => ["n1"], blockNameOf: () => "Conv", resolveTargets: (ids) => ({ editable: ids, skipped: 0, reason: null }), attributesOf: () => attributes }));
    const first = s.submitText("attedit");
    expect(first.messages[0]).toContain("属性 2 個");
    expect(first.active?.prompt).toContain("Enter = 「BC-1」");
    s.submitText("");
    expect(s.submitText("2000").requests).toEqual([{ type: "setAttributes", id: "n1", values: { L: "2000" } }]);
  });

  it("without a selection, picks an insert; no change ends without a request; an insert without attributes is refused", () => {
    const picks: string[] = [];
    const s = start(editing({ blockNameOf: () => "Conv", attributesOf: (id) => (id === "n2" ? [] : attributes), pickEntity: (_point, _name, kind) => (picks.push(kind ?? ""), { ok: true, id: "n1" }) }));
    expect(s.submitText("ate").active?.prompt).toContain("クリック");
    s.submitPoint({ x: 0, y: 0 });
    expect(picks).toEqual(["insert"]);
    s.submitText("");
    const ended = s.submitText("");
    expect(ended.requests).toEqual([]);
    expect(ended.messages[0]).toContain("変わりませんでした");
    const t = start(editing({ getSelection: () => ["n2"], blockNameOf: () => "Plain", resolveTargets: (ids) => ({ editable: ids, skipped: 0, reason: null }), attributesOf: () => [] }));
    expect(t.submitText("attedit").messages[0]).toContain("属性がありません");
  });
});

describe("ATTEXT", () => {
  it("opens the export panel when a drawing is open", () => {
    expect(start(editing({})).submitText("attext").requests).toEqual([{ type: "openAttributeExport" }]);
    // Phase 31: EQUIPLIST(設備一覧)が本来の名前。ATTEXT は別名
    expect(start(editing({})).submitText("equiplist").requests).toEqual([{ type: "openAttributeExport" }]);
    expect(start({ isDocumentOpen: false }).submitText("attext").messages).toEqual(["図面が開かれていません"]);
  });
});
