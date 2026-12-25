// 拘束の矛盾の検出(Phase 37)を、図面・編集に通したときの動き: 断ったときの知らせ・食い違う組の受け取り・番号で外す・記号の強調
import { afterEach, describe, expect, it } from "vitest";
import { createDocument } from "../../core/model";
import { rotationMatrix } from "../../core/geometry/transform";
import { constraintMarksOf } from "../../core/constraint/constraintMarks";
import type { CadEntity, CadLayer, CadLine, Point2D } from "../../types/cad";
import { addConstraint, deleteConstraintById, describeConstraint, setConflictOptionsForTest } from "./constraints";
import type { ConstraintConflictReport } from "./constraints";
import { DocumentSession } from "./documentSession";
import { transformEntities } from "./editing";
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
const setup = (entities: CadEntity[]) => new DocumentSession(createDocument({ layers: LAYERS, entities }));
const lookupOf = (session: DocumentSession) => (id: string) => {
  const at = session.document.indexById.get(id);
  return at === undefined ? undefined : session.document.entities[at];
};

afterEach(() => setConflictOptionsForTest({}));

describe("断ったときに、食い違う組を知らせる", () => {
  it("付けようとした拘束が食い違う: 一覧に、付けようとした拘束も入る。画面には食い違う組を渡す。図面は変えない", () => {
    const session = setup([line("n1", pt(0, 0), pt(100, 0)), line("n2", pt(0, 50), pt(100, 60)), line("n3", pt(0, 90), pt(100, 100))]);
    expect(addConstraint(session, ALL, "horizontal", ["n1"]).ok).toBe(true);
    expect(addConstraint(session, ALL, "parallel", ["n1", "n2"]).ok).toBe(true);
    expect(addConstraint(session, ALL, "perpendicular", ["n2", "n3"]).ok).toBe(true);
    const received: ConstraintConflictReport[] = [];
    session.subscribeConflict((conflict) => received.push(conflict));
    const before = session.document;
    const outcome = addConstraint(session, ALL, "vertical", ["n2"]);
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("食い違う拘束(この解き方では満たせない組): K1(水平・線 n1)、K2(平行・線 n1・線 n2)、K4(垂直・線 n2。今回付ける拘束)");
    expect(outcome.message).not.toContain("K3(");
    expect(session.document).toBe(before);
    expect(received).toEqual([{ constraintIds: ["K1", "K2", "K4"], entityIds: [], partial: false }]);
    expect(session.takeConflict()).toEqual(received[0]);
    expect(session.takeConflict()).toBeNull();
  });

  it("編集が原因: 動かさない図形(編集した図形)も知らせる", () => {
    const session = setup([line("n1", pt(0, 0), pt(100, 0)), line("n2", pt(0, 50), pt(100, 50))]);
    expect(addConstraint(session, ALL, "horizontal", ["n1"]).ok).toBe(true);
    expect(addConstraint(session, ALL, "parallel", ["n1", "n2"]).ok).toBe(true);
    const outcome = transformEntities(session, ALL, ["n2"], rotationMatrix(pt(0, 50), 0.3), "回転", "回転");
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("(DELCONSTRAINT で拘束を外してから編集してください)。食い違う拘束(この解き方では満たせない組): K1(水平・線 n1)、K2(平行・線 n1・線 n2)。動かさない図形: 線 n2(編集した図形)");
    expect(session.takeConflict()).toEqual({ constraintIds: ["K1", "K2"], entityIds: ["n2"], partial: false });
  });

  it("ロックされたレイヤーの図形も、動かさない理由として知らせる", () => {
    const session = setup([line("n1", pt(0, 0), pt(100, 0)), line("n2", pt(0, 50), pt(100, 50), "L")]);
    expect(addConstraint(session, ALL, "parallel", ["n1", "n2"]).ok).toBe(true);
    expect(setLayerLocked(session, "L", true).ok).toBe(true);
    // 片方の端だけ動かした線は、もう一方の端を直せるので、断らない
    expect(moveGrip(session, ALL, "n1", 1, pt(100, 30)).ok).toBe(true);
    session.undo();
    const outcome = transformEntities(session, ALL, ["n1"], rotationMatrix(pt(0, 0), 0.3), "回転", "回転");
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("食い違う拘束(この解き方では満たせない組): K1(平行・線 n1・線 n2)。動かさない図形: 線 n1(編集した図形)、線 n2(ロックされたレイヤーの図形)");
  });

  it("時間の上限で打ち切ったら、そう知らせる", () => {
    let clock = 0;
    setConflictOptionsForTest({ budgetMs: 0, now: () => (clock += 1) });
    const session = setup([line("n1", pt(0, 0), pt(100, 0)), line("n2", pt(0, 50), pt(100, 60))]);
    expect(addConstraint(session, ALL, "horizontal", ["n1"]).ok).toBe(true);
    expect(addConstraint(session, ALL, "parallel", ["n1", "n2"]).ok).toBe(true);
    const outcome = addConstraint(session, ALL, "vertical", ["n2"]);
    expect(outcome.message).toContain("調べる時間の上限で打ち切ったため");
    expect(session.takeConflict()?.partial).toBe(true);
  });

  it("矛盾でない断り(図形が無い・同じ拘束)では、組を知らせない", () => {
    const session = setup([line("n1", pt(0, 0), pt(100, 0))]);
    expect(addConstraint(session, ALL, "horizontal", ["n1"]).ok).toBe(true);
    expect(addConstraint(session, ALL, "horizontal", ["n1"]).ok).toBe(false);
    expect(session.takeConflict()).toBeNull();
  });
});

