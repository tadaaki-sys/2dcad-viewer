import { describe, expect, it } from "vitest";
import { createAppCommandSession } from "./builtinCommands";
import { IN_BLOCK_EDITOR_MESSAGE } from "./blockCommands";
import { makeContext } from "./testHelpers";
import { parseConstraintId } from "./constraintCommands";
import { NO_DOCUMENT_MESSAGE, NO_EDITING } from "./types";
import type { AppCommandContext, AppEditing } from "./types";
import type { CadEntity } from "../../types/cad";

/** x 座標で、クリックした線を決める(x = 1 → n1、2 → n2。ほかは何も無い) */
const LINES: Record<number, string> = { 1: "n1", 2: "n2" };

function start(overrides: Partial<AppCommandContext> = {}, editing: Partial<AppEditing> = {}) {
  const picks: Array<string | undefined> = [];
  const context = makeContext({
    editing: {
      ...NO_EDITING,
      ready: true,
      pickEntity: (point, name, kind) => {
        picks.push(kind);
        const id = LINES[point.x];
        return id === undefined ? { ok: false, message: `${name}: クリックした所に線がありません` } : { ok: true, id };
      },
      ...editing,
    },
    ...overrides,
  });
  return { session: createAppCommandSession(() => context), picks };
}

describe("constraint commands (Phase 34)", () => {
  it("GCHORIZONTAL / GCVERTICAL: click one line (only lines are picked)", () => {
    const { session, picks } = start();
    expect(session.submitText("gchorizontal").active?.prompt).toContain("水平にする線");
    expect(session.submitPoint({ x: 9, y: 0 }).messages).toContain("水平の拘束: クリックした所に線がありません");
    expect(session.submitPoint({ x: 1, y: 0 }).requests).toEqual([{ type: "addConstraint", kind: "horizontal", ids: ["n1"] }]);
    expect(picks).toEqual(["line", "line"]);
    const vertical = start().session;
    vertical.submitText("gcv");
    expect(vertical.submitPoint({ x: 2, y: 0 }).requests).toEqual([{ type: "addConstraint", kind: "vertical", ids: ["n2"] }]);
  });

  it("GCPARALLEL / GCPERPENDICULAR: the base line, then the line to align; the same line twice is asked again; Enter ends", () => {
    const { session } = start();
    session.submitText("gcparallel");
    expect(session.submitPoint({ x: 1, y: 0 }).active?.prompt).toContain("合わせる線");
    expect(session.submitPoint({ x: 1, y: 0 }).messages).toContain("同じ線どうしには付けられません。別の線をクリックしてください");
    expect(session.submitPoint({ x: 2, y: 0 }).requests).toEqual([{ type: "addConstraint", kind: "parallel", ids: ["n1", "n2"] }]);
    const perpendicular = start().session;
    perpendicular.submitText("gcperpendicular");
    perpendicular.submitPoint({ x: 2, y: 0 });
    expect(perpendicular.submitPoint({ x: 1, y: 0 }).requests).toEqual([{ type: "addConstraint", kind: "perpendicular", ids: ["n2", "n1"] }]);
    const ended = start().session;
    ended.submitText("gcpa");
    expect(ended.submitText("").messages).toEqual(["平行の拘束を付けずに終了しました"]);
  });

  it("DELCONSTRAINT uses the selection; CONSTRAINTBAR toggles the marks", () => {
    const { session } = start({}, { getSelection: () => ["n1", "n2"], resolveTargets: (ids) => ({ editable: [...ids], skipped: 0, reason: null }) });
    expect(session.submitText("delconstraint").requests).toEqual([{ type: "deleteConstraints", ids: ["n1", "n2"] }]);
    expect(start().session.submitText("constraintbar").requests).toEqual([{ type: "toggleConstraintMarks" }]);
  });

  it("refused without a document and in the block editor", () => {
    expect(start({ isDocumentOpen: false }).session.submitText("gchorizontal").messages).toEqual([NO_DOCUMENT_MESSAGE]);
    expect(start({ blockEditing: "PUMP" }).session.submitText("gcparallel").messages).toEqual([IN_BLOCK_EDITOR_MESSAGE]);
    expect(start({ blockEditing: "PUMP" }).session.submitText("delconstraint").messages).toEqual([IN_BLOCK_EDITOR_MESSAGE]);
    expect(start({ isDocumentOpen: false }).session.submitText("constraintbar").messages).toEqual([NO_DOCUMENT_MESSAGE]);
  });
});

