// 駆動寸法(Phase 36。要件 35 の第 3 段: 寸法拘束)を、図面・履歴・既存の編集に通したときの動き
import { describe, expect, it } from "vitest";
import { angularFromLines } from "../../core/dimension/dimensionConstruct";
import { layoutDimension } from "../../core/dimension/dimensionGeometry";
import { replaceEntitiesChangeSet } from "../../core/history";
import { createDocument } from "../../core/model";
import { scaleMatrix, translationMatrix } from "../../core/geometry/transform";
import { constraintMarksOf } from "../../core/constraint/constraintMarks";
import { parseProject, serializeProject } from "../../core/project/projectFormat";
import { richContent } from "../../core/project/projectTestData";
import type { CadCircle, CadDimension, CadEntity, CadLayer, CadLine, DimensionRef, Point2D } from "../../types/cad";
import { addConstraint, addDimensionConstraint, constraintSummary, deleteConstraints, drivingDimensionIds, drivingValueFromInput, drivingValueToInput, setDrivingValue } from "./constraints";
import { DocumentSession } from "./documentSession";
import { deleteEntities, transformEntities } from "./editing";
import type { Editability } from "./editability";
import { moveGrip } from "./gripEditing";

const LAYERS: CadLayer[] = [{ name: "0", color: "#ffffff", visible: true }];
const ALL: Editability = { isEditable: () => true, reasonFor: () => null };
const pt = (x: number, y: number): Point2D => ({ x, y });
const base = { layer: "0", color: "#ffffff" };
const VALUES = { textHeight: 2.5, arrowSize: 2.5, decimals: 1, angleDecimals: 1, unit: "mm", showUnit: true, extensionOffset: 1 } as const;
const line = (id: string, a: Point2D, b: Point2D): CadLine => ({ ...base, id, type: "LINE", start: a, end: b });
const circle = (id: string, c: Point2D, r: number): CadCircle => ({ ...base, id, type: "CIRCLE", center: c, radius: r });

/** 線 id の始点・終点を測る平行寸法 */
const alignedOn = (id: string, l: CadLine, refs: DimensionRef[] = [
  { slot: "p1", id: l.id, anchor: { kind: "start" } },
  { slot: "p2", id: l.id, anchor: { kind: "end" } },
]): CadDimension => ({ ...base, id, type: "DIMENSION", kind: "aligned", p1: l.start, p2: l.end, position: { x: (l.start.x + l.end.x) / 2, y: (l.start.y + l.end.y) / 2 - 10 }, values: VALUES, refs });
/** 2 本の線の始点どうしの水平寸法 */
const horizontalBetween = (id: string, a: CadLine, b: CadLine): CadDimension => ({
  ...base,
  id,
  type: "DIMENSION",
  kind: "linear",
  rotation: 0,
  p1: a.start,
  p2: b.start,
  position: pt(a.start.x, a.start.y - 10),
  values: VALUES,
  refs: [
    { slot: "p1", id: a.id, anchor: { kind: "start" } },
    { slot: "p2", id: b.id, anchor: { kind: "start" } },
  ],
});
const radiusOf = (id: string, c: CadCircle, kind: "radius" | "diameter" = "radius"): CadDimension => ({
  ...base,
  id,
  type: "DIMENSION",
  kind,
  p1: c.center,
  p2: pt(c.center.x + c.radius, c.center.y),
  position: pt(c.center.x + c.radius * 2, c.center.y),
  values: VALUES,
  refs: [{ slot: "figure", id: c.id, anchor: { kind: "whole" } }],
});
const angularOf = (id: string, a: CadLine, b: CadLine, position: Point2D): CadDimension => {
  const solved = angularFromLines(a, b, position);
  if (!solved.ok) throw new Error(solved.reason);
  return {
    ...base,
    id,
    type: "DIMENSION",
    kind: "angular",
    p1: solved.vertex,
    p2: solved.arm1,
    p3: solved.arm2,
    position,
    values: VALUES,
    refs: [
      { slot: "line1", id: a.id, anchor: { kind: "whole" } },
      { slot: "line2", id: b.id, anchor: { kind: "whole" } },
    ],
  };
};

