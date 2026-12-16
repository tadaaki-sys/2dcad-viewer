// テンプレートのコマンド(Phase 28c): TEMPLATE・TEMPLATES・TEMPLATESAVE
import { describe, expect, it } from "vitest";
import { createAppCommandSession } from "./builtinCommands";
import { makeContext } from "./testHelpers";
import { NO_DOCUMENT_MESSAGE, NO_EDITING } from "./types";
import type { AppCommandContext } from "./types";

function start(overrides: Partial<AppCommandContext> = {}) {
  const context = makeContext({ editing: { ...NO_EDITING, ready: true }, ...overrides });
  return createAppCommandSession(() => context);
}

describe("TEMPLATE / TEMPLATES", () => {
  it("open the template panel", () => {
    const s = start();
    expect(s.submitText("template").requests).toEqual([{ type: "openTemplates" }]);
    expect(s.submitText("templates").requests).toEqual([{ type: "openTemplates" }]);
  });
});

describe("TEMPLATESAVE", () => {
  it("asks for a name and requests the registration with the trimmed name", () => {
    const s = start();
    expect(s.submitText("templatesave").active?.prompt).toContain("テンプレートの名前");
    expect(s.submitText("  自社標準 A3 ").requests).toEqual([{ type: "saveTemplate", name: "自社標準 A3" }]);
  });

  it("Enter alone cancels without a request", () => {
    const s = start();
    s.submitText("templatesave");
    const done = s.submitText("");
    expect(done.requests ?? []).toEqual([]);
    expect(done.messages[0]).toContain("登録していません");
    expect(done.active).toBeNull();
  });

  it("is refused with no drawing open, and while the drawing is not ready", () => {
    expect(start({ isDocumentOpen: false }).submitText("templatesave").messages).toEqual([NO_DOCUMENT_MESSAGE]);
    const notReady = start({ editing: { ...NO_EDITING, ready: false } });
    const result = notReady.submitText("templatesave");
    expect(result.active).toBeNull();
    expect(result.requests ?? []).toEqual([]);
  });
});
