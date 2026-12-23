// 拘束の第 2 段(Phase 35: 同心・接線・一致)を、図面・履歴・既存の編集に通したときの動き
import { describe, expect, it } from "vitest";
import { applyChangeSet, replaceEntitiesChangeSet } from "../../core/history";
import { createDocument } from "../../core/model";
import { translationMatrix } from "../../core/geometry/transform";
import type { CadArc, CadCircle, CadEntity, CadLayer, CadLine, Point2D } from "../../types/cad";
import { addConstraint, constraintSummary, deleteConstraints } from "./constraints";
import { DocumentSession } from "./documentSession";
import { deleteEntities, transformEntities } from "./editing";
import type { Editability } from "./editability";
import { moveGrip } from "./gripEditing";
import { setLayerLocked } from "./layering";

const LAYERS: CadLayer[] = [
  { name: "0", color: "#ffffff", visible: true },
  { name: "L", color: "#ffffff", visible: true },
];
const ALL: Editability = { isEditable: () => true, reasonFor: () => null };
const pt = (x: number, y: number): Point2D => ({ x, y });
const line = (id: string, a: Point2D, b: Point2D, layer = "0"): CadLine => ({ id, type: "LINE", layer, color: "#ffffff", start: a, end: b });
const circle = (id: string, c: Point2D, r: number, layer = "0"): CadCircle => ({ id, type: "CIRCLE", layer, color: "#ffffff", center: c, radius: r });
const arc = (id: string, c: Point2D, r: number, a0: number, a1: number): CadArc => ({ id, type: "ARC", layer: "0", color: "#ffffff", center: c, radius: r, startAngle: a0, endAngle: a1 });

const setup = (entities: CadEntity[]) => new DocumentSession(createDocument({ layers: LAYERS, entities }));
const get = <T extends CadEntity>(session: DocumentSession, id: string): T => session.document.entities[session.document.indexById.get(id)!] as T;

describe("付ける", () => {
  it("同心: 2 つ目の円を平行移動して中心を合わせる。付けることと動かすことは Undo 1 回", () => {
    const session = setup([circle("n1", pt(0, 0), 10), circle("n2", pt(30, 5), 4)]);
    expect(addConstraint(session, ALL, "concentric", ["n1", "n2"])).toEqual({ ok: true, message: "同心の拘束を付けました(K1)" });
    expect(get<CadCircle>(session, "n2").center).toEqual(pt(0, 0));
    expect(get<CadCircle>(session, "n1").center).toEqual(pt(0, 0));
    expect(session.takeNotice()).toBe("拘束を保つため、図形 1 個を直しました");
    expect(constraintSummary(session.document, "n2")).toBe("同心・円 n1(K1)");
    session.undo();
    expect(get<CadCircle>(session, "n2").center).toEqual(pt(30, 5));
    expect(session.document.constraints).toEqual([]);
  });

  it("接線: 付けたときに近い側を覚える(線の上の円は左 = 1、円どうしは外側 / 内側)", () => {
    const session = setup([line("n1", pt(0, 0), pt(100, 0)), circle("n2", pt(50, 20), 5), circle("n3", pt(0, 100), 30), circle("n4", pt(10, 100), 10), circle("n5", pt(200, 100), 10)]);
    expect(addConstraint(session, ALL, "tangent", ["n1", "n2"]).ok).toBe(true);
    expect(get<CadCircle>(session, "n2").center).toEqual(pt(50, 5));
    expect(session.document.constraints[0]).toEqual({ id: "K1", kind: "tangent", entities: ["n1", "n2"], side: 1 });
    // n4 は n3 の内側にある → 内側で接する(中心の距離 20)
    expect(addConstraint(session, ALL, "tangent", ["n3", "n4"]).ok).toBe(true);
    expect(session.document.constraints[1].side).toBe(-1);
    expect(get<CadCircle>(session, "n4").center).toEqual(pt(20, 100));
    // n5 は外 → 外側(中心の距離 40)
    expect(addConstraint(session, ALL, "tangent", ["n3", "n5"]).ok).toBe(true);
    expect(get<CadCircle>(session, "n5").center).toEqual(pt(40, 100));
  });

  it("一致: 2 つ目の線の端が伸び縮み、円弧はまるごと動く。点はプロパティに出る", () => {
    const session = setup([line("n1", pt(0, 0), pt(10, 0)), line("n2", pt(12, 3), pt(20, 10)), arc("n3", pt(50, 50), 5, 0, Math.PI / 2)]);
    expect(addConstraint(session, ALL, "coincident", ["n1", "n2"], { points: ["end", "start"] }).ok).toBe(true);
    expect(get<CadLine>(session, "n2")).toEqual(line("n2", pt(10, 0), pt(20, 10)));
    expect(constraintSummary(session.document, "n2")).toBe("一致(始点)・線 n1 の終点(K1)");
    expect(addConstraint(session, ALL, "coincident", ["n1", "n3"], { points: ["start", "center"] }).ok).toBe(true);
    expect(get<CadArc>(session, "n3").center).toEqual(pt(0, 0));
  });

  it("付けられないもの: 線どうしの接線・線の同心・線の中心・中心が重なる円の接線・同じ半径の内側・同じ拘束", () => {
    const session = setup([line("n1", pt(0, 0), pt(10, 0)), line("n2", pt(0, 5), pt(10, 5)), circle("n3", pt(0, 0), 5), circle("n4", pt(0, 0), 3), circle("n5", pt(1, 0), 5)]);
    const refused = (kind: Parameters<typeof addConstraint>[2], ids: string[], points?: ("start" | "end" | "center")[]) => addConstraint(session, ALL, kind, ids, { points });
    expect(refused("tangent", ["n1", "n2"])).toMatchObject({ ok: false, message: expect.stringContaining("線どうし") });
    expect(refused("concentric", ["n1", "n3"])).toMatchObject({ ok: false, message: expect.stringContaining("円・円弧にだけ") });
    expect(refused("coincident", ["n1", "n3"], ["center", "center"])).toMatchObject({ ok: false, message: expect.stringContaining("中心がありません") });
    expect(refused("coincident", ["n1", "n3"])).toMatchObject({ ok: false, message: expect.stringContaining("点の指定") });
    expect(refused("tangent", ["n3", "n4"])).toMatchObject({ ok: false, message: expect.stringContaining("中心が重なる") });
    expect(refused("tangent", ["n3", "n5"])).toMatchObject({ ok: false, message: expect.stringContaining("同じ半径") });
    expect(refused("concentric", ["n3", "n4"]).ok).toBe(true);
    expect(refused("concentric", ["n4", "n3"])).toMatchObject({ ok: false, message: expect.stringContaining("すでに") });
  });
});

