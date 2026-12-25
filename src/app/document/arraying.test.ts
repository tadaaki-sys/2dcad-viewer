// 配列(Phase 38): 配列の行列を、COPY と同じ copyEntities で図面に当てたときの動き(Undo 1 段階・グループ・拘束・経路の向き)
import { describe, expect, it } from "vitest";
import { arrayPathOf, pathArrayMatrices, pathDistancesByCount, polarArrayMatrices, rectangularArrayMatrices } from "../../core/geometry/arrayPattern";
import { createDocument } from "../../core/model";
import type { CadEntity, CadGroup, CadLayer, CadLine, Point2D } from "../../types/cad";
import { addConstraint } from "./constraints";
import { DocumentSession } from "./documentSession";
import type { Editability } from "./editability";
import { copyEntities } from "./editing";

const LAYERS: CadLayer[] = [{ name: "0", color: "#ffffff", visible: true }];
const ALL: Editability = { isEditable: () => true, reasonFor: () => null };
const pt = (x: number, y: number): Point2D => ({ x, y });
const line = (id: string, a: Point2D, b: Point2D): CadLine => ({ id, type: "LINE", layer: "0", color: "#ffffff", start: a, end: b });

function setup(entities: CadEntity[], groups: CadGroup[] = []): DocumentSession {
  return new DocumentSession(createDocument({ layers: LAYERS, entities, groups }));
}
const lines = (session: DocumentSession): CadLine[] => session.document.entities.filter((entity): entity is CadLine => entity.type === "LINE");

describe("arrays applied to a drawing", () => {
  it("a rectangular array of a group adds every copy and one group per copy, and ONE undo takes it all back", () => {
    const session = setup([line("n0", pt(0, 0), pt(10, 0)), line("n1", pt(0, 0), pt(0, 10))], [{ name: "Leg", ids: ["n0", "n1"] }]);
    const outcome = copyEntities(session, ALL, ["n0", "n1"], rectangularArrayMatrices(2, 2, 100, 50), "2個の図形を矩形配列(2列×2行)");
    expect(outcome).toMatchObject({ ok: true, message: expect.stringContaining("合計 6 個を追加") });
    expect(session.document.entities).toHaveLength(8);
    expect(session.document.groups).toHaveLength(4);
    expect(lines(session).map((entity) => entity.start)).toEqual([pt(0, 0), pt(0, 0), pt(100, 0), pt(100, 0), pt(0, 50), pt(0, 50), pt(100, 50), pt(100, 50)]);
    session.undo();
    expect(session.document.entities).toHaveLength(2);
    expect(session.document.groups).toHaveLength(1);
    expect(session.canUndo).toBe(false);
  });

  it("copies of a constrained line get no constraints (the constraint stays on the original only)", () => {
    const session = setup([line("n0", pt(10, 0), pt(20, 0))]);
    expect(addConstraint(session, ALL, "horizontal", ["n0"]).ok).toBe(true);
    const matrices = polarArrayMatrices({ center: pt(0, 0), count: 4, fillAngle: Math.PI * 2, rotateItems: true, basePoint: pt(15, 0) });
    expect(copyEntities(session, ALL, ["n0"], matrices, "円形配列").ok).toBe(true);
    expect(session.document.constraints).toHaveLength(1);
    expect(session.document.constraints[0].entities).toEqual(["n0"]);
    // 90° の倍数は、ちょうどの位置
    expect(lines(session).map((entity) => entity.start)).toEqual([pt(10, 0), pt(0, 10), pt(-10, 0), pt(0, -10)]);
  });

  it("an aligned path array turns the copies along the path", () => {
    const rail = line("rail", pt(0, 0), pt(0, 300));
    const tie = line("n0", pt(-10, 0), pt(10, 0));
    const session = setup([rail, tie]);
    const path = arrayPathOf(rail, pt(0, 0))!;
    expect(copyEntities(session, ALL, ["n0"], pathArrayMatrices(path, pathDistancesByCount(path, 4), true), "経路配列").ok).toBe(true);
    // 経路は真上へまっすぐなので、向きは変わらず、100 ずつ上へ
    expect(lines(session).slice(2).map((entity) => [entity.start, entity.end])).toEqual([
      [pt(-10, 100), pt(10, 100)],
      [pt(-10, 200), pt(10, 200)],
      [pt(-10, 300), pt(10, 300)],
    ]);
  });
});
