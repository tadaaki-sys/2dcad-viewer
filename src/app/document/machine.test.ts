// 機械(Phase 28a): 3 つの図を置く・L/W の連動(位置のずれ・個別オフセット・回転した機械)・削除と分解の整合・保存と読み込み・編集できない図
import { describe, expect, it } from "vitest";
import { parameterValues } from "../../core/block/parametric";
import { MACHINE_HEIGHT, machineViewPositions } from "../../core/machine/machineRules";
import { createDocument, getEntity } from "../../core/model";
import { parseProject, projectToJson } from "../../core/project/projectFormat";
import { normalizeDimensionStyleTable } from "../../core/dimension/dimensionStyle";
import { normalizeTextStyleTable } from "../../core/text/textStyle";
import type { CadInsert, CadLayer, Point2D } from "../../types/cad";
import { withParameters } from "../../core/block/insertParameters";
import { explodeInserts } from "./blocks";
import { DocumentSession } from "./documentSession";
import { createEditability, withLockedLayers } from "./editability";
import { machineSiblingProblem, nextMachineName, placeMachine } from "./machine";
import { setInsertParameters } from "./parametric";

const LAYERS: CadLayer[] = [{ name: "0", color: "#ffffff", visible: true }];
const STYLE = { layer: "0", color: "#ffffff" };
const ORIGIN: Point2D = { x: 1000, y: 500 };
const GAP = 600;

function setup() {
  const session = new DocumentSession(createDocument({ layers: LAYERS, entities: [] }));
  const editability = createEditability(null);
  const result = placeMachine(session, { position: ORIGIN, length: 3000, width: 600, gap: GAP }, STYLE);
  expect(result.ok, result.message).toBe(true);
  return { session, editability };
}
const machine = (session: DocumentSession) => session.document.machines[0];
const view = (session: DocumentSession, kind: "top" | "front" | "side") => getEntity(session.document, machine(session).views[kind]!) as CadInsert;
const near = (a: Point2D, b: Point2D) => {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
};
/** 規則どおりの位置(機械の寸法から) */
const expectRulePositions = (session: DocumentSession, length: number, width: number) => {
  const rule = machineViewPositions(ORIGIN, { length, width }, GAP);
  for (const kind of ["top", "front", "side"] as const) near(view(session, kind).position, rule[kind]);
};

