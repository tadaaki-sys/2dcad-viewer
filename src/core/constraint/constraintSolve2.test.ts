// 拘束の第 2 段(Phase 35: 同心・接線・一致)の解き方。四角形(一致 + 水平・垂直)・フィレット状(一致 + 接線)・止まること
import { describe, expect, it } from "vitest";
import type { CadArc, CadCircle, CadConstraint, CadConstraintPoint, CadEntity, CadLine } from "../../types/cad";
import { constraintProblem, constraintsUnsatisfied } from "./constraintCheck";
import { constraintsProblem } from "./constraints";
import { constraintMarksOf } from "./constraintMarks";
import { solveConstraints } from "./constraintSolve";

const line = (id: string, x1: number, y1: number, x2: number, y2: number, layer = "0"): CadLine => ({ id, type: "LINE", layer, color: "#ffffff", start: { x: x1, y: y1 }, end: { x: x2, y: y2 } });
const circle = (id: string, x: number, y: number, r: number): CadCircle => ({ id, type: "CIRCLE", layer: "0", color: "#ffffff", center: { x, y }, radius: r });
const arc = (id: string, x: number, y: number, r: number, a0: number, a1: number): CadArc => ({ id, type: "ARC", layer: "0", color: "#ffffff", center: { x, y }, radius: r, startAngle: a0, endAngle: a1 });
const H = (id: string, a: string): CadConstraint => ({ id, kind: "horizontal", entities: [a] });
const V = (id: string, a: string): CadConstraint => ({ id, kind: "vertical", entities: [a] });
const C = (id: string, a: string, b: string): CadConstraint => ({ id, kind: "concentric", entities: [a, b] });
const T = (id: string, a: string, b: string, side: 1 | -1): CadConstraint => ({ id, kind: "tangent", entities: [a, b], side });
const P = (id: string, a: string, pa: CadConstraintPoint, b: string, pb: CadConstraintPoint): CadConstraint => ({ id, kind: "coincident", entities: [a, b], points: [pa, pb] });

/** 図形の表と、解いた結果を当てた図形 */
function world(entities: readonly CadEntity[]) {
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  return {
    lookup: (id: string) => byId.get(id),
    apply(result: { ok: true; entities: CadEntity[] } | { ok: false }) {
      if (result.ok) for (const entity of result.entities) byId.set(entity.id, entity);
    },
    get: <T extends CadEntity>(id: string) => byId.get(id) as T,
  };
}

