import { describe, expect, it } from "vitest";
import { createAppCommandSession } from "./builtinCommands";
import { IN_BLOCK_EDITOR_MESSAGE } from "./blockCommands";
import { LAYOUT_TAB_COMMANDS } from "./layoutCommands";
import { makeContext } from "./testHelpers";
import { NO_DOCUMENT_MESSAGE, NO_EDITING } from "./types";
import type { AppCommandContext } from "./types";

function start(overrides: Partial<AppCommandContext> = {}) {
  const context = makeContext({ editing: { ...NO_EDITING, ready: true }, ...overrides });
  return createAppCommandSession(() => context);
}

describe("DIFF (Phase 33)", () => {
  it("opens the drawing difference (alias COMPARE); refused without a document, in the block editor and in a layout tab", () => {
    expect(start().submitText("diff").requests).toEqual([{ type: "openDiff" }]);
    expect(start().submitText("compare").requests).toEqual([{ type: "openDiff" }]);
    expect(start({ isDocumentOpen: false }).submitText("diff").messages).toEqual([NO_DOCUMENT_MESSAGE]);
    expect(start({ blockEditing: "PUMP" }).submitText("diff").messages).toEqual([IN_BLOCK_EDITOR_MESSAGE]);
    expect(LAYOUT_TAB_COMMANDS.has("DIFF")).toBe(false);
  });
});
