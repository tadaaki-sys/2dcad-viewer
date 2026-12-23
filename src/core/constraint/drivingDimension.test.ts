// 駆動寸法(Phase 36)の決まり: 測り方・角度の向き・表の形・向きの解き方(任意の角)
import { describe, expect, it } from "vitest";
import type { CadConstraint, CadDimension, CadEntity, CadLine } from "../../types/cad";
import { constraintProblem } from "./constraintCheck";
import { constraintsProblem } from "./constraints";
import { solveConstraints } from "./constraintSolve";
import { angleTarget, angularSideOf, drivingEntitiesOf, drivingSpecOf, measureDriving, normalizeHalfTurn, rotateVector } from "./drivingDimension";

const base = { layer: "0", color: "#ffffff" };
const VALUES = { textHeight: 2.5, arrowSize: 2.5, decimals: 1, angleDecimals: 1, unit: "mm", showUnit: true, extensionOffset: 1 } as const;
const line = (id: string, x1: number, y1: number, x2: number, y2: number): CadLine => ({ ...base, id, type: "LINE", start: { x: x1, y: y1 }, end: { x: x2, y: y2 } });
const lookupOf = (entities: CadEntity[]) => {
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  return (id: string) => byId.get(id);
};
const angular = (id: string, a: string, b: string, p1: [number, number], p2: [number, number], p3: [number, number]): CadDimension => ({
  ...base,
  id,
  type: "DIMENSION",
  kind: "angular",
  p1: { x: p1[0], y: p1[1] },
  p2: { x: p2[0], y: p2[1] },
  p3: { x: p3[0], y: p3[1] },
  position: { x: 0, y: 0 },
  values: VALUES,
  refs: [
    { slot: "line1", id: a, anchor: { kind: "whole" } },
    { slot: "line2", id: b, anchor: { kind: "whole" } },
  ],
});

describe("測り方", () => {
  it("向きの角は [0, π) にそろえ、90° の倍数はちょうどに回す", () => {
    expect(normalizeHalfTurn(-Math.PI / 4)).toBeCloseTo((3 * Math.PI) / 4, 12);
    expect(normalizeHalfTurn(Math.PI)).toBe(0);
    expect(rotateVector({ x: 1, y: 0 }, Math.PI / 2)).toEqual({ x: -0, y: 1 });
    expect(rotateVector({ x: 3, y: 4 }, -Math.PI)).toEqual({ x: -3, y: -4 });
    expect(angleTarget(-1, Math.PI / 3)).toBeCloseTo((2 * Math.PI) / 3, 12);
  });

  it("水平の寸法は寸法線の向きの距離、平行の寸法は 2 点の距離", () => {
    const l = line("n1", 0, 0, 30, 40);
    const dimension: CadDimension = {
      ...base,
      id: "d1",
      type: "DIMENSION",
      kind: "linear",
      rotation: 0,
      p1: l.start,
      p2: l.end,
      position: { x: 0, y: -5 },
      values: VALUES,
      refs: [
        { slot: "p1", id: "n1", anchor: { kind: "start" } },
        { slot: "p2", id: "n1", anchor: { kind: "end" } },
      ],
    };
    const lookup = lookupOf([l, dimension]);
    const constraint: CadConstraint = { id: "K1", kind: "dimension", entities: ["d1", "n1"], value: 30 };
    const spec = drivingSpecOf(constraint, lookup);
    if (typeof spec === "string") throw new Error(spec);
    expect(measureDriving(spec, undefined)).toBe(30);
    const alignedSpec = drivingSpecOf(constraint, lookupOf([l, { ...dimension, kind: "aligned" }]));
    if (typeof alignedSpec === "string") throw new Error(alignedSpec);
    expect(measureDriving(alignedSpec, undefined)).toBe(50);
    expect(constraintProblem(constraint, lookup)).toBeNull();
    expect(constraintProblem({ ...constraint, value: 31 }, lookup)).toContain("満たしていません");
  });

  it("角度の向き: 寸法の 1 本目の腕から 2 本目の腕へ、反時計回りなら 1。測る角は、その向きに回った角", () => {
    const a = line("n1", 0, 0, 10, 0);
    const b = line("n2", 0, 0, 10, 10);
    const ccw = angular("d1", "n1", "n2", [0, 0], [10, 0], [10, 10]);
    expect(angularSideOf(ccw)).toBe(1);
    expect(angularSideOf(angular("d1", "n1", "n2", [0, 0], [10, 10], [10, 0]))).toBe(-1);
    const lookup = lookupOf([a, b, ccw]);
    const spec = drivingSpecOf({ id: "K1", kind: "dimension", entities: ["d1", "n1", "n2"], side: 1, value: 1 }, lookup);
    if (typeof spec === "string") throw new Error(spec);
    expect(measureDriving(spec, 1)).toBeCloseTo(Math.PI / 4, 12);
    expect(measureDriving(spec, -1)).toBeCloseTo((3 * Math.PI) / 4, 12);
  });
});

