// 読み直した図形との比べ方(Phase 22。Codex レビューで強化した点)
import { describe, expect, it } from "vitest";
import type { CadEllipse, CadLine, CadPolyline } from "../../../types/cad";
import { shapeDifference } from "./entityCompare";

const polyline = (vertices: Array<[number, number]>): CadPolyline =>
  ({ id: "p", type: "LWPOLYLINE", layer: "0", color: "#ffffff", vertices: vertices.map(([x, y]) => ({ x, y })), closed: false }) as CadPolyline;
const ellipse = (start: number, end: number, rotation = 0): CadEllipse =>
  ({ id: "e", type: "ELLIPSE", layer: "0", color: "#ffffff", center: { x: 0, y: 0 }, majorRadius: 10, minorRadius: 10, rotation, startParam: start, endParam: end }) as CadEllipse;
const line = (x0: number, y0: number, x1: number, y1: number): CadLine => ({ id: "l", type: "LINE", layer: "0", color: "#ffffff", start: { x: x0, y: y0 }, end: { x: x1, y: y1 } }) as CadLine;

describe("shapeDifference", () => {
  it("checks every point of long point lists with different counts (a spike anywhere is found)", () => {
    const count = 5000;
    const smooth: Array<[number, number]> = Array.from({ length: count }, (_, i) => [i, 0]);
    const finer: Array<[number, number]> = Array.from({ length: count * 2 - 1 }, (_, i) => [i / 2, 0]);
    expect(shapeDifference(polyline(smooth), polyline(finer), "shape")).toBeNull();
    for (const at of [1, 1777, count - 2]) {
      const spiked = finer.map(([x, y], i): [number, number] => (i === at * 2 + 1 ? [x, 50] : [x, y]));
      expect(shapeDifference(polyline(smooth), polyline(spiked), "shape")).toBe("折れ線の頂点");
    }
  });

  it("finds points that are far from where the previous point matched (the other list runs the other way)", () => {
    const count = 2000;
    const forward: Array<[number, number]> = Array.from({ length: count }, (_, i) => [i, 0]);
    const backward: Array<[number, number]> = Array.from({ length: count * 2 - 1 }, (_, i) => [count - 1 - i / 2, 0]);
    expect(shapeDifference(polyline(forward), polyline(backward), "shape")).toBeNull();
  });

  it("compares the start and end directions of circular ellipse arcs (the rotation alone is not fixed)", () => {
    expect(shapeDifference(ellipse(0, Math.PI / 2), ellipse(0, Math.PI / 2), "shape")).toBeNull();
    // 向き + 角度が同じなら、同じ弧
    expect(shapeDifference(ellipse(0, Math.PI / 2), ellipse(-Math.PI / 4, Math.PI / 4, Math.PI / 4), "shape")).toBeNull();
    expect(shapeDifference(ellipse(0, Math.PI / 2), ellipse(0, Math.PI), "shape")).toBe("楕円の範囲");
    expect(shapeDifference(ellipse(0, 2 * Math.PI), ellipse(0, Math.PI), "shape")).toBe("楕円の範囲");
  });

  it("does not allow a visible shift on small figures far from the origin", () => {
    const far = 1e8;
    expect(shapeDifference(line(far, far, far + 1, far), line(far, far, far + 1, far), "shape")).toBeNull();
    expect(shapeDifference(line(far, far, far + 1, far), line(far + 0.01, far, far + 1, far), "shape")).toBe("線の端点");
  });
});