describe("placing a machine", () => {
  it("adds the three views (third angle), the built-in definitions, the machine and the group as ONE undo step", () => {
    const { session } = setup();
    expect(session.document.entities.map((e) => (e as CadInsert).block.name)).toEqual(["コンベヤ_標準", "コンベヤ_正面", "コンベヤ_側面"]);
    expect(session.document.blocks.map((b) => b.name)).toEqual(["コンベヤ_標準", "コンベヤ_正面", "コンベヤ_側面"]);
    expect(machine(session)).toMatchObject({ name: "機械1", gap: GAP });
    expect(session.document.groups).toHaveLength(1);
    expect(session.document.groups[0].name).toBe("機械:機械1");
    expect([...session.document.groups[0].ids].sort()).toEqual(Object.values(machine(session).views).sort());
    expectRulePositions(session, 3000, 600);
    // 正面の上に平面、右に側面(第三角法)
    expect(view(session, "top").position.y).toBeGreaterThan(view(session, "front").position.y + MACHINE_HEIGHT);
    expect(view(session, "side").position.x).toBeGreaterThan(view(session, "front").position.x + 3000);
    expect(session.nextUndoLabel).toBe("機械「機械1」(L=3000・W=600)を置く");
    session.undo();
    expect(session.document.entities).toHaveLength(0);
    expect(session.document.blocks).toHaveLength(0);
    expect(session.document.machines).toHaveLength(0);
    expect(session.document.groups).toHaveLength(0);
    session.redo();
    expect(session.document.machines).toHaveLength(1);
  });

  it("the values and attributes follow L・W; a second machine gets the next name and reuses the definitions", () => {
    const { session } = setup();
    expect(placeMachine(session, { position: { x: 0, y: 5000 }, length: 4500, width: 900, gap: 300 }, STYLE).ok).toBe(true);
    expect(nextMachineName(session.document)).toBe("機械3");
    const second = session.document.machines[1];
    const insert = (kind: "top" | "front" | "side") => getEntity(session.document, second.views[kind]!) as CadInsert;
    expect(session.document.blocks).toHaveLength(3);
    expect(parameterValues(insert("top"))).toEqual({ L: 4500, W: 900 });
    expect(parameterValues(insert("front"))).toEqual({ L: 4500 });
    expect(parameterValues(insert("side"))).toEqual({ W: 900 });
    expect(insert("front").attributes).toMatchObject({ L: "4500" });
    expect(insert("side").attributes).toMatchObject({ W: "900" });
  });

  it("refuses a name that is used, sizes out of range, a bad gap and a missing layer 0", () => {
    const { session } = setup();
    expect(placeMachine(session, { position: ORIGIN, length: 3000, width: 600, gap: GAP, name: "機械1" }, STYLE).message).toContain("すでにあります");
    expect(placeMachine(session, { position: ORIGIN, length: 10, width: 600, gap: GAP }, STYLE).ok).toBe(false);
    expect(placeMachine(session, { position: ORIGIN, length: 3000, width: 99999, gap: GAP }, STYLE).ok).toBe(false);
    expect(placeMachine(session, { position: ORIGIN, length: 3000, width: 600, gap: -1 }, STYLE).message).toContain("隙間");
    expect(placeMachine(session, { position: { x: Number.NaN, y: 0 }, length: 3000, width: 600, gap: GAP }, STYLE).ok).toBe(false);
    const bare = new DocumentSession(createDocument({ layers: [{ name: "A", color: "#fff", visible: true }], entities: [] }));
    expect(placeMachine(bare, { position: ORIGIN, length: 3000, width: 600, gap: GAP }, STYLE).message).toContain("レイヤー「0」");
    expect(session.document.machines).toHaveLength(1);
  });
});