const setup = (entities: CadEntity[]) => new DocumentSession(createDocument({ layers: LAYERS, entities }));
const get = <T extends CadEntity>(session: DocumentSession, id: string): T => session.document.entities[session.document.indexById.get(id)!] as T;
const close = (p: Point2D, q: Point2D, digits = 9) => {
  expect(p.x).toBeCloseTo(q.x, digits);
  expect(p.y).toBeCloseTo(q.y, digits);
};

describe("駆動寸法にする・値を変える", () => {
  it("線の長さ: いまの値のまま駆動寸法にし、値を変えると終点が伸びる。寸法も付いてくる。Undo 1 回で戻る", () => {
    const l = line("n1", pt(0, 0), pt(100, 0));
    const session = setup([l, alignedOn("d1", l)]);
    expect(addDimensionConstraint(session, ALL, "d1")).toEqual({ ok: true, message: "寸法 d1 を駆動寸法にしました(K1。値 100.0 mm)" });
    expect(session.document.constraints).toEqual([{ id: "K1", kind: "dimension", entities: ["d1", "n1"], value: 100 }]);
    expect(drivingDimensionIds(session.document.constraints)).toEqual(new Set(["d1"]));
    expect(setDrivingValue(session, ALL, "d1", 120)).toEqual({ ok: true, message: "寸法 d1 の値を 120.0 mm にしました(K1)" });
    expect(get<CadLine>(session, "n1")).toMatchObject({ start: pt(0, 0), end: pt(120, 0) });
    expect(get<CadDimension>(session, "d1").p2).toEqual(pt(120, 0));
    expect(layoutDimension(get<CadDimension>(session, "d1"))?.value).toBe(120);
    expect(constraintSummary(session.document, "d1")).toBe("駆動寸法 120.0 mm(K1)");
    expect(constraintSummary(session.document, "n1")).toBe("寸法 d1 = 120.0 mm(K1)");
    session.undo();
    expect(get<CadLine>(session, "n1").end).toEqual(pt(100, 0));
    expect(session.document.constraints[0].value).toBe(100);
  });

  it("2 本の線の距離(水平): 2 本目の線の端が動く。垂直の拘束があれば、線は平行移動する", () => {
    const a = line("n1", pt(0, 0), pt(0, 50));
    const b = line("n2", pt(80, 0), pt(80, 50));
    const session = setup([a, b, horizontalBetween("d1", a, b)]);
    expect(addConstraint(session, ALL, "vertical", ["n2"]).ok).toBe(true);
    expect(addDimensionConstraint(session, ALL, "d1", 100).ok).toBe(true);
    expect(get<CadLine>(session, "n1")).toMatchObject({ start: pt(0, 0), end: pt(0, 50) });
    expect(get<CadLine>(session, "n2")).toMatchObject({ start: pt(100, 0), end: pt(100, 50) });
    expect(session.takeNotice()).toBe("拘束を保つため、図形 1 個を直しました");
  });

  it("半径・直径: 円の半径が変わる(中心は動かない)", () => {
    const c = circle("n1", pt(10, 10), 20);
    const d = circle("n2", pt(100, 10), 20);
    const session = setup([c, d, radiusOf("d1", c), radiusOf("d2", d, "diameter")]);
    expect(addDimensionConstraint(session, ALL, "d1", 30).ok).toBe(true);
    expect(get<CadCircle>(session, "n1")).toMatchObject({ center: pt(10, 10), radius: 30 });
    expect(addDimensionConstraint(session, ALL, "d2").ok).toBe(true);
    expect(session.document.constraints[1].value).toBe(40);
    expect(setDrivingValue(session, ALL, "d2", 80).ok).toBe(true);
    expect(get<CadCircle>(session, "n2").radius).toBe(40);
    expect(constraintSummary(session.document, "d2")).toBe("駆動寸法 Ø80.0 mm(K2)");
  });

  it("角度: 2 本目の線が、始点を中心に、寸法の弧の側へ回る(大きく変えても、反対向きにひっくり返らない)。寸法も新しい角を表示する", () => {
    const a = line("n1", pt(0, 0), pt(100, 0));
    const b = line("n2", pt(0, 0), pt(100, 100));
    const session = setup([a, b, angularOf("d1", a, b, pt(40, 15))]);
    expect(addDimensionConstraint(session, ALL, "d1").ok).toBe(true);
    expect(session.document.constraints[0]).toMatchObject({ side: 1 });
    expect(session.document.constraints[0].value).toBeCloseTo(Math.PI / 4, 12);
    expect(setDrivingValue(session, ALL, "d1", drivingValueFromInput(get<CadDimension>(session, "d1"), 120)).ok).toBe(true);
    const turned = get<CadLine>(session, "n2");
    expect(turned.start).toEqual(pt(0, 0));
    close(turned.end, pt(Math.SQRT2 * 100 * Math.cos((2 * Math.PI) / 3), Math.SQRT2 * 100 * Math.sin((2 * Math.PI) / 3)));
    expect(get<CadLine>(session, "n1")).toMatchObject({ start: pt(0, 0), end: pt(100, 0) });
    expect(layoutDimension(get<CadDimension>(session, "d1"))?.value).toBeCloseTo((2 * Math.PI) / 3, 9);
    // さらに 30° へ(弧の点は、新しい角の中)
    expect(setDrivingValue(session, ALL, "d1", Math.PI / 6).ok).toBe(true);
    expect(layoutDimension(get<CadDimension>(session, "d1"))?.value).toBeCloseTo(Math.PI / 6, 9);
    expect(drivingValueToInput(get<CadDimension>(session, "d1"), session.document.constraints[0].value!)).toBeCloseTo(30, 9);
  });

  it("四角形(一致 + 水平・垂直)の幅を駆動寸法で変える: 四角形のまま、右の辺が動く", () => {
    const ab = line("ab", pt(0, 0), pt(10, 0));
    const session = setup([ab, line("bc", pt(10, 0), pt(10, 5)), line("cd", pt(10, 5), pt(0, 5)), line("da", pt(0, 5), pt(0, 0)), alignedOn("w", ab)]);
    for (const id of ["ab", "cd"]) expect(addConstraint(session, ALL, "horizontal", [id]).ok).toBe(true);
    for (const id of ["bc", "da"]) expect(addConstraint(session, ALL, "vertical", [id]).ok).toBe(true);
    for (const [a, b] of [["ab", "bc"], ["bc", "cd"], ["cd", "da"], ["da", "ab"]]) expect(addConstraint(session, ALL, "coincident", [a, b], { points: ["end", "start"] }).ok).toBe(true);
    expect(addDimensionConstraint(session, ALL, "w", 12).ok).toBe(true);
    expect(get<CadLine>(session, "ab")).toMatchObject({ start: pt(0, 0), end: pt(12, 0) });
    expect(get<CadLine>(session, "bc")).toMatchObject({ start: pt(12, 0), end: pt(12, 5) });
    expect(get<CadLine>(session, "cd")).toMatchObject({ start: pt(12, 5), end: pt(0, 5) });
    expect(get<CadLine>(session, "da")).toMatchObject({ start: pt(0, 5), end: pt(0, 0) });
  });

  it("入力の値は、寸法の表示の単位(cm・m)・度", () => {
    const l = line("n1", pt(0, 0), pt(100, 0));
    const cm: CadDimension = { ...alignedOn("d1", l), values: { ...VALUES, unit: "cm" } };
    expect(drivingValueFromInput(cm, 12)).toBe(120);
    expect(drivingValueToInput(cm, 120)).toBe(12);
    expect(drivingValueFromInput({ ...cm, values: { ...VALUES, unit: "m" } }, 0.5)).toBe(500);
  });
});

