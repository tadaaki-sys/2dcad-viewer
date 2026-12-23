import { describe, expect, it } from "vitest";
import type { CadConstraint, CadEntity, CadLine } from "../../types/cad";
import { constraintsProblem, nextConstraintId, sameConstraint } from "./constraints";
import { constraintMarksOf } from "./constraintMarks";
import { constraintsUnsatisfied } from "./constraintCheck";
import { solveConstraints } from "./constraintSolve";

const line = (id: string, x1: number, y1: number, x2: number, y2: number): CadLine => ({ id, type: "LINE", layer: "0", color: "#ffffff", start: { x: x1, y: y1 }, end: { x: x2, y: y2 } });
const lookupOf = (lines: readonly CadEntity[]) => {
  const byId = new Map(lines.map((entity) => [entity.id, entity]));
  return (id: string) => byId.get(id);
};
const H = (id: string, a: string): CadConstraint => ({ id, kind: "horizontal", entities: [a] });
const V = (id: string, a: string): CadConstraint => ({ id, kind: "vertical", entities: [a] });
const P = (id: string, a: string, b: string): CadConstraint => ({ id, kind: "parallel", entities: [a, b] });
const R = (id: string, a: string, b: string): CadConstraint => ({ id, kind: "perpendicular", entities: [a, b] });
const angle = (e: CadEntity) => { const l = e as CadLine; return  Math.atan2(l.end.y - l.start.y, l.end.x - l.start.x); };
const length = (e: CadEntity) => { const l = e as CadLine; return  Math.hypot(l.end.x - l.start.x, l.end.y - l.start.y); };