describe("L・W change every view in ONE undo step", () => {
  it("changing L in the front view updates the top and side views; the side view moves by the increase; Undo restores all", () => {
    const { session, editability } = setup();
    const sideBefore = view(session, "side");
    const result = setInsertParameters(session, editability, machine(session).views.front!, { L: 5000 });
    expect(result.ok, result.message).toBe(true);
    expect(parameterValues(view(session, "top"))).toEqual({ L: 5000, W: 600 });
    expect(parameterValues(view(session, "front"))).toEqual({ L: 5000 });
    expect(parameterValues(view(session, "side"))).toEqual({ W: 600 });
    expect(view(session, "top").attributes).toMatchObject({ L: "5000" });
    expect(view(session, "front").attributes).toMatchObject({ L: "5000" });
    expect(view(session, "side").position.x).toBeCloseTo(sideBefore.position.x + 2000, 6);
    expectRulePositions(session, 5000, 600);
    // 1 回の Undo で、3 つとも戻る
    session.undo();
    expect(parameterValues(view(session, "top"))).toEqual({ L: 3000, W: 600 });
    expect(view(session, "side")).toBe(sideBefore);
    expectRulePositions(session, 3000, 600);
    session.redo();
    expectRulePositions(session, 5000, 600);
  });

  it("changing W in the side view: the top view and the side view move by half the increase; the gaps stay", () => {
    const { session, editability } = setup();
    expect(setInsertParameters(session, editability, machine(session).views.side!, { W: 1000 }).ok).toBe(true);
    expect(parameterValues(view(session, "top"))).toEqual({ L: 3000, W: 1000 });
    expect(parameterValues(view(session, "side"))).toEqual({ W: 1000 });
    expect(view(session, "front").position).toEqual(ORIGIN);
    expectRulePositions(session, 3000, 1000);
    // 続けて、平面図から L・W を一緒に変える
    expect(setInsertParameters(session, editability, machine(session).views.top!, { L: 4000, W: 800 }).ok).toBe(true);
    expect(parameterValues(view(session, "front"))).toEqual({ L: 4000 });
    expect(parameterValues(view(session, "side"))).toEqual({ W: 800 });
    expectRulePositions(session, 4000, 800);
  });

  it("an individual offset (a view moved on its own) stays when L・W change", () => {
    const { session, editability } = setup();
    const top = view(session, "top");
    session.apply({ label: "個別に動かす", changes: [{ kind: "replace", before: top, after: { ...top, position: { x: top.position.x + 70, y: top.position.y - 30 } }, index: session.document.indexById.get(top.id)! }] });
    expect(setInsertParameters(session, editability, machine(session).views.front!, { L: 3500 }).ok).toBe(true);
    const rule = machineViewPositions(ORIGIN, { length: 3500, width: 600 }, GAP);
    near(view(session, "top").position, { x: rule.top.x + 70, y: rule.top.y - 30 });
    near(view(session, "side").position, rule.side);
  });

  it("a machine turned as a whole (90 degrees) keeps the arrangement in its own frame", () => {
    const { session, editability } = setup();
    // 3 つの図を、正面図の基点のまわりに 90 度回す
    const turn = (p: Point2D): Point2D => ({ x: ORIGIN.x - (p.y - ORIGIN.y), y: ORIGIN.y + (p.x - ORIGIN.x) });
    const changes = (["top", "front", "side"] as const).map((kind) => {
      const insert = view(session, kind);
      return { kind: "replace" as const, before: insert, after: { ...insert, position: turn(insert.position), rotation: Math.PI / 2 }, index: session.document.indexById.get(insert.id)! };
    });
    expect(session.apply({ label: "回す", changes }).ok).toBe(true);
    expect(setInsertParameters(session, editability, machine(session).views.top!, { L: 4200, W: 700 }).ok).toBe(true);
    const rule = machineViewPositions(ORIGIN, { length: 4200, width: 700 }, GAP);
    for (const kind of ["top", "front", "side"] as const) near(view(session, kind).position, turn(rule[kind]));
  });

  it("refuses a change when a sibling view can not be edited (locked layer), and changes nothing", () => {
    const { session } = setup();
    const locked = { ...LAYERS[0], locked: true };
    const lockedDocument = createDocument({ layers: [locked], entities: session.document.entities as CadInsert[], machines: session.document.machines });
    const guard = withLockedLayers(createEditability(null), () => lockedDocument);
    expect(machineSiblingProblem(session.document, guard, machine(session).views.front!)).toContain("レイヤー");
    // 側面図だけロックされた状態: 編集できない図があるので、断る
    const onlySide = { reasonFor: (id: string) => (id === machine(session).views.side ? "ロックされています" : null), isEditable: () => true };
    expect(machineSiblingProblem(session.document, onlySide, machine(session).views.front!)).toContain("側面図が編集できない");
    const before = session.document;
    expect(setInsertParameters(session, onlySide, machine(session).views.front!, { L: 4000 }).message).toContain("側面図が編集できない");
    expect(session.document).toBe(before);
  });

  it("an insert that is not a machine view is not touched (the machine table is only for its three views)", () => {
    const { session, editability } = setup();
    const loose = { ...view(session, "front"), id: "n99", position: { x: 9000, y: 0 }, parameters: undefined } as CadInsert;
    session.apply({ label: "足す", changes: [{ kind: "add", entity: loose, index: session.document.entities.length }] });
    expect(setInsertParameters(session, editability, "n99", { L: 2000 }).ok).toBe(true);
    expect(parameterValues(view(session, "top"))).toEqual({ L: 3000, W: 600 });
    expect(machineSiblingProblem(session.document, editability, "n99")).toBeNull();
  });
});