describe("同心・接線・一致(1 つずつ)", () => {
  it("同心: 動かした円に、相手の円が付いてくる(平行移動。半径は変えない)", () => {
    const w = world([circle("a", 10, 20, 5), circle("b", 0, 0, 3)]);
    const constraints = [C("K1", "a", "b")];
    const result = solveConstraints({ constraints, lookup: w.lookup, seeds: ["a"], fixed: new Set(["a"]) });
    expect(result).toEqual({ ok: true, entities: [circle("b", 10, 20, 3)] });
    // 両方とも動かせなければ、断る
    expect(solveConstraints({ constraints, lookup: w.lookup, seeds: ["a"], fixed: new Set(["a", "b"]) })).toMatchObject({ ok: false, cause: "fixed" });
  });

  it("接線(線と円): 円を線の法線の向きへ動かす。付けたときの側を保つ。円が動かせなければ線を平行移動する", () => {
    const w = world([line("l", 0, 0, 10, 0), circle("c", 5, 8, 3)]);
    const left = [T("K1", "l", "c", 1)];
    const moved = solveConstraints({ constraints: left, lookup: w.lookup, seeds: ["l"], fixed: new Set(["l"]) });
    expect(moved.ok && moved.entities).toEqual([circle("c", 5, 3, 3)]);
    const right = solveConstraints({ constraints: [T("K1", "l", "c", -1)], lookup: w.lookup, seeds: ["l"], fixed: new Set(["l"]) });
    expect(right.ok && right.entities).toEqual([circle("c", 5, -3, 3)]);
    const lineMoves = solveConstraints({ constraints: left, lookup: w.lookup, seeds: ["c"], fixed: new Set(["c"]) });
    expect(lineMoves.ok && lineMoves.entities).toEqual([line("l", 0, 5, 10, 5)]);
  });

  it("接線(円どうし): 外側 = 半径の和、内側 = 半径の差の距離へ、中心を結ぶ向きに動かす。中心が重なると向きが決まらない", () => {
    const w = world([circle("a", 0, 0, 5), circle("b", 20, 0, 3)]);
    const outside = solveConstraints({ constraints: [T("K1", "a", "b", 1)], lookup: w.lookup, seeds: ["a"], fixed: new Set(["a"]) });
    expect(outside.ok && outside.entities).toEqual([circle("b", 8, 0, 3)]);
    const inside = solveConstraints({ constraints: [T("K1", "a", "b", -1)], lookup: w.lookup, seeds: ["a"], fixed: new Set(["a"]) });
    expect(inside.ok && inside.entities).toEqual([circle("b", 2, 0, 3)]);
    const same = world([circle("a", 0, 0, 5), circle("b", 0, 0, 3)]);
    expect(solveConstraints({ constraints: [T("K1", "a", "b", 1)], lookup: same.lookup, seeds: ["a"], fixed: new Set(["a"]) })).toMatchObject({ ok: false, cause: "unsolved" });
  });

  it("一致: 線の端は伸び縮み(その端だけ動く)、円・円弧はまるごと平行移動。編集で動かした端は動かさない", () => {
    const w = world([line("a", 0, 0, 10, 0), line("b", 12, 3, 20, 3), circle("c", 30, 30, 2), arc("r", 0, 0, 5, 0, Math.PI / 2)]);
    const toLine = solveConstraints({ constraints: [P("K1", "a", "end", "b", "start")], lookup: w.lookup, seeds: ["a"], movedEnd: new Map([["a", "end"]]) });
    expect(toLine.ok && toLine.entities).toEqual([line("b", 10, 0, 20, 3)]);
    const toCircle = solveConstraints({ constraints: [P("K1", "a", "end", "c", "center")], lookup: w.lookup, seeds: ["a"], fixed: new Set(["a"]) });
    expect(toCircle.ok && toCircle.entities).toEqual([circle("c", 10, 0, 2)]);
    // 円弧の始点(角度 0 = (5,0))を、線の始点 (0,0) へ → 円弧の中心が (-5,0) へ
    const toArc = solveConstraints({ constraints: [P("K1", "a", "start", "r", "start")], lookup: w.lookup, seeds: ["a"], fixed: new Set(["a"]) });
    expect(toArc.ok && (toArc.entities[0] as CadArc).center).toEqual({ x: -5, y: 0 });
    // 相手の端を編集で動かしていれば、基準(ここでは a)の端の方を動かす
    const reverse = solveConstraints({ constraints: [P("K1", "a", "end", "b", "start")], lookup: w.lookup, seeds: ["b"], movedEnd: new Map([["b", "start"]]) });
    expect(reverse.ok && reverse.entities).toEqual([line("a", 0, 0, 12, 3)]);
  });
});