describe("番号で外す・説明・記号", () => {
  it("DELCONSTRAINT の番号: 指定した拘束だけを外す(図形は動かさない)。無い番号は断る。Undo で戻る", () => {
    const session = setup([line("n1", pt(0, 0), pt(100, 0)), line("n2", pt(0, 50), pt(100, 50))]);
    addConstraint(session, ALL, "horizontal", ["n1"]);
    addConstraint(session, ALL, "parallel", ["n1", "n2"]);
    addConstraint(session, ALL, "horizontal", ["n2"]);
    const before = session.document.entities;
    expect(deleteConstraintById(session, ALL, "K9")).toEqual({ ok: false, message: "拘束 K9 は、図面にありません" });
    expect(deleteConstraintById(session, ALL, "k2")).toEqual({ ok: true, message: "拘束 K2 を外しました" });
    expect(session.document.constraints.map((constraint) => constraint.id)).toEqual(["K1", "K3"]);
    expect(session.document.entities).toBe(before);
    session.undo();
    expect(session.document.constraints).toHaveLength(3);
  });

  it("DELCONSTRAINT の番号: 図形を選ぶときと同じく、拘束の図形がどれも編集できなければ断る(Codex review)", () => {
    const session = setup([line("n1", pt(0, 0), pt(100, 0), "L"), line("n2", pt(0, 50), pt(100, 50), "L"), line("n3", pt(0, 90), pt(100, 90))]);
    addConstraint(session, ALL, "horizontal", ["n1"]);
    addConstraint(session, ALL, "parallel", ["n2", "n3"]);
    const lockedL: Editability = { isEditable: (id) => id === "n3", reasonFor: (id) => (id === "n3" ? null : "ロックされたレイヤーの図形です") };
    expect(deleteConstraintById(session, lockedL, "K1")).toEqual({ ok: false, message: "拘束 K1 を外せません: 拘束の図形が、どれも編集できません(ロックされたレイヤーの図形です)" });
    // 片方が編集できれば外せる(図形を選んで外すときと同じ)
    expect(deleteConstraintById(session, lockedL, "K2").ok).toBe(true);
    expect(session.document.constraints.map((constraint) => constraint.id)).toEqual(["K1"]);
  });

  it("前に断ったときの組は、次の apply で消える(Codex review)", () => {
    const session = setup([line("n1", pt(0, 0), pt(100, 0)), line("n2", pt(0, 50), pt(100, 60))]);
    addConstraint(session, ALL, "horizontal", ["n1"]);
    expect(addConstraint(session, ALL, "vertical", ["n1"]).ok).toBe(false);
    expect(addConstraint(session, ALL, "horizontal", ["n2"]).ok).toBe(true);
    expect(session.takeConflict()).toBeNull();
  });

  it("拘束の説明: 一致は点の名前、図面にある拘束は添え書きなし", () => {
    const session = setup([line("n1", pt(0, 0), pt(100, 0)), line("n2", pt(100, 0), pt(100, 50))]);
    expect(addConstraint(session, ALL, "coincident", ["n1", "n2"], { points: ["end", "start"] }).ok).toBe(true);
    expect(describeConstraint(session.document.constraints[0], lookupOf(session), session.document)).toBe("K1(一致・線 n1 の終点・線 n2 の始点)");
  });

  it("記号: 食い違う拘束の分だけ赤くする(1 本の線に並んだ記号は、記号ごと)", () => {
    const session = setup([line("n1", pt(0, 0), pt(100, 0)), line("n2", pt(0, 50), pt(100, 50))]);
    addConstraint(session, ALL, "horizontal", ["n1"]);
    addConstraint(session, ALL, "parallel", ["n1", "n2"]);
    const marks = constraintMarksOf(session.document.constraints, lookupOf(session), new Set(["K2"]));
    const n1 = marks.find((mark) => mark.lineId === "n1")!;
    expect(n1).toMatchObject({ text: "― ∥2", conflict: true, segments: [{ text: "―", conflict: false }, { text: "∥2", conflict: true }] });
    expect(constraintMarksOf(session.document.constraints, lookupOf(session)).find((mark) => mark.lineId === "n1")).toEqual(expect.not.objectContaining({ conflict: true }));
  });
});