describe("constraint commands, stage 2 (Phase 35)", () => {
  /** y 座標で、クリックした図形を決める(y = 0 → 線 n1、10 → 線 n2、100 → 円 c1、110 → 円 c2、200 → 円弧 a1) */
  const ENTITIES: Record<string, CadEntity> = {
    n1: { id: "n1", type: "LINE", layer: "0", color: "#ffffff", start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
    n2: { id: "n2", type: "LINE", layer: "0", color: "#ffffff", start: { x: 0, y: 10 }, end: { x: 10, y: 10 } },
    c1: { id: "c1", type: "CIRCLE", layer: "0", color: "#ffffff", center: { x: 0, y: 100 }, radius: 5 },
    c2: { id: "c2", type: "CIRCLE", layer: "0", color: "#ffffff", center: { x: 0, y: 110 }, radius: 5 },
    a1: { id: "a1", type: "ARC", layer: "0", color: "#ffffff", center: { x: 0, y: 200 }, radius: 5, startAngle: 0, endAngle: Math.PI },
  };
  const BY_Y: Record<number, string> = { 0: "n1", 10: "n2", 100: "c1", 110: "c2", 200: "a1" };
  function start2(overrides: Partial<AppCommandContext> = {}) {
    const picks: Array<string | undefined> = [];
    const context = makeContext({
      editing: {
        ...NO_EDITING,
        ready: true,
        pickEntity: (point, name, kind) => {
          picks.push(kind);
          const id = BY_Y[point.y];
          return id === undefined ? { ok: false, message: `${name}: クリックした所に図形がありません` } : { ok: true, id };
        },
        entityOf: (id) => ENTITIES[id] ?? null,
      },
      ...overrides,
    });
    return { session: createAppCommandSession(() => context), picks };
  }

  it("GCCONCENTRIC picks circles and arcs; GCTANGENT picks any figure; the second one moves", () => {
    const { session, picks } = start2();
    expect(session.submitText("gcconcentric").active?.prompt).toContain("基準の円・円弧");
    session.submitPoint({ x: 0, y: 100 });
    expect(session.submitPoint({ x: 0, y: 110 }).requests).toEqual([{ type: "addConstraint", kind: "concentric", ids: ["c1", "c2"] }]);
    expect(picks).toEqual(["circular", "circular"]);
    const tangent = start2();
    tangent.session.submitText("gctan");
    tangent.session.submitPoint({ x: 0, y: 0 });
    expect(tangent.session.submitPoint({ x: 0, y: 100 }).requests).toEqual([{ type: "addConstraint", kind: "tangent", ids: ["n1", "c1"] }]);
    expect(tangent.picks).toEqual([undefined, undefined]);
  });

  it("GCCOINCIDENT takes the end nearest to the click (lines, arcs), the center of a circle, and C for the center of an arc", () => {
    const { session } = start2();
    session.submitText("gccoincident");
    // 線 n1 の、終点 (10,0) の近く
    expect(session.submitPoint({ x: 9, y: 0 }).active?.prompt).toContain("基準は n1 の終点");
    expect(session.submitPoint({ x: 0, y: 100 }).requests).toEqual([{ type: "addConstraint", kind: "coincident", ids: ["n1", "c1"], points: ["end", "center"] }]);
    const arcCenter = start2().session;
    arcCenter.submitText("gcco");
    arcCenter.submitPoint({ x: 1, y: 10 });
    expect(arcCenter.submitText("c").active?.prompt).toContain("中心を選びます");
    expect(arcCenter.submitPoint({ x: 3, y: 200 }).requests).toEqual([{ type: "addConstraint", kind: "coincident", ids: ["n2", "a1"], points: ["start", "center"] }]);
    // 線の中心は選べない
    const noCenter = start2().session;
    noCenter.submitText("gcco");
    noCenter.submitText("c");
    expect(noCenter.submitPoint({ x: 1, y: 0 }).messages).toContain("線には中心がありません(端をクリックしてください)");
    // 同じ図形どうしは、選び直し
    const same = start2().session;
    same.submitText("gcco");
    same.submitPoint({ x: 1, y: 0 });
    expect(same.submitPoint({ x: 9, y: 0 }).messages).toContain("同じ図形どうしには付けられません。別の図形をクリックしてください");
  });

  it("refused without a document and in the block editor", () => {
    expect(start2({ isDocumentOpen: false }).session.submitText("gcconcentric").messages).toEqual([NO_DOCUMENT_MESSAGE]);
    expect(start2({ blockEditing: "PUMP" }).session.submitText("gccoincident").messages).toEqual([IN_BLOCK_EDITOR_MESSAGE]);
  });
});

describe("DIMCONSTRAINT (Phase 36)", () => {
  const VALUES = { textHeight: 2.5, arrowSize: 2.5, decimals: 1, angleDecimals: 1, unit: "cm", showUnit: true, extensionOffset: 1 } as const;
  const DIM: CadEntity = { id: "d1", type: "DIMENSION", layer: "0", color: "#ffffff", kind: "aligned", p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 }, position: { x: 50, y: -10 }, values: VALUES };
  const ANGLE: CadEntity = { ...DIM, id: "d2", kind: "angular", p1: { x: 0, y: 0 }, p2: { x: 10, y: 0 }, p3: { x: 0, y: 10 }, position: { x: 5, y: 5 } };
  function start3(driving: Record<string, number> = {}) {
    const picks: Array<string | undefined> = [];
    const context = makeContext({
      editing: {
        ...NO_EDITING,
        ready: true,
        pickEntity: (point, _name, kind) => {
          picks.push(kind);
          return point.x === 1 ? { ok: true, id: "d1" } : point.x === 2 ? { ok: true, id: "d2" } : { ok: false, message: "クリックした所に寸法がありません" };
        },
        entityOf: (id) => (id === "d1" ? DIM : id === "d2" ? ANGLE : null),
        drivingValueOf: (id) => driving[id] ?? null,
      },
    });
    return { session: createAppCommandSession(() => context), picks };
  }

  it("picks a dimension, then Enter keeps the current value; a number is in the dimension's unit", () => {
    const { session, picks } = start3();
    expect(session.submitText("dimconstraint").active?.prompt).toContain("駆動寸法にする寸法");
    expect(session.submitPoint({ x: 1, y: 0 }).active?.prompt).toContain("いま 10.0 cm。単位 cm");
    expect(picks).toEqual(["dimension"]);
    expect(session.submitText("").requests).toEqual([{ type: "drivingDimension", id: "d1" }]);
    const typed = start3().session;
    typed.submitText("dcon");
    typed.submitPoint({ x: 1, y: 0 });
    expect(typed.submitText("12").requests).toEqual([{ type: "drivingDimension", id: "d1", value: 12 }]);
  });

  it("a driving dimension asks for the new value; Enter ends without a change; angles are in degrees below 180", () => {
    const { session } = start3({ d1: 120, d2: Math.PI / 2 });
    session.submitText("dcon");
    expect(session.submitPoint({ x: 1, y: 0 }).active?.prompt).toContain("新しい値");
    expect(session.submitText("").messages).toContain("駆動寸法の値を変えずに終了しました");
    const angle = start3({ d2: Math.PI / 2 }).session;
    angle.submitText("dcon");
    expect(angle.submitPoint({ x: 2, y: 0 }).active?.prompt).toContain("単位 度");
    expect(angle.submitText("200").messages).toContain("角度は 0° より大きく 180° より小さくしてください");
    expect(angle.submitText("0").messages).toContain("値は 0 より大きい数にしてください");
    expect(angle.submitText("60").requests).toEqual([{ type: "drivingDimension", id: "d2", value: 60 }]);
  });

  it("a miss asks again; refused without a document and in the block editor", () => {
    const { session } = start3();
    session.submitText("dcon");
    expect(session.submitPoint({ x: 9, y: 0 }).messages).toContain("クリックした所に寸法がありません");
    expect(start({ isDocumentOpen: false }).session.submitText("dimconstraint").messages).toEqual([NO_DOCUMENT_MESSAGE]);
    expect(start({ blockEditing: "PUMP" }).session.submitText("dcon").messages).toEqual([IN_BLOCK_EDITOR_MESSAGE]);
  });
});

