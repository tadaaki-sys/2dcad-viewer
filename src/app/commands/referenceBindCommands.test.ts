// 外部参照のコマンド(Phase 23b): XRELOAD・XBIND(全体・一部)
import { describe, expect, it } from "vitest";
import { createAppCommandSession } from "./builtinCommands";
import { IN_BLOCK_EDITOR_MESSAGE } from "./blockCommands";
import { makeContext } from "./testHelpers";
import { NO_DOCUMENT_MESSAGE, NO_EDITING } from "./types";
import type { AppCommandContext, AppEditing } from "./types";

function start(overrides: Partial<AppCommandContext> = {}) {
  const context = makeContext(overrides);
  return createAppCommandSession(() => context);
}

const editing = (extra: Partial<AppEditing> = {}): Partial<AppCommandContext> => ({
  editing: { ...NO_EDITING, ready: true, referenceNames: () => ["plan", "Room"], referenceNameOf: (id) => (id === "x1" ? "Room" : null), ...extra },
});

describe("XRELOAD", () => {
  it("asks for a name (any case) and requests the reload; an unknown name asks again", () => {
    const s = start(editing());
    expect(s.submitText("xreload").active?.prompt).toContain("plan・Room");
    expect(s.submitText("none").messages[0]).toContain("外部参照「none」はありません");
    expect(s.submitText("PLAN").requests).toEqual([{ type: "reloadReference", name: "plan" }]);
  });

  it("Enter takes the selected placement's reference, or the only reference", () => {
    const selected = start(editing({ getSelection: () => ["n1", "x1"] }));
    expect(selected.submitText("xreload").active?.prompt).toContain("Enter = Room");
    expect(selected.submitText("").requests).toEqual([{ type: "reloadReference", name: "Room" }]);
    const only = start(editing({ referenceNames: () => ["plan"] }));
    only.submitText("xreload");
    expect(only.submitText("").requests).toEqual([{ type: "reloadReference", name: "plan" }]);
    // 2つ以上あって、選択も無ければ、Enter では決めない
    const none = start(editing());
    none.submitText("xreload");
    expect(none.submitText("").messages[0]).toBe("外部参照の名前を入力してください");
  });

  it("refused without a drawing, during block editing, and without references", () => {
    expect(start({ ...editing(), isDocumentOpen: false }).submitText("xreload").messages).toEqual([NO_DOCUMENT_MESSAGE]);
    expect(start({ ...editing(), blockEditing: "B" }).submitText("xreload").messages).toEqual([IN_BLOCK_EDITOR_MESSAGE]);
    expect(start(editing({ referenceNames: () => [] })).submitText("xreload").messages).toEqual(["外部参照はありません"]);
  });
});

describe("XBIND", () => {
  it("whole (Enter or A, alias XB) asks for a name and requests the bind", () => {
    const s = start(editing());
    expect(s.submitText("xb").active?.prompt).toContain("全体(A)/一部(P)");
    expect(s.submitText("").active?.prompt).toContain("取り込む外部参照の名前");
    expect(s.submitText("room").requests).toEqual([{ type: "bindReference", name: "Room" }]);
    const a = start(editing());
    a.submitText("xbind");
    a.submitText("a");
    expect(a.submitText("plan").requests).toEqual([{ type: "bindReference", name: "plan" }]);
    const wrong = start(editing());
    wrong.submitText("xbind");
    expect(wrong.submitText("z").messages[0]).toContain("全体(A)か一部(P)");
  });

  it("part: click a reference (any lock), then two corners; left-to-right is a window, right-to-left is crossing", () => {
    const picks: string[] = [];
    const ctx = editing({ pickEntity: (_point, _name, kind) => (picks.push(String(kind)), { ok: true, id: "x1" }) });
    const s = start(ctx);
    s.submitText("xbind");
    expect(s.submitText("p").active?.prompt).toContain("外部参照をクリック");
    expect(s.submitPoint({ x: 5, y: 5 }).active?.prompt).toContain("外部参照「Room」");
    expect(picks).toEqual(["xref"]);
    s.submitPoint({ x: 0, y: 0 });
    expect(s.submitPoint({ x: 10, y: 20 }).requests).toEqual([{ type: "bindReferencePart", id: "x1", box: { min: { x: 0, y: 0 }, max: { x: 10, y: 20 } }, mode: "window" }]);

    const crossing = start(ctx);
    crossing.submitText("xbind");
    crossing.submitText("一部");
    crossing.submitPoint({ x: 5, y: 5 });
    crossing.submitPoint({ x: 10, y: 0 });
    expect(crossing.submitPoint({ x: 0, y: 20 }).requests).toEqual([{ type: "bindReferencePart", id: "x1", box: { min: { x: 0, y: 0 }, max: { x: 10, y: 20 } }, mode: "crossing" }]);
  });

  it("part: a block insert (not a reference) and a same-point corner ask again; Enter ends", () => {
    const s = start(editing({ pickEntity: () => ({ ok: true, id: "b1" }) }));
    s.submitText("xbind");
    s.submitText("p");
    expect(s.submitPoint({ x: 5, y: 5 }).messages[0]).toContain("外部参照ではありません");
    expect(s.submitText("").messages[0]).toContain("XBIND を終了しました");

    const same = start(editing({ pickEntity: () => ({ ok: true, id: "x1" }) }));
    same.submitText("xbind");
    same.submitText("p");
    same.submitPoint({ x: 5, y: 5 });
    same.submitPoint({ x: 1, y: 1 });
    expect(same.submitPoint({ x: 1, y: 1 }).messages[0]).toContain("同じ点");
  });

  it("refused without references", () => {
    expect(start(editing({ referenceNames: () => [] })).submitText("xbind").messages).toEqual(["外部参照はありません"]);
  });
});
