// 拘束(Phase 34)を、図面・履歴・既存の編集に通したときの動き: 付ける・編集で保つ・断る・削除で外す・Undo・連動寸法
import { describe, expect, it } from "vitest";
import { addEntitiesChangeSet, applyChangeSet, replaceEntitiesChangeSet } from "../../core/history";
import { createDocument } from "../../core/model";
import { rotationMatrix, translationMatrix } from "../../core/geometry/transform";
import type { CadDimension, CadEntity, CadLayer, CadLine, Point2D } from "../../types/cad";
import { addConstraint, constraintSummary, deleteConstraints, planConstraints } from "./constraints";
import { DocumentSession } from "./documentSession";
import { deleteEntities, transformEntities } from "./editing";
import type { Editability } from "./editability";
import { moveGrip } from "./gripEditing";
import { setLayerLocked } from "./layering";
import { reorderEntities } from "./reorder";

const LAYERS: CadLayer[] = [
  { name: "0", color: "#ffffff", visible: true },
  { name: "L", color: "#ffffff", visible: true },
];
const ALL: Editability = { isEditable: () => true, reasonFor: () => null };
const pt = (x: number, y: number): Point2D => ({ x, y });
const line = (id: string, a: Point2D, b: Point2D, layer = "0"): CadLine => ({ id, type: "LINE", layer, color: "#ffffff", start: a, end: b });

function setup(entities: CadEntity[]): DocumentSession {
  return new DocumentSession(createDocument({ layers: LAYERS, entities }));
}
const get = (session: DocumentSession, id: string): CadLine => {
  const entity = session.document.entities[session.document.indexById.get(id)!];
  if (entity.type !== "LINE") throw new Error("線ではありません");
  return entity;
};
const angleOf = (l: CadLine) => Math.atan2(l.end.y - l.start.y, l.end.x - l.start.x);
/** 平行(180° の違いを含む)か */
const parallel = (a: CadLine, b: CadLine) => Math.abs(Math.sin(angleOf(a) - angleOf(b))) < 1e-9;

describe("拘束を付ける", () => {
  it("水平: 始点を中心に回して水平にする。付けることと直すことは、Undo 1 回で戻る", () => {
    const session = setup([line("n1", pt(0, 0), pt(30, 40))]);
    const outcome = addConstraint(session, ALL, "horizontal", ["n1"]);
    expect(outcome).toEqual({ ok: true, message: "水平の拘束を付けました(K1)" });
    expect(session.takeNotice()).toBe("拘束を保つため、線 1 本の向きを直しました");
    expect(get(session, "n1").end).toEqual(pt(50, 0));
    expect(session.document.constraints).toEqual([{ id: "K1", kind: "horizontal", entities: ["n1"] }]);
    expect(constraintSummary(session.document, "n1")).toBe("水平(K1)");
    session.undo();
    expect(get(session, "n1").end).toEqual(pt(30, 40));
    expect(session.document.constraints).toEqual([]);
    session.redo();
    expect(get(session, "n1").end).toEqual(pt(50, 0));
  });

  it("平行・直交: 2 本目を 1 本目に合わせる", () => {
    const session = setup([line("n1", pt(0, 0), pt(10, 10)), line("n2", pt(20, 0), pt(30, 0)), line("n3", pt(50, 0), pt(60, 1))]);
    expect(addConstraint(session, ALL, "parallel", ["n1", "n2"]).ok).toBe(true);
    expect(get(session, "n1")).toEqual(line("n1", pt(0, 0), pt(10, 10)));
    expect(parallel(get(session, "n1"), get(session, "n2"))).toBe(true);
    expect(addConstraint(session, ALL, "perpendicular", ["n2", "n3"]).ok).toBe(true);
    expect(Math.abs(Math.cos(angleOf(get(session, "n2")) - angleOf(get(session, "n3"))))).toBeLessThan(1e-9);
    expect(constraintSummary(session.document, "n2")).toBe("平行・線 n1(K1)、直交・線 n3(K2)");
  });

  it("付けられないもの: 矛盾・同じ拘束・同じ線どうし・線でない・長さ 0・無い線", () => {
    const circle: CadEntity = { id: "n9", type: "CIRCLE", layer: "0", color: "#ffffff", center: pt(0, 0), radius: 1 };
    const session = setup([line("n1", pt(0, 0), pt(10, 0)), line("n2", pt(0, 5), pt(10, 5)), line("n3", pt(1, 1), pt(1, 1)), circle]);
    expect(addConstraint(session, ALL, "horizontal", ["n1"]).ok).toBe(true);
    const refused = (kind: Parameters<typeof addConstraint>[2], ids: string[]) => addConstraint(session, ALL, kind, ids);
    expect(refused("vertical", ["n1"])).toMatchObject({ ok: false, message: expect.stringContaining("矛盾") });
    expect(refused("horizontal", ["n1"])).toMatchObject({ ok: false, message: expect.stringContaining("すでに") });
    expect(refused("parallel", ["n1", "n1"])).toMatchObject({ ok: false, message: expect.stringContaining("同じ図形") });
    expect(refused("horizontal", ["n9"])).toMatchObject({ ok: false, message: expect.stringContaining("線(LINE)にだけ") });
    expect(refused("horizontal", ["n3"])).toMatchObject({ ok: false, message: expect.stringContaining("長さが 0") });
    expect(refused("horizontal", ["x"])).toMatchObject({ ok: false, message: expect.stringContaining("見つかりません") });
    const readOnly: Editability = { isEditable: () => false, reasonFor: () => "読み取り専用です" };
    expect(addConstraint(session, readOnly, "horizontal", ["n2"])).toMatchObject({ ok: false, message: expect.stringContaining("読み取り専用") });
    // 平行(n1・n2)と、n2 の垂直は矛盾する(n1 は水平)
    expect(refused("parallel", ["n1", "n2"]).ok).toBe(true);
    expect(refused("vertical", ["n2"])).toMatchObject({ ok: false });
    expect(session.document.constraints).toHaveLength(2);
  });
});