describe("DELCONSTRAINT by number (Phase 37)", () => {
  it("parses one K number: K5, k5, 5, K05; refuses several, K0 and others (Codex review: one at a time, as approved)", () => {
    expect(parseConstraintId("K5")).toBe("K5");
    expect(parseConstraintId(" k5 ")).toBe("K5");
    expect(parseConstraintId("5")).toBe("K5");
    expect(parseConstraintId("K05")).toBe("K5");
    expect(parseConstraintId("K5,K7")).toBeNull();
    expect(parseConstraintId("K0")).toBeNull();
    expect(parseConstraintId("n1")).toBeNull();
    expect(parseConstraintId("")).toBeNull();
  });

  it("without a selection: waits for a selection or a number; a number asks to remove those constraints; a bad number asks again", () => {
    const { session } = start({}, { getSelection: () => [], resolveTargets: (ids) => ({ editable: [...ids], skipped: 0, reason: null }) });
    expect(session.submitText("delconstraint").active?.prompt).toContain("外す拘束の番号");
    expect(session.submitText("x9").messages).toContain("拘束の番号を読めません: x9(番号を 1 つ。例: K5)");
    expect(session.submitText("K2, k5").messages).toContain("拘束の番号を読めません: K2, k5(番号を 1 つ。例: K5)");
    expect(session.submitText("k5").requests).toEqual([{ type: "deleteConstraintById", constraintId: "K5" }]);
    const bySelection = start({}, { getSelection: () => [], resolveTargets: (ids) => ({ editable: [...ids], skipped: 0, reason: null }) }).session;
    bySelection.submitText("delconstraint");
    expect(bySelection.submitSelection([]).messages?.[0]).toContain("図形が選択されていません");
    expect(bySelection.submitSelection(["n1"]).requests).toEqual([{ type: "deleteConstraints", ids: ["n1"] }]);
  });
});