describe("断るもの", () => {
  it("関連付いていない寸法・折れ線の寸法・すでに駆動寸法・寸法でない図形", () => {
    const l = line("n1", pt(0, 0), pt(100, 0));
    const loose: CadDimension = { ...alignedOn("d1", l), refs: undefined };
    const half: CadDimension = { ...alignedOn("d2", l), refs: [{ slot: "p1", id: "n1", anchor: { kind: "start" } }] };
    const poly: CadEntity = { ...base, id: "p1", type: "LWPOLYLINE", vertices: [pt(0, 50), pt(100, 50)], closed: false };
    const onPoly: CadDimension = { ...alignedOn("d3", l), refs: [{ slot: "p1", id: "p1", anchor: { kind: "vertex", index: 0 } }, { slot: "p2", id: "p1", anchor: { kind: "vertex", index: 1 } }] };
    const session = setup([l, poly, loose, half, onPoly, alignedOn("d4", l)]);
    expect(addDimensionConstraint(session, ALL, "d1").message).toContain("図形に関連付いていない");
    expect(addDimensionConstraint(session, ALL, "d2").message).toContain("一部が、図形に関連付いていません");
    expect(addDimensionConstraint(session, ALL, "d3").message).toContain("折れ線");
    expect(addDimensionConstraint(session, ALL, "n1").message).toContain("寸法をクリック");
    expect(addDimensionConstraint(session, ALL, "d4").ok).toBe(true);
    expect(addDimensionConstraint(session, ALL, "d4").message).toContain("すでに駆動寸法");
    expect(setDrivingValue(session, ALL, "d1", 5).message).toContain("駆動寸法ではありません");
    expect(setDrivingValue(session, ALL, "d4", 0).message).toContain("0 より大きい");
    expect(setDrivingValue(session, ALL, "d4", 100).message).toContain("すでに");
  });

  it("1 つの図形の 2 点を測る寸法は、線の始点と終点だけ(円弧の両端・線の中点は、値を変えられないので断る。Codex review)", () => {
    const l = line("n1", pt(0, 0), pt(100, 0));
    const arcEntity: CadEntity = { ...base, id: "a1", type: "ARC", center: pt(0, 100), radius: 50, startAngle: 0, endAngle: Math.PI };
    const onArc: CadDimension = { ...alignedOn("d1", l), p1: pt(50, 100), p2: pt(-50, 100), refs: [{ slot: "p1", id: "a1", anchor: { kind: "start" } }, { slot: "p2", id: "a1", anchor: { kind: "end" } }] };
    const toMid: CadDimension = { ...alignedOn("d2", l), p2: pt(50, 0), refs: [{ slot: "p1", id: "n1", anchor: { kind: "start" } }, { slot: "p2", id: "n1", anchor: { kind: "mid" } }] };
    const reversed = alignedOn("d3", l, [{ slot: "p1", id: "n1", anchor: { kind: "end" } }, { slot: "p2", id: "n1", anchor: { kind: "start" } }]);
    const session = setup([l, arcEntity, onArc, toMid, { ...reversed, p1: l.end, p2: l.start }]);
    expect(addDimensionConstraint(session, ALL, "d1").message).toContain("線の始点と終点を測るときだけ");
    expect(addDimensionConstraint(session, ALL, "d2").message).toContain("線の始点と終点を測るときだけ");
    expect(addDimensionConstraint(session, ALL, "d3", 80).ok).toBe(true);
    expect(Math.hypot(get<CadLine>(session, "n1").end.x - get<CadLine>(session, "n1").start.x, get<CadLine>(session, "n1").end.y - get<CadLine>(session, "n1").start.y)).toBeCloseTo(80, 9);
  });

  it("角度は 0° より大きく 180° より小さく", () => {
    const a = line("n1", pt(0, 0), pt(100, 0));
    const b = line("n2", pt(0, 0), pt(0, 100));
    const session = setup([a, b, angularOf("d1", a, b, pt(30, 30))]);
    expect(addDimensionConstraint(session, ALL, "d1", Math.PI).message).toContain("180°");
    expect(addDimensionConstraint(session, ALL, "d1").ok).toBe(true);
  });

  it("矛盾する値(水平な線の長さと、水平の幅を別の値に)は断る。図面は変えない", () => {
    const l = line("n1", pt(0, 0), pt(100, 0));
    const width: CadDimension = { ...alignedOn("d2", l), kind: "linear", rotation: 0 };
    const session = setup([l, alignedOn("d1", l), width]);
    expect(addConstraint(session, ALL, "horizontal", ["n1"]).ok).toBe(true);
    expect(addDimensionConstraint(session, ALL, "d1").ok).toBe(true);
    const before = session.document;
    expect(addDimensionConstraint(session, ALL, "d2", 80).ok).toBe(false);
    expect(session.document).toBe(before);
  });
});

