import { describe, expect, it } from "vitest";
import type { Affine2D, CadEntity, Point2D } from "../../types/cad";
import {
  ARRAY_MAX_ADDED_ENTITIES,
  ARRAY_MAX_ITEMS,
  arrayLimitProblem,
  arrayPathOf,
  pathArrayMatrices,
  pathCountBySpacing,
  pathDistancesByCount,
  pathDistancesBySpacing,
  pointOnPath,
  polarArrayMatrices,
  polarItemAngle,
  rectangularArrayMatrices,
} from "./arrayPattern";
import { applyAffine } from "./transform";

const base = { layer: "0", color: "#ffffff" };
const closeTo = (actual: Point2D, expected: Point2D): void => {
  expect(actual.x).toBeCloseTo(expected.x, 9);
  expect(actual.y).toBeCloseTo(expected.y, 9);
};
const apply = (matrix: Affine2D, point: Point2D): Point2D => applyAffine(matrix, point);

describe("rectangular array", () => {
  it("makes columns × rows − 1 translations, row by row, without the original", () => {
    const matrices = rectangularArrayMatrices(3, 2, 100, 50);
    expect(matrices).toEqual([
      [1, 0, 0, 1, 100, 0],
      [1, 0, 0, 1, 200, 0],
      [1, 0, 0, 1, 0, 50],
      [1, 0, 0, 1, 100, 50],
      [1, 0, 0, 1, 200, 50],
    ]);
  });

  it("negative spacing goes left and down; a single row needs no row spacing", () => {
    expect(rectangularArrayMatrices(2, 2, -10, -20)).toEqual([
      [1, 0, 0, 1, -10, 0],
      [1, 0, 0, 1, 0, -20],
      [1, 0, 0, 1, -10, -20],
    ]);
    expect(rectangularArrayMatrices(4, 1, 25, 0)).toHaveLength(3);
    expect(rectangularArrayMatrices(1, 1, 25, 25)).toEqual([]);
  });
});

describe("polar array", () => {
  const center = { x: 0, y: 0 };

  it("a full turn divides by the count (the last copy does not land on the original)", () => {
    const matrices = polarArrayMatrices({ center, count: 4, fillAngle: Math.PI * 2, rotateItems: true, basePoint: { x: 10, y: 0 } });
    expect(matrices).toHaveLength(3);
    // 90° の倍数は、ちょうどの値になる
    expect(apply(matrices[0], { x: 10, y: 0 })).toEqual({ x: 0, y: 10 });
    expect(apply(matrices[1], { x: 10, y: 0 })).toEqual({ x: -10, y: 0 });
    expect(apply(matrices[2], { x: 10, y: 0 })).toEqual({ x: 0, y: -10 });
  });

  it("a partial angle puts the last item at the end of the angle; negative goes clockwise", () => {
    expect(polarItemAngle(Math.PI / 2, 3, 2)).toBeCloseTo(Math.PI / 2, 12);
    const matrices = polarArrayMatrices({ center, count: 3, fillAngle: -Math.PI / 2, rotateItems: true, basePoint: { x: 10, y: 0 } });
    closeTo(apply(matrices[0], { x: 10, y: 0 }), { x: Math.SQRT1_2 * 10, y: -Math.SQRT1_2 * 10 });
    expect(apply(matrices[1], { x: 10, y: 0 })).toEqual({ x: 0, y: -10 });
  });

  it("without rotation, the items are only moved so that the base point goes round", () => {
    const matrices = polarArrayMatrices({ center, count: 4, fillAngle: Math.PI * 2, rotateItems: false, basePoint: { x: 10, y: 0 } });
    expect(matrices[0]).toEqual([1, 0, 0, 1, -10, 10]);
    expect(matrices[1]).toEqual([1, 0, 0, 1, -20, 0]);
  });
});