describe("deleting and exploding views keeps the machine table whole", () => {
  it("deleting one view removes it from the machine (the other two still follow); deleting them all removes the machine; Undo brings back", () => {
    const { session, editability } = setup();
    const front = view(session, "front");
    session.apply({ label: "削除", changes: [{ kind: "remove", entity: front, index: session.document.indexById.get(front.id)! }] });
    expect(machine(session).views).toEqual({ top: view(session, "top").id, side: view(session, "side").id });
    expect(setInsertParameters(session, editability, machine(session).views.top!, { L: 3600 }).ok).toBe(true);
    expect(parameterValues(view(session, "top"))).toEqual({ L: 3600, W: 600 });
    session.undo();
    session.undo();
    expect(Object.keys(machine(session).views).sort()).toEqual(["front", "side", "top"]);
    // 全部削除
    const all = session.document.entities.map((entity) => ({ kind: "remove" as const, entity, index: session.document.indexById.get(entity.id)! }));
    expect(session.apply({ label: "全削除", changes: [...all].reverse() }).ok).toBe(true);
    expect(session.document.machines).toHaveLength(0);
    expect(session.document.groups).toHaveLength(0);
    session.undo();
    expect(session.document.machines).toHaveLength(1);
    expect(session.document.groups).toHaveLength(1);
  });

  it("exploding a view leaves the machine with the other two", () => {
    const { session, editability } = setup();
    const result = explodeInserts(session, editability, [machine(session).views.side!]);
    expect(result.ok, result.message).toBe(true);
    expect(Object.keys(machine(session).views).sort()).toEqual(["front", "top"]);
  });

  it("the apply layer refuses a machine table that points at a missing figure", () => {
    const { session } = setup();
    const before = session.document;
    const bad = { ...machine(session), views: { ...machine(session).views, front: "n404" } };
    const outcome = session.apply({ label: "不正", changes: [{ kind: "machines", before: before.machines, after: [bad] }] });
    expect(outcome.ok).toBe(false);
    expect(session.document).toBe(before);
    const dup = { ...machine(session), name: "機械2", views: { top: machine(session).views.top! } };
    expect(session.apply({ label: "重なる", changes: [{ kind: "machines", before: before.machines, after: [machine(session), dup] }] }).ok).toBe(false);
    expect(session.apply({ label: "名前が重なる", changes: [{ kind: "machines", before: before.machines, after: [machine(session), { ...machine(session), views: {} }] }] }).ok).toBe(false);
  });
});

describe("saving and reading back", () => {
  it("the machine table round-trips in the project file (version 7); a broken table is refused", () => {
    const { session } = setup();
    const content = { document: session.document, styles: { text: normalizeTextStyleTable(undefined), dimension: normalizeDimensionStyleTable(undefined) }, source: null, savedAt: "x" };
    const json = JSON.parse(JSON.stringify(projectToJson(content)));
    expect(json.projectVersion).toBe(10);
    expect(json.machines).toEqual([{ name: "機械1", gap: GAP, views: machine(session).views }]);
    const back = parseProject(json);
    expect(back.document.machines).toEqual(session.document.machines);
    // 読み戻した図面でも、連動する
    const again = new DocumentSession(back.document);
    expect(setInsertParameters(again, createEditability(null), machine(session).views.front!, { L: 4000 }).ok).toBe(true);
    expect(parameterValues(getEntity(again.document, machine(session).views.top!) as CadInsert)).toEqual({ L: 4000, W: 600 });
    const broken = (edit: (m: { name: string; gap: number; views: Record<string, string> }[]) => void) => {
      const copy = JSON.parse(JSON.stringify(json));
      edit(copy.machines);
      return () => parseProject(copy);
    };
    expect(broken((m) => (m[0].views.top = "n404"))).toThrow("図面にありません");
    expect(broken((m) => (m[0].views.up = m[0].views.top))).toThrow("知らない図の種類");
    expect(broken((m) => (m[0].gap = -5))).toThrow();
    expect(broken((m) => m.push({ ...m[0], name: "機械1" }))).toThrow("重なります");
    expect(broken((m) => (m[0].views = {}))).toThrow("図がありません");
  });
});