describe("組み合わせ", () => {
  // 四角形 A(0,0) B(10,0) C(10,5) D(0,5)。辺 AB・CD は水平、BC・DA は垂直、角は一致
  const rectangle = () => [line("ab", 0, 0, 10, 0), line("bc", 10, 0, 10, 5), line("cd", 10, 5, 0, 5), line("da", 0, 5, 0, 0)];
  const rectangleConstraints: CadConstraint[] = [
    H("K1", "ab"),
    V("K2", "bc"),
    H("K3", "cd"),
    V("K4", "da"),
    P("K5", "ab", "end", "bc", "start"),
    P("K6", "bc", "end", "cd", "start"),
    P("K7", "cd", "end", "da", "start"),
    P("K8", "da", "end", "ab", "start"),
  ];

  it("四角形: 角 B を (12,2) へ動かすと、四角形のまま(A(0,2) B(12,2) C(12,5) D(0,5))", () => {
    const w = world(rectangle());
    // 辺 ab の終点だけを動かした
    const edited = line("ab", 0, 0, 12, 2);
    const lookup = (id: string) => (id === "ab" ? edited : w.lookup(id));
    const result = solveConstraints({ constraints: rectangleConstraints, lookup, seeds: ["ab"], movedEnd: new Map([["ab", "end"]]) });
    expect(result.ok).toBe(true);
    w.apply(result);
    if (result.ok && !result.entities.some((entity) => entity.id === "ab")) w.apply({ ok: true, entities: [edited] });
    expect(w.get<CadLine>("ab")).toEqual(line("ab", 0, 2, 12, 2));
    expect(w.get<CadLine>("bc")).toEqual(line("bc", 12, 2, 12, 5));
    expect(w.get<CadLine>("cd")).toEqual(line("cd", 12, 5, 0, 5));
    expect(w.get<CadLine>("da")).toEqual(line("da", 0, 5, 0, 2));
    expect(constraintsUnsatisfied(rectangleConstraints, w.lookup)).toBeNull();
  });

  it("四角形: 辺 ab をまるごと (0,-3) 動かすと、縦の辺が伸びる", () => {
    const w = world(rectangle());
    const edited = line("ab", 0, -3, 10, -3);
    const lookup = (id: string) => (id === "ab" ? edited : w.lookup(id));
    const result = solveConstraints({ constraints: rectangleConstraints, lookup, seeds: ["ab"], fixed: new Set(["ab"]) });
    expect(result.ok).toBe(true);
    w.apply(result);
    expect(w.get<CadLine>("bc")).toEqual(line("bc", 10, -3, 10, 5));
    expect(w.get<CadLine>("da")).toEqual(line("da", 0, 5, 0, -3));
    expect(w.get<CadLine>("cd")).toEqual(line("cd", 10, 5, 0, 5));
  });

  it("四角形: 向かいの辺がロック(動かせない)で、辺 ab を傾けられない形にすると断る", () => {
    const w = world(rectangle());
    // ab の終点を上へ(水平を保つには始点も上がる)。da も cd も動かせない → da の終点(ab の始点)と食い違う
    const edited = line("ab", 0, 0, 12, 2);
    const lookup = (id: string) => (id === "ab" ? edited : w.lookup(id));
    const result = solveConstraints({ constraints: rectangleConstraints, lookup, seeds: ["ab"], movedEnd: new Map([["ab", "end"]]), fixed: new Set(["da", "cd"]) });
    expect(result.ok).toBe(false);
  });

  // フィレット状: L1(水平)— 円弧(中心 (0,5)、半径 5、-90°〜0°)— L2(垂直)。両方の継ぎ目で一致と接線
  const fillet = () => [line("l1", -10, 0, 0, 0), arc("r", 0, 5, 5, -Math.PI / 2, 0), line("l2", 5, 5, 5, 15)];
  const filletConstraints: CadConstraint[] = [H("K1", "l1"), V("K2", "l2"), P("K3", "l1", "end", "r", "start"), T("K4", "l1", "r", 1), P("K5", "r", "end", "l2", "start"), T("K6", "l2", "r", 1)];

  it("フィレット状: L1 を動かすと、円弧が付いてきて、L2 が伸び縮みする(すべての拘束を満たす)", () => {
    const w = world(fillet());
    expect(constraintsUnsatisfied(filletConstraints, w.lookup)).toBeNull();
    const edited = line("l1", -10, -2, 0, -2);
    const lookup = (id: string) => (id === "l1" ? edited : w.lookup(id));
    const result = solveConstraints({ constraints: filletConstraints, lookup, seeds: ["l1"], fixed: new Set(["l1"]) });
    expect(result.ok).toBe(true);
    w.apply(result);
    w.apply({ ok: true, entities: [edited] });
    expect(w.get<CadArc>("r").center.y).toBeCloseTo(3, 12);
    expect(w.get<CadLine>("l2").start.y).toBeCloseTo(3, 12);
    expect(constraintsUnsatisfied(filletConstraints, w.lookup)).toBeNull();
  });

  it("フィレット状: L2 も動かせないと、円弧が行ったり来たりして満たせない → 上限で止まって断る(無限に繰り返さない)", () => {
    const w = world(fillet());
    const edited = line("l1", -10, -2, 0, -2);
    const lookup = (id: string) => (id === "l1" ? edited : w.lookup(id));
    const result = solveConstraints({ constraints: filletConstraints, lookup, seeds: ["l1"], fixed: new Set(["l1", "l2"]) });
    expect(result).toMatchObject({ ok: false });
    expect(["unsolved", "fixed"]).toContain(result.ok ? null : result.cause);
  });

  it("向きの拘束だけのまとまりは、第 1 段と同じ(向きの拘束に、位置の拘束が混ざっても取り違えない)", () => {
    const w = world([line("a", 0, 0, 10, 1), circle("c", 0, 0, 1), circle("d", 5, 5, 1)]);
    const result = solveConstraints({ constraints: [H("K1", "a"), C("K2", "c", "d")], lookup: w.lookup, seeds: ["a"] });
    expect(result.ok && result.entities.map((entity) => entity.id)).toEqual(["a"]);
  });
});

