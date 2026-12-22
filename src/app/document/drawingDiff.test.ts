import { describe, expect, it } from "vitest";
import { compareDrawings } from "../../core/diff/drawingDiff";
import { DIFF_ADDED_COLOR, DIFF_CHANGED_COLOR, DIFF_DELETED_COLOR, diffMarksOf } from "../../core/diff/diffMarks";
import { createDocument } from "../../core/model";
import type { CadEntity } from "../../types/cad";
import { diffItemBounds, diffSummary } from "./drawingDiff";
import { renderModelFromDocument } from "./renderModel";

const line = (id: string, x1: number, y1: number, x2: number, y2: number): CadEntity => ({ id, type: "LINE", layer: "0", color: "#ffffff", start: { x: x1, y: y1 }, end: { x: x2, y: y2 } });
const fixed = Array.from({ length: 5 }, (_, k) => line(`f${k}`, k * 100, 0, k * 100 + 50, 0));

describe("drawing difference (app side)", () => {
  const other = [...fixed, line("m", 0, 0, 10, 0), line("d", 0, 50, 30, 50)];
  const current = [...fixed, line("m", 100, 100, 110, 100), line("a", 0, -50, 10, -50)];
  const diff = compareDrawings(other, current);
  const document = createDocument({ entities: current, layers: [{ name: "0", color: "#ffffff", visible: true }] });
  const model = renderModelFromDocument(document);

  it("summary line names the counts and the matching", () => {
    expect(diffSummary(diff, "rev-A.cadproj")).toBe("図面差分(相手: rev-A.cadproj): 追加 1・削除 1・移動 1(変わらない図形 5)");
    expect(diffSummary(compareDrawings(fixed, fixed), "same.dxf")).toBe("図面差分(相手: same.dxf): 違いはありません(変わらない図形 5)");
  });

  it("an item's place joins the current entity and the compared one", () => {
    const moved = diff.items.find((item) => item.kinds.includes("moved"));
    expect(moved).toBeDefined();
    expect(diffItemBounds(moved!, model)).toEqual({ min: { x: 0, y: 0 }, max: { x: 110, y: 100 } });
    const deleted = diff.items.find((item) => item.kinds[0] === "deleted");
    expect(diffItemBounds(deleted!, model)).toEqual({ min: { x: 0, y: 50 }, max: { x: 30, y: 50 } });
  });

  it("marks: added green, changed orange (and the old one faint), deleted red; the filter drops kinds", () => {
    const marks = diffMarksOf(diff, new Set(["added", "deleted", "moved"]));
    expect([...marks.colorById]).toEqual([
      ["a", DIFF_ADDED_COLOR],
      ["m", DIFF_CHANGED_COLOR],
    ].sort((p, q) => (diff.items.findIndex((item) => item.currentId === p[0]) - diff.items.findIndex((item) => item.currentId === q[0]))));
    expect(marks.ghosts.map((ghost) => [ghost.entity.id, ghost.color])).toEqual(
      diff.items.filter((item) => item.other !== null).map((item) => [item.other!.id, item.kinds[0] === "deleted" ? DIFF_DELETED_COLOR : DIFF_CHANGED_COLOR]),
    );
    const onlyAdded = diffMarksOf(diff, new Set(["added"]));
    expect([...onlyAdded.colorById.keys()]).toEqual(["a"]);
    expect(onlyAdded.ghosts).toEqual([]);
  });
});