describe("編集しても保つ", () => {
  it("同心: 円を移動すると、相手も付いてくる。中心のグリップでも同じ。Undo 1 回で両方戻る", () => {
    const session = setup([circle("n1", pt(0, 0), 10), circle("n2", pt(0, 0), 4)]);
    expect(addConstraint(session, ALL, "concentric", ["n1", "n2"]).ok).toBe(true);
    expect(transformEntities(session, ALL, ["n1"], translationMatrix(7, 3), "移動", "移動").ok).toBe(true);
    expect(get<CadCircle>(session, "n2").center).toEqual(pt(7, 3));
    expect(moveGrip(session, ALL, "n2", 0, pt(-5, -5)).ok).toBe(true);
    expect(get<CadCircle>(session, "n1").center).toEqual(pt(-5, -5));
    session.undo();
    expect(get<CadCircle>(session, "n1").center).toEqual(pt(7, 3));
    expect(get<CadCircle>(session, "n2").center).toEqual(pt(7, 3));
  });

  it("四角形(一致 + 水平・垂直): 角のグリップを動かすと、四角形のまま変形する", () => {
    const session = setup([line("ab", pt(0, 0), pt(10, 0)), line("bc", pt(10, 0), pt(10, 5)), line("cd", pt(10, 5), pt(0, 5)), line("da", pt(0, 5), pt(0, 0))]);
    for (const id of ["ab", "cd"]) expect(addConstraint(session, ALL, "horizontal", [id]).ok).toBe(true);
    for (const id of ["bc", "da"]) expect(addConstraint(session, ALL, "vertical", [id]).ok).toBe(true);
    const corners: Array<[string, string]> = [
      ["ab", "bc"],
      ["bc", "cd"],
      ["cd", "da"],
      ["da", "ab"],
    ];
    for (const [a, b] of corners) expect(addConstraint(session, ALL, "coincident", [a, b], { points: ["end", "start"] }).ok).toBe(true);
    expect(moveGrip(session, ALL, "ab", 1, pt(12, 2)).ok).toBe(true);
    expect(get<CadLine>(session, "ab")).toMatchObject(line("ab", pt(0, 2), pt(12, 2)));
    expect(get<CadLine>(session, "bc")).toMatchObject(line("bc", pt(12, 2), pt(12, 5)));
    expect(get<CadLine>(session, "cd")).toMatchObject(line("cd", pt(12, 5), pt(0, 5)));
    expect(get<CadLine>(session, "da")).toMatchObject(line("da", pt(0, 5), pt(0, 2)));
    expect(session.takeNotice()).toBe("拘束を保つため、図形 4 個を直しました");
    session.undo();
    expect(get<CadLine>(session, "bc")).toMatchObject(line("bc", pt(10, 0), pt(10, 5)));
  });

  it("接線: 線を動かすと円が付いてくる。円がロックされたレイヤーにあり、保てなければ断る(図面は変えない)", () => {
    const session = setup([line("n1", pt(0, 0), pt(100, 0)), circle("n2", pt(50, 5), 5, "L")]);
    expect(addConstraint(session, ALL, "tangent", ["n1", "n2"]).ok).toBe(true);
    expect(transformEntities(session, ALL, ["n1"], translationMatrix(0, -4), "移動", "移動").ok).toBe(true);
    expect(get<CadCircle>(session, "n2").center).toEqual(pt(50, 1));
    expect(setLayerLocked(session, "L", true).ok).toBe(true);
    const before = session.document;
    const refused = transformEntities(session, ALL, ["n1"], translationMatrix(0, -4), "移動", "移動");
    expect(refused).toMatchObject({ ok: false, message: expect.stringContaining("DELCONSTRAINT") });
    expect(session.document).toBe(before);
  });

  it("円を消すと、その円の同心・接線・一致が同じ変更で外れる。線の拘束は残る。Undo で戻る", () => {
    const session = setup([circle("n1", pt(0, 0), 10), circle("n2", pt(0, 0), 4), line("n3", pt(0, 0), pt(5, 0))]);
    expect(addConstraint(session, ALL, "concentric", ["n1", "n2"]).ok).toBe(true);
    expect(addConstraint(session, ALL, "coincident", ["n3", "n2"], { points: ["start", "center"] }).ok).toBe(true);
    expect(addConstraint(session, ALL, "horizontal", ["n3"]).ok).toBe(true);
    expect(deleteEntities(session, ALL, ["n2"], "削除").ok).toBe(true);
    expect(session.takeNotice()).toBe("図形が無くなったため、拘束 2 個を外しました");
    expect(session.document.constraints.map((constraint) => constraint.kind)).toEqual(["horizontal"]);
    session.undo();
    expect(session.document.constraints).toHaveLength(3);
  });

  it("内側で接する円の半径を、相手と同じにする編集は断る(Codex review)", () => {
    const session = setup([circle("n1", pt(0, 0), 5), circle("n2", pt(1, 0), 3)]);
    expect(addConstraint(session, ALL, "tangent", ["n1", "n2"]).ok).toBe(true);
    expect(session.document.constraints[0].side).toBe(-1);
    const before = session.document;
    const outcome = session.apply(replaceEntitiesChangeSet(session.document, [{ ...get<CadCircle>(session, "n2"), radius: 5 }], "半径"));
    expect(outcome).toMatchObject({ ok: false, error: expect.stringContaining("同じ半径") });
    expect(session.document).toBe(before);
  });

  it("拘束の付いた円を線に置き換える変更を、拘束を外さずに直接当てると断る(適用の確かめ)", () => {
    const session = setup([circle("n1", pt(0, 0), 5), circle("n2", pt(0, 0), 3)]);
    expect(addConstraint(session, ALL, "concentric", ["n1", "n2"]).ok).toBe(true);
    const document = session.document;
    const at = document.indexById.get("n2")!;
    const result = applyChangeSet(document, { label: "置き換え", changes: [{ kind: "replace", before: document.entities[at], after: line("n2", pt(0, 0), pt(1, 0)), index: at }] });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("拘束に使えない形") });
  });

  it("DELCONSTRAINT は、円に付いた拘束も外す", () => {
    const session = setup([circle("n1", pt(0, 0), 10), circle("n2", pt(0, 0), 4)]);
    expect(addConstraint(session, ALL, "concentric", ["n1", "n2"]).ok).toBe(true);
    expect(deleteConstraints(session, ALL, ["n2"])).toEqual({ ok: true, message: "拘束 1 個を外しました" });
  });
});