describe("Codex review の指摘", () => {
  it("同じ半径の円の内側の接線は、満たしていない(付けたあとに半径を変えて重なる編集を通さない)", () => {
    const w = world([circle("a", 0, 0, 5), circle("b", 0, 0, 5)]);
    expect(constraintProblem(T("K1", "a", "b", -1), w.lookup)).toContain("同じ半径");
    const apart = world([circle("a", 0, 0, 5), circle("b", 2, 0, 5)]);
    expect(solveConstraints({ constraints: [T("K1", "a", "b", -1)], lookup: apart.lookup, seeds: ["a"], fixed: new Set(["a"]) })).toMatchObject({ ok: false, error: expect.stringContaining("同じ半径") });
  });

  it("向きの拘束だけでも、最後に確かめる(平行な 2 本をどちらも長さ 0 にする編集は通さない)", () => {
    const w = world([line("a", 1, 1, 1, 1), line("b", 2, 2, 2, 2)]);
    const parallel: CadConstraint = { id: "K1", kind: "parallel", entities: ["a", "b"] };
    expect(solveConstraints({ constraints: [parallel], lookup: w.lookup, seeds: ["a", "b"], fixed: new Set(["a", "b"]) })).toMatchObject({ ok: false, cause: "zeroLength" });
  });

  it("原点から遠い図形でも、見えるほどのずれは許さない(1e9 の座標で 0.05 離れた中心は同心でない)", () => {
    const w = world([circle("a", 1_000_000_000, 0, 5), circle("b", 1_000_000_000.05, 0, 3)]);
    expect(constraintProblem(C("K1", "a", "b"), w.lookup)).toContain("満たしていません");
  });

  it("一致の記号は、どちらかの図形のレイヤーが表示されていれば出す(もう一方のレイヤーを持つ)", () => {
    const w = world([line("l", 0, 0, 5, 0, "A"), { ...circle("c", 0, 0, 1), layer: "B" }]);
    const [mark] = constraintMarksOf([P("K1", "l", "start", "c", "center")], w.lookup);
    expect(mark).toMatchObject({ layer: "A", otherLayer: "B" });
  });
});

describe("確かめ・表・記号", () => {
  it("確かめ: 同心・接線・一致を、図形を動かさずに確かめる", () => {
    const w = world([circle("a", 0, 0, 5), circle("b", 0, 0, 2), line("l", -10, 5, 10, 5), line("m", 0, 0, 1, 1)]);
    expect(constraintProblem(C("K1", "a", "b"), w.lookup)).toBeNull();
    expect(constraintProblem(T("K2", "l", "a", -1), w.lookup)).toBeNull();
    expect(constraintProblem(T("K2", "l", "a", 1), w.lookup)).toContain("満たしていません");
    expect(constraintProblem(P("K3", "m", "start", "a", "center"), w.lookup)).toBeNull();
    expect(constraintProblem(P("K3", "m", "end", "a", "center"), w.lookup)).toContain("満たしていません");
  });

  it("表の形: 種類ごとの図形・一致の点・接線の接し方", () => {
    const w = world([line("l", 0, 0, 1, 0), line("m", 0, 0, 0, 1), circle("c", 0, 0, 1), arc("r", 0, 0, 1, 0, 1)]);
    expect(constraintsProblem([C("K1", "c", "r"), T("K2", "l", "c", 1), P("K3", "l", "end", "r", "center")], w.lookup)).toBeNull();
    expect(constraintsProblem([C("K1", "l", "c")], w.lookup)).toContain("種類が合いません");
    expect(constraintsProblem([T("K1", "l", "m", 1)], w.lookup)).toContain("線どうし");
    expect(constraintsProblem([P("K1", "l", "center", "c", "center")], w.lookup)).toContain("中心がありません");
    expect(constraintsProblem([{ id: "K1", kind: "tangent", entities: ["l", "c"] }])).toContain("接し方");
    expect(constraintsProblem([{ id: "K1", kind: "coincident", entities: ["l", "c"] }])).toContain("点の指定");
    expect(constraintsProblem([{ ...C("K1", "c", "r"), side: 1 }])).toContain("接し方を指定できません");
    // 同じ 2 つの図形でも、一致の点が違えば別の拘束
    expect(constraintsProblem([P("K1", "l", "start", "m", "start"), P("K2", "l", "end", "m", "end")])).toBeNull();
    expect(constraintsProblem([P("K1", "l", "start", "m", "start"), P("K2", "m", "start", "l", "start")])).toContain("同じ拘束");
  });

  it("記号: 円は上、一致は点のそばに 1 つ", () => {
    const w = world([circle("c", 0, 0, 10), circle("d", 0, 0, 5), line("l", 0, 0, 5, 0)]);
    const marks = constraintMarksOf([C("K1", "c", "d"), P("K2", "l", "start", "c", "center")], w.lookup);
    expect(marks.map((mark) => [mark.lineId, mark.text])).toEqual([
      ["l", "●2"],
      ["c", "◎1"],
      ["d", "◎1"],
    ]);
    const top = marks[1];
    expect((top.start.y + top.end.y) / 2).toBeCloseTo(10, 9);
  });
});