describe("編集しても拘束を保つ", () => {
  function parallelPair(): DocumentSession {
    const session = setup([line("n1", pt(0, 0), pt(100, 0)), line("n2", pt(0, 50), pt(100, 50))]);
    expect(addConstraint(session, ALL, "parallel", ["n1", "n2"]).ok).toBe(true);
    return session;
  }

  it("回転した線に、平行の相手が付いてくる(相手は始点を中心に回る)。Undo 1 回で両方戻る", () => {
    const session = parallelPair();
    expect(transformEntities(session, ALL, ["n1"], rotationMatrix(pt(0, 0), Math.PI / 6), "回転", "回転").ok).toBe(true);
    expect(session.takeNotice()).toBe("拘束を保つため、線 1 本の向きを直しました");
    expect(get(session, "n2").start).toEqual(pt(0, 50));
    expect(parallel(get(session, "n1"), get(session, "n2"))).toBe(true);
    expect(angleOf(get(session, "n2"))).toBeCloseTo(Math.PI / 6, 12);
    session.undo();
    expect(get(session, "n1")).toEqual(line("n1", pt(0, 0), pt(100, 0)));
    expect(get(session, "n2")).toEqual(line("n2", pt(0, 50), pt(100, 50)));
  });

  it("移動・2 本とも回転は、向きが崩れないので、何も足さない", () => {
    const session = parallelPair();
    expect(transformEntities(session, ALL, ["n1"], translationMatrix(5, 7), "移動", "移動").ok).toBe(true);
    expect(session.takeNotice()).toBeNull();
    expect(get(session, "n2")).toEqual(line("n2", pt(0, 50), pt(100, 50)));
    expect(transformEntities(session, ALL, ["n1", "n2"], rotationMatrix(pt(0, 0), 0.4), "回転", "回転").ok).toBe(true);
    expect(session.takeNotice()).toBeNull();
  });

  it("水平の線のグリップ: 終点を上へ動かすと、始点も同じ高さへ動く。中点のグリップは移動", () => {
    const session = setup([line("n1", pt(0, 0), pt(100, 0))]);
    expect(addConstraint(session, ALL, "horizontal", ["n1"]).ok).toBe(true);
    expect(moveGrip(session, ALL, "n1", 1, pt(120, 30)).ok).toBe(true);
    expect(get(session, "n1")).toEqual(line("n1", pt(0, 30), pt(120, 30)));
    expect(session.takeNotice()).toBe("拘束を保つため、線 1 本の向きを直しました");
    session.undo();
    expect(get(session, "n1")).toEqual(line("n1", pt(0, 0), pt(100, 0)));
    expect(moveGrip(session, ALL, "n1", 2, pt(60, 10)).ok).toBe(true);
    expect(get(session, "n1")).toEqual(line("n1", pt(10, 10), pt(110, 10)));
  });

  it("保てない編集は断る(図面も履歴も変えない): 水平の線の回転・ロックされたレイヤーの相手を回す必要がある", () => {
    const session = setup([line("n1", pt(0, 0), pt(100, 0)), line("n2", pt(0, 50), pt(100, 50), "L")]);
    expect(addConstraint(session, ALL, "horizontal", ["n1"]).ok).toBe(true);
    const before = session.document;
    const rotated = transformEntities(session, ALL, ["n1"], rotationMatrix(pt(0, 0), 0.3), "回転", "回転");
    expect(rotated).toMatchObject({ ok: false, message: expect.stringContaining("向きは変えられないため、水平の拘束を満たせません(DELCONSTRAINT") });
    expect(session.document).toBe(before);

    expect(deleteConstraints(session, ALL, ["n1"]).ok).toBe(true);
    expect(addConstraint(session, ALL, "parallel", ["n1", "n2"]).ok).toBe(true);
    expect(setLayerLocked(session, "L", true).ok).toBe(true);
    const locked = session.document;
    expect(transformEntities(session, ALL, ["n1"], rotationMatrix(pt(0, 0), 0.3), "回転", "回転").ok).toBe(false);
    expect(session.document).toBe(locked);
  });

  it("線を消すと、その線の拘束も同じ変更で外れる。Undo で線と拘束が戻る", () => {
    const session = parallelPair();
    expect(addConstraint(session, ALL, "horizontal", ["n2"]).ok).toBe(true);
    expect(deleteEntities(session, ALL, ["n1"], "削除").ok).toBe(true);
    expect(session.takeNotice()).toBe("図形が無くなったため、拘束 1 個を外しました");
    expect(session.document.constraints).toEqual([{ id: "K2", kind: "horizontal", entities: ["n2"] }]);
    session.undo();
    expect(session.document.constraints).toHaveLength(2);
    expect(session.document.indexById.has("n1")).toBe(true);
  });

  it("描画順の変更(取り出して入れ直す)では、拘束は外れない", () => {
    const session = parallelPair();
    expect(reorderEntities(session, ALL, ["n1"], { kind: "front" }).ok).toBe(true);
    expect(session.document.constraints).toHaveLength(1);
  });

  it("直した線に付いた連動寸法も、同じ変更で追従する", () => {
    const session = parallelPair();
    const dimension: CadDimension = {
      id: "n5",
      type: "DIMENSION",
      layer: "0",
      color: "#ffffff",
      kind: "aligned",
      p1: pt(0, 50),
      p2: pt(100, 50),
      position: pt(50, 80),
      values: { textHeight: 2.5, arrowSize: 2.5, decimals: 0, angleDecimals: 1, unit: "mm", showUnit: false, extensionOffset: 1 },
      refs: [
        { slot: "p1", id: "n2", anchor: { kind: "start" } },
        { slot: "p2", id: "n2", anchor: { kind: "end" } },
      ],
    };
    expect(session.apply(addEntitiesChangeSet(session.document, [dimension], "寸法")).ok).toBe(true);
    expect(transformEntities(session, ALL, ["n1"], rotationMatrix(pt(0, 0), Math.PI / 2), "回転", "回転").ok).toBe(true);
    const n2 = get(session, "n2");
    const followed = session.document.entities[session.document.indexById.get("n5")!] as CadDimension;
    expect(followed.p2.x).toBeCloseTo(n2.end.x, 9);
    expect(followed.p2.y).toBeCloseTo(n2.end.y, 9);
  });

  it("取り込んだ線(新しい ID でない)を直すと、形が変わった印(reshaped)が付く", () => {
    const session = setup([line("e1", pt(0, 0), pt(100, 0)), line("e2", pt(0, 50), pt(100, 50))]);
    expect(addConstraint(session, ALL, "parallel", ["e1", "e2"]).ok).toBe(true);
    expect(moveGrip(session, ALL, "e1", 1, pt(100, 20)).ok).toBe(true);
    expect((get(session, "e2") as CadEntity).sourceRecord).toEqual({ id: "e2", matrix: [1, 0, 0, 1, 0, 0], reshaped: true });
  });
});