describe("編集しても保つ", () => {
  it("長さの決まった線の終点をグリップで動かすと、始点が付いてくる(長さは保つ)", () => {
    const l = line("n1", pt(0, 0), pt(100, 0));
    const session = setup([l, alignedOn("d1", l)]);
    expect(addDimensionConstraint(session, ALL, "d1").ok).toBe(true);
    expect(moveGrip(session, ALL, "n1", 1, pt(60, 80)).ok).toBe(true);
    const moved = get<CadLine>(session, "n1");
    expect(moved.end).toEqual(pt(60, 80));
    expect(Math.hypot(moved.end.x - moved.start.x, moved.end.y - moved.start.y)).toBeCloseTo(100, 9);
    // 寸法も、新しい端に付いてくる
    expect(layoutDimension(get<CadDimension>(session, "d1"))?.value).toBeCloseTo(100, 9);
  });

  it("長さの決まった線を拡大する編集は断る(DELCONSTRAINT の案内)。半径の決まった円の拡大も断る", () => {
    const l = line("n1", pt(0, 0), pt(100, 0));
    const c = circle("n2", pt(300, 0), 10);
    const session = setup([l, c, alignedOn("d1", l), radiusOf("d2", c)]);
    expect(addDimensionConstraint(session, ALL, "d1").ok).toBe(true);
    expect(addDimensionConstraint(session, ALL, "d2").ok).toBe(true);
    const before = session.document;
    expect(transformEntities(session, ALL, ["n1"], scaleMatrix(pt(0, 0), 2), "尺度", "尺度")).toMatchObject({ ok: false, message: expect.stringContaining("DELCONSTRAINT") });
    expect(transformEntities(session, ALL, ["n2"], scaleMatrix(pt(300, 0), 2), "尺度", "尺度").ok).toBe(false);
    expect(session.document).toBe(before);
    // 移動は、長さが変わらないので通る
    expect(transformEntities(session, ALL, ["n1", "d1"], translationMatrix(5, 5), "移動", "移動").ok).toBe(true);
  });

  it("寸法だけを動かすと断る(図形と別には動かせない)。寸法線の位置だけなら動かせる", () => {
    const l = line("n1", pt(0, 0), pt(100, 0));
    const session = setup([l, alignedOn("d1", l)]);
    expect(addDimensionConstraint(session, ALL, "d1").ok).toBe(true);
    expect(transformEntities(session, ALL, ["d1"], translationMatrix(0, 30), "移動", "移動")).toMatchObject({ ok: false, message: expect.stringContaining("図形と別には動かせません") });
    const dimension = get<CadDimension>(session, "d1");
    expect(session.apply(replaceEntitiesChangeSet(session.document, [{ ...dimension, position: pt(50, -30) }], "寸法線")).ok).toBe(true);
  });

  it("線を消すと、駆動寸法の拘束も外れる。寸法を消しても外れる。DELCONSTRAINT で寸法から外せる。Undo で戻る", () => {
    const l = line("n1", pt(0, 0), pt(100, 0));
    const m = line("n2", pt(0, 50), pt(100, 50));
    const session = setup([l, m, alignedOn("d1", l), alignedOn("d2", m), alignedOn("d3", m, [
      { slot: "p1", id: "n2", anchor: { kind: "end" } },
      { slot: "p2", id: "n2", anchor: { kind: "start" } },
    ])]);
    for (const id of ["d1", "d2", "d3"]) expect(addDimensionConstraint(session, ALL, id).ok).toBe(true);
    expect(deleteEntities(session, ALL, ["n1"], "削除").ok).toBe(true);
    expect(session.takeNotice()).toContain("図形が無くなったため、拘束 1 個を外しました");
    expect(deleteEntities(session, ALL, ["d2"], "削除").ok).toBe(true);
    expect(session.document.constraints.map((constraint) => constraint.entities[0])).toEqual(["d3"]);
    expect(deleteConstraints(session, ALL, ["d3"])).toEqual({ ok: true, message: "拘束 1 個を外しました" });
    session.undo();
    session.undo();
    session.undo();
    expect(session.document.constraints).toHaveLength(3);
  });
});

