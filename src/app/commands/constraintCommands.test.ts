import { describe, expect, it } from "vitest";
import { createAppCommandSession } from "./builtinCommands";
import { IN_BLOCK_EDITOR_MESSAGE } from "./blockCommands";
import { makeContext } from "./testHelpers";
import { NO_DOCUMENT_MESSAGE, NO_EDITING } from "./types";
import type { AppCommandContext, AppEditing } from "./types";

/** x 座標で、クリックした線を決める(x = 1 → n1、2 → n2。ほかは何も無い) */
const LINES: Record<number, string> = { 1: "n1", 2: "n2" };

function start(overrides: Partial<AppCommandContext> = {}, editing: Partial<AppEditing> = {}) {
  const picks: Array<string | undefined> = [];
  const context = makeContext({
    editing: {
      ...NO_EDITING,
      ready: true,
      pickEntity: (point, name, kind) => {
        picks.push(kind);
        const id = LINES[point.x];
        return id === undefined ? { ok: false, message: `${name}: クリックした所に線がありません` } : { ok: true, id };
      },
      ...editing,
    },
    ...overrides,
  });
  return { session: createAppCommandSession(() => context), picks };
}

describe("constraint commands (Phase 34)", () => {
  it("GCHORIZONTAL / GCVERTICAL: click one line (only lines are picked)", () => {
    const { session, picks } = start();
    expect(session.submitText("gchorizontal").active?.prompt).toContain("水平にする線");
    expect(session.submitPoint({ x: 9, y: 0 }).messages).toContain("水平の拘束: クリックした所に線がありません");
    expect(session.submitPoint({ x: 1, y: 0 }).requests).toEqual([{ type: "addConstraint", kind: "horizontal", ids: ["n1"] }]);
    expect(picks).toEqual(["line", "line"]);
    const vertical = start().session;
    vertical.submitText("gcv");
    expect(vertical.submitPoint({ x: 2, y: 0 }).requests).toEqual([{ type: "addConstraint", kind: "vertical", ids: ["n2"] }]);
  });

  it("GCPARALLEL / GCPERPENDICULAR: the base line, then the line to align; the same line twice is asked again; Enter ends", () => {
    const { session } = start();
    session.submitText("gcparallel");
    expect(session.submitPoint({ x: 1, y: 0 }).active?.prompt).toContain("合わせる線");
    expect(session.submitPoint({ x: 1, y: 0 }).messages).toContain("同じ線どうしには付けられません。別の線をクリックしてください");
    expect(session.submitPoint({ x: 2, y: 0 }).requests).toEqual([{ type: "addConstraint", kind: "parallel", ids: ["n1", "n2"] }]);
    const perpendicular = start().session;
    perpendicular.submitText("gcperpendicular");
    perpendicular.submitPoint({ x: 2, y: 0 });
    expect(perpendicular.submitPoint({ x: 1, y: 0 }).requests).toEqual([{ type: "addConstraint", kind: "perpendicular", ids: ["n2", "n1"] }]);
    const ended = start().session;
    ended.submitText("gcpa");
    expect(ended.submitText("").messages).toEqual(["平行の拘束を付けずに終了しました"]);
  });

  it("DELCONSTRAINT uses the selection; CONSTRAINTBAR toggles the marks", () => {
    const { session } = start({}, { getSelection: () => ["n1", "n2"], resolveTargets: (ids) => ({ editable: [...ids], skipped: 0, reason: null }) });
    expect(session.submitText("delconstraint").requests).toEqual([{ type: "deleteConstraints", ids: ["n1", "n2"] }]);
    expect(start().session.submitText("constraintbar").requests).toEqual([{ type: "toggleConstraintMarks" }]);
  });

  it("refused without a document and in the block editor", () => {
    expect(start({ isDocumentOpen: false }).session.submitText("gchorizontal").messages).toEqual([NO_DOCUMENT_MESSAGE]);
    expect(start({ blockEditing: "PUMP" }).session.submitText("gcparallel").messages).toEqual([IN_BLOCK_EDITOR_MESSAGE]);
    expect(start({ blockEditing: "PUMP" }).session.submitText("delconstraint").messages).toEqual([IN_BLOCK_EDITOR_MESSAGE]);
    expect(start({ isDocumentOpen: false }).session.submitText("constraintbar").messages).toEqual([NO_DOCUMENT_MESSAGE]);
  });
});