describe("Codex review の指摘", () => {
  it("拘束の付いた線を長さ 0 にする編集は断る(水平・平行の相手)", () => {
    const session = setup([line("n1", pt(0, 0), pt(100, 0)), line("n2", pt(0, 50), pt(100, 50))]);
    expect(addConstraint(session, ALL, "horizontal", ["n1"]).ok).toBe(true);
    expect(addConstraint(session, ALL, "parallel", ["n1", "n2"]).ok).toBe(true);
    const before = session.document;
    // グリップは長さ 0 を自分で断るので、ほかの編集の道(変更を直接当てる)で確かめる
    const zeroed = (id: string, at: Point2D) => session.apply(replaceEntitiesChangeSet(session.document, [line(id, at, at)], "変更"));
    expect(zeroed("n1", pt(0, 0))).toMatchObject({ ok: false, error: expect.stringContaining("長さが 0") });
    expect(zeroed("n2", pt(100, 50))).toMatchObject({ ok: false, error: expect.stringContaining("長さが 0") });
    expect(moveGrip(session, ALL, "n1", 1, pt(0, 0)).ok).toBe(false);
    expect(session.document).toBe(before);
  });

  it("平行・直交を付けるとき、1 本目(基準の線)は動かさない。2 本目の水平を守るには基準を回すしかないなら断る。順を入れ替えれば付く", () => {
    const session = setup([line("n1", pt(0, 0), pt(10, 10)), line("n2", pt(0, 50), pt(100, 50))]);
    expect(addConstraint(session, ALL, "horizontal", ["n2"]).ok).toBe(true);
    const before = session.document;
    const refused = addConstraint(session, ALL, "parallel", ["n1", "n2"]);
    expect(refused).toMatchObject({ ok: false, message: expect.stringContaining("基準の図形") });
    expect(session.document).toBe(before);
    expect(get(session, "n1")).toEqual(line("n1", pt(0, 0), pt(10, 10)));
    expect(addConstraint(session, ALL, "parallel", ["n2", "n1"]).ok).toBe(true);
    expect(get(session, "n2")).toEqual(line("n2", pt(0, 50), pt(100, 50)));
    expect(parallel(get(session, "n1"), get(session, "n2"))).toBe(true);
  });

  it("グリップで終点を、長さが同じ所(始点の真上)へ動かしても、端を動かした編集として扱う(始点が同じ高さへ動く)", () => {
    const session = setup([line("n1", pt(0, 0), pt(100, 0))]);
    expect(addConstraint(session, ALL, "horizontal", ["n1"]).ok).toBe(true);
    // 終点を (0,100) へ → 長さ 100 のまま。水平を保つと、始点も y=100 → 長さ 0 になるので断る
    expect(moveGrip(session, ALL, "n1", 1, pt(0, 100))).toMatchObject({ ok: false, message: expect.stringContaining("長さが 0") });
    // 終点を (60,80) へ(長さ 100 のまま) → 始点が (0,80) へ
    expect(moveGrip(session, ALL, "n1", 1, pt(60, 80)).ok).toBe(true);
    expect(get(session, "n1")).toEqual(line("n1", pt(0, 80), pt(60, 80)));
  });

  it("ROTATE で端を中心に回した線は、回したとおりの向きに保つ(水平なら断る、平行なら相手が付いてくる)", () => {
    const session = setup([line("n1", pt(0, 0), pt(100, 0)), line("n2", pt(0, 50), pt(100, 50))]);
    expect(addConstraint(session, ALL, "parallel", ["n1", "n2"]).ok).toBe(true);
    expect(transformEntities(session, ALL, ["n1"], rotationMatrix(pt(100, 0), 0.5), "回転", "回転").ok).toBe(true);
    expect(get(session, "n1").end).toEqual(pt(100, 0));
    expect(parallel(get(session, "n1"), get(session, "n2"))).toBe(true);
  });
});