describe("ファイル・記号", () => {
  it("プロジェクトファイルに値を書いて読み戻す。値と形が食い違うファイルは読まない", () => {
    const l = line("n1", pt(0, 0), pt(100, 0));
    const session = setup([l, alignedOn("d1", l)]);
    expect(addDimensionConstraint(session, ALL, "d1", 150).ok).toBe(true);
    const content = { ...richContent(), document: session.document };
    const json = JSON.parse(serializeProject(content));
    expect(json.constraints).toEqual([{ id: "K1", kind: "dimension", entities: ["d1", "n1"], value: 150 }]);
    expect(parseProject(json).document.constraints).toEqual(session.document.constraints);
    json.constraints[0].value = 90;
    expect(() => parseProject(json)).toThrow("食い違っています");
  });

  it("駆動寸法の印は、寸法の数値の手前に 1 つ(図形には記号を付けない)", () => {
    const l = line("n1", pt(0, 0), pt(100, 0));
    const session = setup([l, alignedOn("d1", l)]);
    expect(addDimensionConstraint(session, ALL, "d1").ok).toBe(true);
    const marks = constraintMarksOf(session.document.constraints, (id) => get(session, id));
    expect(marks.map((mark) => [mark.lineId, mark.text])).toEqual([["d1", "駆動"]]);
    // 数値(中央 x = 50)の左
    expect((marks[0].start.x + marks[0].end.x) / 2).toBeLessThan(50);
  });
});

