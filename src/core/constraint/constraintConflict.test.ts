// 拘束の矛盾の検出(Phase 37): 食い違う最小の組・動かさない図形・時間の上限
import { describe, expect, it } from "vitest";
import type { CadConstraint, CadEntity, CadLine } from "../../types/cad";
import { findConstraintConflict } from "./constraintConflict";
import { solveConstraints } from "./constraintSolve";

const line = (id: string, x1: number, y1: number, x2: number, y2: number): CadLine => ({ id, type: "LINE", layer: "0", color: "#ffffff", start: { x: x1, y: y1 }, end: { x: x2, y: y2 } });
const lookupOf = (entities: CadEntity[]) => {
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  return (id: string) => byId.get(id);
};
const k = (id: string, kind: CadConstraint["kind"], ...entities: string[]): CadConstraint => ({ id, kind, entities });
const ids = (constraints: readonly CadConstraint[]) => constraints.map((constraint) => constraint.id);

describe("食い違う最小の組", () => {
  const lines = [line("n1", 0, 0, 10, 1), line("n2", 0, 5, 10, 6), line("n3", 0, 9, 1, 19), line("n4", 20, 0, 30, 0)];

  it("解ける入力は null", () => {
    expect(findConstraintConflict({ constraints: [k("K1", "horizontal", "n1"), k("K2", "parallel", "n1", "n2")], lookup: lookupOf(lines), seeds: ["n1"] })).toBeNull();
  });

  it("つながった拘束のうち、食い違うものだけを残す(水平 — 平行 — 垂直。直交でつながった線は関係しない)", () => {
    const constraints = [k("K1", "horizontal", "n1"), k("K2", "parallel", "n1", "n2"), k("K4", "perpendicular", "n2", "n3"), k("K3", "vertical", "n2"), k("K5", "horizontal", "n4")];
    const found = findConstraintConflict({ constraints, lookup: lookupOf(lines), seeds: ["n1"] });
    expect(found).not.toBeNull();
    expect(ids(found!.constraints)).toEqual(["K1", "K2", "K3"]);
    expect(found!.pinned).toEqual([]);
    expect(found!.partial).toBe(false);
  });

  it("動かさない図形が原因なら、その図形も返す(向きを変えられない線に、水平)", () => {
    const constraints = [k("K1", "horizontal", "n1"), k("K2", "parallel", "n2", "n3")];
    const found = findConstraintConflict({ constraints, lookup: lookupOf(lines), seeds: ["n1"], fixed: new Set(["n1", "n4"]) });
    expect(ids(found!.constraints)).toEqual(["K1"]);
    expect(found!.pinned).toEqual(["n1"]);
  });

  it("2 本とも動かせない平行: 動かさない図形は 2 本とも原因", () => {
    const found = findConstraintConflict({ constraints: [k("K1", "parallel", "n1", "n3")], lookup: lookupOf(lines), seeds: ["n1"], fixed: new Set(["n1", "n3"]) });
    expect(ids(found!.constraints)).toEqual(["K1"]);
    expect(found!.pinned).toEqual(["n1", "n3"]);
  });

  it("1 本だけ動かせなければ、もう 1 本を合わせて解けるので、その組は返さない(どちらか一方を外せば解ける = 2 本とも原因)", () => {
    const found = findConstraintConflict({ constraints: [k("K1", "parallel", "n1", "n3")], lookup: lookupOf(lines), seeds: ["n1"], fixed: new Set(["n1"]) });
    expect(found).toBeNull();
  });

  it("時間の上限を超えたら、そこまでの組を partial で返す(組は、なお解けない)", () => {
    let clock = 0;
    const constraints = [k("K1", "horizontal", "n1"), k("K2", "parallel", "n1", "n2"), k("K4", "perpendicular", "n2", "n3"), k("K3", "vertical", "n2")];
    const found = findConstraintConflict({ constraints, lookup: lookupOf(lines), seeds: ["n1"] }, { budgetMs: 1, now: () => (clock += 1) });
    expect(found!.partial).toBe(true);
    expect(ids(found!.constraints)).toEqual(expect.arrayContaining(["K1", "K2", "K3"]));
  });

  it("拘束が多いまとまりでも、塊ごとに外して、少ない回数で絞る", () => {
    // 長い平行の鎖(200 本)の両端に、水平と垂直
    const chain: CadLine[] = [];
    const constraints: CadConstraint[] = [k("K1", "horizontal", "c0")];
    for (let i = 0; i < 200; i++) {
      chain.push(line(`c${i}`, 0, i * 10, 10, i * 10 + 1));
      if (i > 0) constraints.push(k(`K${i + 1}`, "parallel", `c${i - 1}`, `c${i}`));
    }
    constraints.push(k("K999", "vertical", "c199"), k("K1000", "horizontal", "c100"));
    const started = performance.now();
    const found = findConstraintConflict({ constraints, lookup: lookupOf(chain), seeds: ["c0"] });
    expect(performance.now() - started).toBeLessThan(5000);
    expect(found!.partial).toBe(false);
    // 水平(K1 か K1000)の 1 つと、垂直と、その間の平行の鎖。最小(どれか 1 つを外せば解ける)だが、いちばん小さい組とは限らない
    expect(ids(found!.constraints)).toContain("K999");
    expect(ids(found!.constraints).filter((id) => id === "K1" || id === "K1000")).toHaveLength(1);
    const set = found!.constraints;
    for (const drop of [0, Math.floor(set.length / 2), set.length - 1]) {
      expect(solveConstraints({ constraints: set.filter((_, i) => i !== drop), lookup: lookupOf(chain), seeds: ["c0"] }).ok).toBe(true);
    }
  });
});