describe("planConstraints・適用の確かめ", () => {
  it("拘束の無い図面・拘束の付いた線を含まない変更は、渡した変更そのもの", () => {
    const session = setup([line("n1", pt(0, 0), pt(1, 1)), line("n2", pt(0, 0), pt(2, 1))]);
    const changeSet = replaceEntitiesChangeSet(session.document, [line("n1", pt(0, 0), pt(3, 1))], "変更");
    const plain = planConstraints(session.document, changeSet);
    expect(plain.ok && plain.changeSet).toBe(changeSet);
    expect(addConstraint(session, ALL, "horizontal", ["n2"]).ok).toBe(true);
    const other = replaceEntitiesChangeSet(session.document, [line("n1", pt(0, 0), pt(4, 1))], "変更");
    const planned = planConstraints(session.document, other);
    expect(planned.ok && planned.changeSet).toBe(other);
  });

  it("拘束の付いた線を消すだけの変更(外さずに)は、適用で断る(図面が食い違わないように)", () => {
    const session = setup([line("n1", pt(0, 0), pt(1, 0))]);
    expect(addConstraint(session, ALL, "horizontal", ["n1"]).ok).toBe(true);
    const document = session.document;
    const result = applyChangeSet(document, { label: "削除", changes: [{ kind: "remove", entity: document.entities[0], index: 0 }] });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("拘束の付いた図形") });
  });
});