describe("表の形", () => {
  const l = line("n1", 0, 0, 10, 0);
  const aligned: CadDimension = {
    ...base,
    id: "d1",
    type: "DIMENSION",
    kind: "aligned",
    p1: l.start,
    p2: l.end,
    position: { x: 5, y: -5 },
    values: VALUES,
    refs: [
      { slot: "p1", id: "n1", anchor: { kind: "start" } },
      { slot: "p2", id: "n1", anchor: { kind: "end" } },
    ],
  };
  const lookup = lookupOf([l, aligned]);

  it("寸法の参照から、拘束の図形の並びを決める(重なりは 1 つ)", () => {
    expect(drivingEntitiesOf(aligned, lookup)).toEqual(["d1", "n1"]);
    expect(drivingEntitiesOf({ ...aligned, refs: [] })).toContain("関連付いていない");
    expect(drivingEntitiesOf({ ...aligned, refs: [{ ...aligned.refs![0], broken: true }, aligned.refs![1]] })).toContain("切れています");
  });

  it("値・図形の並び・角度の向きを確かめる", () => {
    const ok: CadConstraint = { id: "K1", kind: "dimension", entities: ["d1", "n1"], value: 10 };
    expect(constraintsProblem([ok], lookup)).toBeNull();
    expect(constraintsProblem([{ ...ok, value: 0 }])).toContain("値が正しくありません");
    expect(constraintsProblem([{ ...ok, value: undefined }])).toContain("値が正しくありません");
    expect(constraintsProblem([{ ...ok, entities: ["d1", "n1", "n1"] }])).toContain("同じ図形");
    expect(constraintsProblem([{ ...ok, side: 1 }], lookup)).toContain("角度の向き");
    expect(constraintsProblem([{ ...ok, entities: ["d1", "n9"] }], lookupOf([l, aligned, line("n9", 0, 0, 1, 1)]))).toContain("拘束の図形と合いません");
    expect(constraintsProblem([ok, { ...ok, id: "K2" }])).toContain("同じ拘束");
    // ほかの種類には、値を付けられない
    expect(constraintsProblem([{ id: "K1", kind: "horizontal", entities: ["n1"], value: 3 }])).toContain("値を指定できません");
  });
});

describe("向きの解き方(任意の角)", () => {
  const a = line("n1", 0, 0, 10, 0);
  const b = line("n2", 0, 0, 10, 10);
  const c = line("n3", 0, 5, 10, 5);
  const dimension = angular("d1", "n1", "n2", [0, 0], [10, 0], [10, 10]);
  const k = (value: number): CadConstraint => ({ id: "K1", kind: "dimension", entities: ["d1", "n1", "n2"], side: 1, value });

  it("1 本目を動かさず、2 本目を、寸法の側へ回す", () => {
    const result = solveConstraints({ constraints: [k(Math.PI / 3)], lookup: lookupOf([a, b, dimension]), seeds: ["n1", "n2"], fixed: new Set(["n1"]) });
    expect(result.ok).toBe(true);
    const turned = (result as { ok: true; entities: CadEntity[] }).entities[0] as CadLine;
    expect(turned.end.x).toBeCloseTo(Math.SQRT2 * 10 * 0.5, 9);
    expect(turned.end.y).toBeCloseTo(Math.SQRT2 * 10 * Math.sin(Math.PI / 3), 9);
  });

  it("平行の拘束と食い違う角度は、矛盾として断る", () => {
    const parallel: CadConstraint = { id: "K2", kind: "parallel", entities: ["n1", "n3"] };
    const parallel2: CadConstraint = { id: "K3", kind: "parallel", entities: ["n3", "n2"] };
    const result = solveConstraints({ constraints: [k(Math.PI / 4), parallel, parallel2], lookup: lookupOf([a, b, c, dimension]), seeds: ["n1"] });
    expect(result).toMatchObject({ ok: false, cause: "conflict", error: expect.stringContaining("2 つの違う向き") });
  });

  it("水平の拘束と組み合わせると、地面からの角になる", () => {
    const horizontal: CadConstraint = { id: "K2", kind: "horizontal", entities: ["n1"] };
    const tilted = line("n1", 0, 0, 10, 1);
    const result = solveConstraints({ constraints: [k(Math.PI / 2), horizontal], lookup: lookupOf([tilted, b, dimension]), seeds: ["n1"] });
    expect(result.ok).toBe(true);
    const lines = new Map((result as { ok: true; entities: CadEntity[] }).entities.map((entity) => [entity.id, entity as CadLine]));
    expect(lines.get("n1")!.end.y).toBe(0);
    expect(lines.get("n2")!.end.x).toBe(0);
  });
});
