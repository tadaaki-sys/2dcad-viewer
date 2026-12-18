// パネルで隠れない領域(Phase 31)
import { describe, expect, it } from "vitest";
import { freeRegion } from "./freeRegion";

const rect = (x0: number, y0: number, x1: number, y1: number) => ({ min: { x: x0, y: y0 }, max: { x: x1, y: y1 } });

describe("free region", () => {
  it("is the whole screen when nothing covers it or the cover is outside", () => {
    expect(freeRegion(1000, 600, null)).toEqual({ x: 0, y: 0, width: 1000, height: 600 });
    expect(freeRegion(1000, 600, rect(-300, 0, -10, 600))).toEqual({ x: 0, y: 0, width: 1000, height: 600 });
  });

  it("picks the widest strip beside the cover: right of a left panel, below a top panel", () => {
    expect(freeRegion(1000, 600, rect(10, 10, 400, 500))).toEqual({ x: 400, y: 0, width: 600, height: 600 });
    expect(freeRegion(1000, 600, rect(0, 0, 1000, 200))).toEqual({ x: 0, y: 200, width: 1000, height: 400 });
  });

  it("falls back to the whole screen when every strip is too narrow", () => {
    expect(freeRegion(600, 500, rect(10, 10, 590, 450))).toEqual({ x: 0, y: 0, width: 600, height: 500 });
  });
});