describe("solveConstraints", () => {
  it("水平・垂直: 始点を中心に回し、長さを保つ。座標は丸めの誤差なく横・縦になる", () => {
    const a = line("a", 1, 2, 4, 6);
    const b = line("b", 10, 10, 7, 14);
    const result = solveConstraints({ constraints: [H("K1", "a"), V("K2", "b")], lookup: lookupOf([a, b]), seeds: ["a", "b"] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [na, nb] = result.entities as CadLine[];
    expect(na).toEqual({ ...a, end: { x: 6, y: 2 } });
    // いまの向き(上)に近い方の縦
    expect(nb.start).toEqual(b.start);
    expect(nb.end.x).toBe(10);
    expect(nb.end.y).toBeCloseTo(15, 12);
  });

  it("満たしている線は、直さない", () => {
    const result = solveConstraints({ constraints: [H("K1", "a"), P("K2", "a", "b")], lookup: lookupOf([line("a", 0, 0, 5, 0), line("b", 0, 3, -5, 3)]), seeds: ["a"] });
    expect(result).toEqual({ ok: true, entities: [] });
  });

  it("平行・直交: 1 本目に、2 本目を合わせる(始点を中心に回す)。つながった線にも伝わる", () => {
    const a = line("a", 0, 0, 10, 10);
    const b = line("b", 20, 0, 25, 1);
    const c = line("c", 40, 0, 41, 8);
    const result = solveConstraints({ constraints: [P("K1", "a", "b"), R("K2", "b", "c")], lookup: lookupOf([a, b, c]), seeds: ["a"] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byId = new Map(result.entities.map((l) => [l.id, l]));
    expect(byId.has("a")).toBe(false);
    expect(angle(byId.get("b")!)).toBeCloseTo(Math.PI / 4, 12);
    expect(length(byId.get("b")!)).toBeCloseTo(length(b), 12);
    expect(Math.abs(Math.cos(angle(byId.get("c")!) - Math.PI / 4))).toBeLessThan(1e-12);
    expect((byId.get("c") as CadLine).start).toEqual(c.start);
  });

  it("向きを変えてはいけない線(fixed)が基準になる。片方の端だけ動かした線は、動かした端を保つ", () => {
    // a を 30° に回した(fixed)。b は平行
    const a = line("a", 0, 0, Math.cos(Math.PI / 6) * 10, Math.sin(Math.PI / 6) * 10);
    const b = line("b", 0, 5, 10, 5);
    const r1 = solveConstraints({ constraints: [P("K1", "a", "b")], lookup: lookupOf([a, b]), seeds: ["a"], fixed: new Set(["a"]) });
    expect(r1.ok && r1.entities.map((l) => l.id)).toEqual(["b"]);
    if (r1.ok) expect(angle(r1.entities[0])).toBeCloseTo(Math.PI / 6, 12);

    // 水平の線の終点を上へ動かした → 始点も同じ高さへ
    const h = line("h", 0, 0, 10, 5);
    const r2 = solveConstraints({ constraints: [H("K1", "h")], lookup: lookupOf([h]), seeds: ["h"], movedEnd: new Map([["h", "end"]]) });
    expect(r2).toEqual({ ok: true, entities: [{ ...h, start: { x: 0, y: 5 } }] });
  });

  it("満たせないとき: 拘束どうしの矛盾・fixed の線が水平と食い違う・fixed どうしが食い違う・長さが 0 になる", () => {
    const a = line("a", 0, 0, 10, 0);
    const b = line("b", 0, 5, 0, 10);
    expect(solveConstraints({ constraints: [H("K1", "a"), V("K2", "a")], lookup: lookupOf([a]), seeds: ["a"] })).toMatchObject({ ok: false, error: expect.stringContaining("矛盾") });
    expect(solveConstraints({ constraints: [H("K1", "a"), P("K2", "a", "b"), V("K3", "b")], lookup: lookupOf([a, b]), seeds: ["b"] })).toMatchObject({ ok: false });
    expect(solveConstraints({ constraints: [P("K1", "a", "c"), R("K2", "a", "b"), P("K3", "b", "c")], lookup: lookupOf([a, b, line("c", 0, 0, 1, 1)]), seeds: ["c"] })).toMatchObject({ ok: false });
    const tilted = line("a", 0, 0, 10, 1);
    expect(solveConstraints({ constraints: [H("K1", "a")], lookup: lookupOf([tilted]), seeds: ["a"], fixed: new Set(["a"]) })).toMatchObject({ ok: false, cause: "fixed", error: expect.stringContaining("向きは変えられない") });
    expect(solveConstraints({ constraints: [P("K1", "a", "c")], lookup: lookupOf([a, line("c", 0, 0, 1, 1)]), seeds: ["a"], fixed: new Set(["a", "c"]) })).toMatchObject({ ok: false });
    // 水平の線の終点を、始点の真上へ動かした → 長さが 0 になる
    expect(solveConstraints({ constraints: [H("K1", "a")], lookup: lookupOf([line("a", 0, 0, 0, 5)]), seeds: ["a"], movedEnd: new Map([["a", "end"]]) })).toMatchObject({ ok: false, error: expect.stringContaining("長さが 0") });
  });

  it("起点を含まないまとまり・線の無い拘束は、そのまま。長さ 0 の線は、満たせない(向きが無い)", () => {
    const a = line("a", 0, 0, 3, 4);
    const zero = line("z", 1, 1, 1, 1);
    expect(solveConstraints({ constraints: [H("K1", "a")], lookup: lookupOf([a]), seeds: ["other"] })).toEqual({ ok: true, entities: [] });
    expect(solveConstraints({ constraints: [H("K1", "gone")], lookup: lookupOf([zero]), seeds: ["gone"] })).toEqual({ ok: true, entities: [] });
    expect(solveConstraints({ constraints: [H("K2", "z")], lookup: lookupOf([zero]), seeds: ["z"] })).toMatchObject({ ok: false, cause: "zeroLength" });
    // 平行の相手が長さ 0 でも、満たせない
    expect(solveConstraints({ constraints: [P("K3", "a", "z")], lookup: lookupOf([a, zero]), seeds: ["a"] })).toMatchObject({ ok: false, cause: "zeroLength" });
  });
});

describe("constraintsUnsatisfied (Codex review: 直さずに確かめる)", () => {
  it("いまの形が拘束を満たしていれば null。満たさない・長さ 0・図形が無いは理由を返す", () => {
    const h = line("a", 0, 0, 10, 0);
    const p = line("b", 0, 5, -3, 5);
    expect(constraintsUnsatisfied([H("K1", "a"), P("K2", "a", "b")], lookupOf([h, p]))).toBeNull();
    expect(constraintsUnsatisfied([], lookupOf([]))).toBeNull();
    expect(constraintsUnsatisfied([H("K1", "a"), V("K2", "a")], lookupOf([h]))).toContain("K2(垂直)を満たしていません");
    expect(constraintsUnsatisfied([H("K1", "a")], lookupOf([line("a", 0, 0, 10, 1)]))).toContain("満たしていません");
    expect(constraintsUnsatisfied([P("K1", "a", "c")], lookupOf([h, line("c", 0, 0, 1, 1)]))).not.toBeNull();
    expect(constraintsUnsatisfied([H("K1", "z")], lookupOf([line("z", 1, 1, 1, 1)]))).toContain("長さが 0");
    expect(constraintsUnsatisfied([H("K1", "x")], lookupOf([]))).toContain("図面にありません");
  });
});

describe("constraints table", () => {
  it("形を確かめる(ID・種類・線の数・同じ線・重なり・線であること)", () => {
    const lookup = lookupOf([line("a", 0, 0, 1, 0), line("b", 0, 0, 0, 1), { id: "c", type: "CIRCLE", layer: "0", color: "#ffffff", center: { x: 0, y: 0 }, radius: 1 }]);
    expect(constraintsProblem([H("K1", "a"), P("K2", "a", "b")], lookup)).toBeNull();
    expect(constraintsProblem([H("X1", "a")])).toContain("ID");
    expect(constraintsProblem([H("K1", "a"), V("K1", "b")])).toContain("重なります");
    expect(constraintsProblem([{ id: "K1", kind: "equal" as never, entities: ["a"] }])).toContain("種類");
    expect(constraintsProblem([{ id: "K1", kind: "parallel", entities: ["a"] }])).toContain("図形の指定");
    expect(constraintsProblem([P("K1", "a", "a")])).toContain("同じ図形");
    expect(constraintsProblem([P("K1", "a", "b"), P("K2", "b", "a")])).toContain("同じ拘束");
    // ID に区切りの文字が入っていても、別の拘束を取り違えない(Codex review)
    expect(constraintsProblem([P("K1", "a", "b|c"), P("K2", "a|b", "c")])).toBeNull();
    expect(constraintsProblem([H("K1", "x")], lookup)).toContain("図面にありません");
    expect(constraintsProblem([H("K1", "c")], lookup)).toContain("種類が合いません");
  });

  it("次の ID・同じ拘束・図面の記号", () => {
    expect(nextConstraintId([])).toBe("K1");
    expect(nextConstraintId([H("K3", "a"), V("K10", "b")])).toBe("K11");
    // 番号の上限(9 桁)に達したら、空いている最小の番号(Codex review)
    expect(nextConstraintId([H("K1", "a"), H("K999999999", "b")])).toBe("K2");
    expect(constraintsProblem([H(nextConstraintId([H("K999999999", "b")]), "a"), H("K999999999", "b")])).toBeNull();
    expect(sameConstraint(P("K1", "a", "b"), P("K2", "b", "a"))).toBe(true);
    expect(sameConstraint(P("K1", "a", "b"), R("K2", "a", "b"))).toBe(false);
    const marks = constraintMarksOf([H("K1", "a"), P("K7", "a", "b"), H("K2", "gone")], lookupOf([line("a", 0, 0, 1, 0), line("b", 0, 1, 1, 1)]));
    expect(marks.map((mark) => [mark.lineId, mark.text])).toEqual([
      ["a", "― ∥7"],
      ["b", "∥7"],
    ]);
  });
});