describe("path of an entity", () => {
  it("a line starts at the end nearer to the click", () => {
    const line: CadEntity = { ...base, id: "l", type: "LINE", start: { x: 0, y: 0 }, end: { x: 100, y: 0 } };
    expect(pointOnPath(arrayPathOf(line, { x: 10, y: 1 })!, 0).point).toEqual({ x: 0, y: 0 });
    const reversed = arrayPathOf(line, { x: 90, y: 1 })!;
    expect(pointOnPath(reversed, 0)).toEqual({ point: { x: 100, y: 0 }, angle: Math.PI });
    expect(reversed.length).toBe(100);
  });

  it("an arc runs counter-clockwise, or clockwise from the end nearer to the click", () => {
    const arc: CadEntity = { ...base, id: "a", type: "ARC", center: { x: 0, y: 0 }, radius: 10, startAngle: 0, endAngle: Math.PI / 2 };
    const path = arrayPathOf(arc, { x: 10, y: 0 })!;
    expect(path.length).toBeCloseTo(5 * Math.PI, 12);
    closeTo(pointOnPath(path, path.length).point, { x: 0, y: 10 });
    expect(pointOnPath(path, 0).angle).toBeCloseTo(Math.PI / 2, 12);
    const back = arrayPathOf(arc, { x: 0, y: 10 })!;
    closeTo(pointOnPath(back, 0).point, { x: 0, y: 10 });
    expect(pointOnPath(back, 0).angle).toBeCloseTo(0, 12);
  });

  it("a circle is closed and starts at the point nearest to the click", () => {
    const circle: CadEntity = { ...base, id: "c", type: "CIRCLE", center: { x: 0, y: 0 }, radius: 10 };
    const path = arrayPathOf(circle, { x: 0, y: 30 })!;
    expect(path.closed).toBe(true);
    closeTo(pointOnPath(path, 0).point, { x: 0, y: 10 });
  });

  it("a polyline walks its segments (zero-length ones are skipped); an open one may start from the last vertex", () => {
    const polyline: CadEntity = { ...base, id: "p", type: "LWPOLYLINE", closed: false, vertices: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }] };
    const path = arrayPathOf(polyline, { x: 0, y: 0 })!;
    expect(path.segments).toHaveLength(2);
    expect(path.length).toBe(150);
    expect(pointOnPath(path, 120)).toEqual({ point: { x: 100, y: 20 }, angle: Math.PI / 2 });
    // ちょうど角の位置は、手前の区間の終わり(向きも手前の区間)
    expect(pointOnPath(path, 100)).toEqual({ point: { x: 100, y: 0 }, angle: 0 });
    // 角のごくわずか先(丸め誤差)も、手前の区間の向き。はっきり先なら、次の区間の向き
    expect(pointOnPath(path, 100 * (1 + 1e-12)).angle).toBe(0);
    expect(pointOnPath(path, 100.001).angle).toBe(Math.PI / 2);
    const reversed = arrayPathOf(polyline, { x: 100, y: 49 })!;
    expect(pointOnPath(reversed, 0).point).toEqual({ x: 100, y: 50 });
  });

  it("a closed polyline includes the closing segment; a zero-length path or another type is not a path", () => {
    const square: CadEntity = { ...base, id: "s", type: "LWPOLYLINE", closed: true, vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] };
    expect(arrayPathOf(square)!.length).toBe(40);
    expect(arrayPathOf({ ...base, id: "z", type: "LINE", start: { x: 1, y: 1 }, end: { x: 1, y: 1 } })).toBeNull();
    expect(arrayPathOf({ ...base, id: "t", type: "POINT", position: { x: 0, y: 0 } } as unknown as CadEntity)).toBeNull();
  });
});

describe("placing along a path", () => {
  const line: CadEntity = { ...base, id: "l", type: "LINE", start: { x: 0, y: 0 }, end: { x: 100, y: 0 } };
  const circle: CadEntity = { ...base, id: "c", type: "CIRCLE", center: { x: 0, y: 0 }, radius: 10 };

  it("by count: an open path has both ends, a closed one divides the whole turn", () => {
    expect(pathDistancesByCount(arrayPathOf(line)!, 5)).toEqual([0, 25, 50, 75, 100]);
    const circular = arrayPathOf(circle)!;
    const distances = pathDistancesByCount(circular, 4);
    expect(distances).toHaveLength(4);
    expect(distances[3]).toBeCloseTo(circular.length * 0.75, 12);
  });

  it("by spacing: up to the end of an open path (an exact fit includes the end); a closed one never repeats the start", () => {
    const path = arrayPathOf(line)!;
    expect(pathDistancesBySpacing(path, 30)).toEqual([0, 30, 60, 90]);
    expect(pathDistancesBySpacing(path, 25)).toEqual([0, 25, 50, 75, 100]);
    expect(pathCountBySpacing(path, 0.1)).toBe(1001);
    const circular = arrayPathOf(circle)!;
    expect(pathCountBySpacing(circular, circular.length / 4)).toBe(4);
    expect(pathCountBySpacing(circular, circular.length / 4.5)).toBe(5);
    expect(pathCountBySpacing(circular, circular.length * 2)).toBe(1);
  });

  it("the copies keep their offset from the start; aligned copies also turn with the path", () => {
    const polyline: CadEntity = { ...base, id: "p", type: "LWPOLYLINE", closed: false, vertices: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] };
    const path = arrayPathOf(polyline, { x: 0, y: 0 })!;
    const item = { x: 0, y: 10 }; // 経路の始点の 10 上(進む向きの左)
    const plain = pathArrayMatrices(path, [0, 50, 150], false);
    expect(plain).toHaveLength(2);
    expect(apply(plain[1], item)).toEqual({ x: 100, y: 60 });
    const aligned = pathArrayMatrices(path, [0, 50, 150], true);
    closeTo(apply(aligned[0], item), { x: 50, y: 10 });
    // 上向きの区間では、進む向きの左は -X の側
    closeTo(apply(aligned[1], item), { x: 90, y: 50 });
  });
});

describe("limits", () => {
  it("refuses too many items or too many added entities", () => {
    expect(arrayLimitProblem(ARRAY_MAX_ITEMS, 1)).toBeNull();
    expect(arrayLimitProblem(ARRAY_MAX_ITEMS + 1, 1)).toContain("並べる数が多すぎます");
    expect(arrayLimitProblem(101, ARRAY_MAX_ADDED_ENTITIES / 100)).toBeNull();
    expect(arrayLimitProblem(102, ARRAY_MAX_ADDED_ENTITIES / 100)).toContain("追加する図形が多すぎます");
  });
});