describe("駆動寸法の食い違い(Phase 37)", () => {
  it("長さ 100 の駆動寸法があるとき、水平の幅 80 は、この解き方では満たせない(線を傾ければ満たせるが、点を測る向きに動かすだけでは届かない)。一覧に駆動寸法の値と、今回付ける拘束。水平の拘束は組に入らない", () => {
    const l = line("n1", pt(0, 0), pt(100, 0));
    const width: CadDimension = { ...alignedOn("d2", l), kind: "linear", rotation: 0 };
    const session = new DocumentSession(createDocument({ layers: LAYERS, entities: [l, alignedOn("d1", l), width] }));
    expect(addDimensionConstraint(session, ALL, "d1").ok).toBe(true);
    expect(addConstraint(session, ALL, "horizontal", ["n1"]).ok).toBe(true);
    const outcome = addDimensionConstraint(session, ALL, "d2", 80);
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("食い違う拘束(この解き方では満たせない組): K1(駆動寸法 d1 = 100.0 mm)、K3(駆動寸法 d2 = 80.0 mm。今回付ける拘束)");
    expect(session.takeConflict()?.constraintIds).toEqual(["K1", "K3"]);
  });

  it("値を変えたときの食い違い: 「今回の値」と添える", () => {
    const l = line("n1", pt(0, 0), pt(100, 0));
    const width: CadDimension = { ...alignedOn("d2", l), kind: "linear", rotation: 0 };
    const session = new DocumentSession(createDocument({ layers: LAYERS, entities: [l, alignedOn("d1", l), width] }));
    expect(addDimensionConstraint(session, ALL, "d1").ok).toBe(true);
    expect(addConstraint(session, ALL, "horizontal", ["n1"]).ok).toBe(true);
    expect(addDimensionConstraint(session, ALL, "d2").ok).toBe(true);
    const outcome = setDrivingValue(session, ALL, "d2", 80);
    expect(outcome.message).toContain("K3(駆動寸法 d2 = 80.0 mm。今回の値)");
  });
});
