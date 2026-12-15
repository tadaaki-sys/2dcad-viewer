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

  it("is refused without a drawing, during block editing and on a layout tab", () => {
    expect(start({ isDocumentOpen: false }).s.submitText("conveyor").messages).toContain(NO_DOCUMENT_MESSAGE);
    expect(start({ blockEditing: "X" }).s.submitText("conveyor").messages).toContain(IN_BLOCK_EDITOR_MESSAGE);
    expect(start({ layout: { layout: { name: "L", paper: "A4", orientation: "landscape", viewports: [] }, selectedViewportId: null } }).s.submitText("conveyor").messages[0]).toContain("レイアウトのタブでは使えません");
  });
});