describe("combined changes in one change set", () => {
  it("removing one view and changing L in the same change set: the machine drops the view and the others follow", () => {
    const { session } = setup();
    const front = view(session, "front");
    const top = view(session, "top");
    const grown = withParameters(top, { L: 4000, W: 600 });
    const outcome = session.apply({
      label: "削除と寸法",
      changes: [
        { kind: "remove", entity: front, index: session.document.indexById.get(front.id)! },
        { kind: "replace", before: top, after: grown, index: session.document.indexById.get(top.id)! },
      ],
    });
    expect(outcome.ok, outcome.ok ? "" : outcome.error).toBe(true);
    expect(Object.keys(machine(session).views).sort()).toEqual(["side", "top"]);
    expect(session.document.entities.some((e) => e.id === front.id)).toBe(false);
    expect(parameterValues(view(session, "side"))).toEqual({ W: 600 });
    expect(view(session, "side").position.x).toBeCloseTo(machineViewPositions(ORIGIN, { length: 4000, width: 600 }, GAP).side.x, 6);
    session.undo();
    expect(Object.keys(machine(session).views).sort()).toEqual(["front", "side", "top"]);
    expectRulePositions(session, 3000, 600);
  });

  it("stepwise replaces of the same view (3000 → 3500 → 4000) are one change, not a conflict", () => {
    const { session } = setup();
    const top = view(session, "top");
    const index = session.document.indexById.get(top.id)!;
    const middle = withParameters(top, { L: 3500, W: 600 });
    const last = withParameters(middle, { L: 4000, W: 600 });
    const outcome = session.apply({
      label: "段階的",
      changes: [
        { kind: "replace", before: top, after: middle, index },
        { kind: "replace", before: middle, after: last, index },
      ],
    });
    expect(outcome.ok, outcome.ok ? "" : outcome.error).toBe(true);
    expect(parameterValues(view(session, "front"))).toEqual({ L: 4000 });
    expectRulePositions(session, 4000, 600);
  });

  it("two views changed to different values in one change set is refused, and a sibling with a narrower range says which view does not fit", () => {
    const { session, editability } = setup();
    const top = view(session, "top");
    const front = view(session, "front");
    const conflict = session.apply({
      label: "食い違い",
      changes: [
        { kind: "replace", before: top, after: withParameters(top, { L: 3500, W: 600 }), index: session.document.indexById.get(top.id)! },
        { kind: "replace", before: front, after: withParameters(front, { L: 3800 }), index: session.document.indexById.get(front.id)! },
      ],
    });
    expect(conflict.ok).toBe(false);
    expect(conflict.ok ? "" : conflict.error).toContain("連動できません");
    // 正面図の定義だけ、L の最大を 4000 にした図面(BEDIT で範囲を変えたのと同じ)
    const narrow = { ...front.block, parametric: { ...front.block.parametric!, parameters: [{ ...front.block.parametric!.parameters[0], max: 4000 }] } };
    const redefine = session.apply({
      label: "範囲",
      changes: [
        { kind: "blockReplace", before: front.block, after: narrow, index: session.document.blocks.indexOf(front.block) },
        { kind: "replace", before: front, after: { ...front, block: narrow }, index: session.document.indexById.get(front.id)! },
      ],
    });
    expect(redefine.ok, redefine.ok ? "" : redefine.error).toBe(true);
    const refused = setInsertParameters(session, editability, machine(session).views.top!, { L: 5000 });
    expect(refused.ok).toBe(false);
    expect(refused.message).toContain("正面図で連動できません");
    expect(parameterValues(view(session, "top"))).toEqual({ L: 3000, W: 600 });
  });
});
