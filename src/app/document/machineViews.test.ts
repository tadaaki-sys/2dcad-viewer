// 機械の図ごとの操作(Phase 28b): 表示/非表示(MSHOW)・整列(MALIGN)・投影基準線・非表示の目印の整合・保存と読み込み・DXF
import { describe, expect, it } from "vitest";
import { expandInsert } from "../../core/block/blockGeometry";
import { parameterValues } from "../../core/block/parametric";
import { machineViewPositions } from "../../core/machine/machineRules";
import { createDocument, getEntity } from "../../core/model";
import { normalizeDimensionStyleTable } from "../../core/dimension/dimensionStyle";
import { parseProject, projectToJson } from "../../core/project/projectFormat";
import { normalizeTextStyleTable } from "../../core/text/textStyle";
import type { CadInsert, CadLayer, Point2D } from "../../types/cad";
import { machineExportWarnings, prepareMachinesForExport } from "../../io/dxf/export/dxfMachines";
import { createBlock } from "./blocks";
import { copyToClipboard, pasteClipboard } from "./clipboard";
import { DocumentSession } from "./documentSession";
import { createEditability } from "./editability";
import { placeMachine } from "./machine";
import { alignMachine, isMachineViewHidden, machineInfos, projectionGuides, setMachineViewsVisible } from "./machineViews";
import { setInsertParameters } from "./parametric";

const LAYERS: CadLayer[] = [{ name: "0", color: "#ffffff", visible: true }];
const STYLE = { layer: "0", color: "#ffffff" };
const ORIGIN: Point2D = { x: 1000, y: 500 };
const GAP = 600;

function setup() {
  const session = new DocumentSession(createDocument({ layers: LAYERS, entities: [] }));
  const editability = createEditability(null);
  expect(placeMachine(session, { position: ORIGIN, length: 3000, width: 600, gap: GAP }, STYLE).ok).toBe(true);
  return { session, editability };
}
const machine = (session: DocumentSession) => session.document.machines[0];
const view = (session: DocumentSession, kind: "top" | "front" | "side") => getEntity(session.document, machine(session).views[kind]!) as CadInsert;
const near = (a: Point2D, b: Point2D) => {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
};
const offsetView = (session: DocumentSession, kind: "top" | "front" | "side", dx: number, dy: number) => {
  const insert = view(session, kind);
  const outcome = session.apply({ label: "個別に動かす", changes: [{ kind: "replace", before: insert, after: { ...insert, position: { x: insert.position.x + dx, y: insert.position.y + dy } }, index: session.document.indexById.get(insert.id)! }] });
  expect(outcome.ok).toBe(true);
};

describe("show / hide a view", () => {
  it("hides a view (not drawn, no bounds) and shows it again; each is one undo step", () => {
    const { session, editability } = setup();
    const result = setMachineViewsVisible(session, editability, "機械1", { side: false });
    expect(result.ok, result.message).toBe(true);
    expect(isMachineViewHidden(view(session, "side"))).toBe(true);
    expect(expandInsert(view(session, "side"))).toHaveLength(0);
    expect(expandInsert(view(session, "front")).length).toBeGreaterThan(0);
    expect(session.nextUndoLabel).toBe("機械「機械1」の側面図を非表示");
    session.undo();
    expect(isMachineViewHidden(view(session, "side"))).toBe(false);
    session.redo();
    expect(setMachineViewsVisible(session, editability, "機械1", { side: true }).ok).toBe(true);
    expect("machineHidden" in view(session, "side")).toBe(false);
    expect(expandInsert(view(session, "side")).length).toBeGreaterThan(0);
  });

  it("hides and shows several views in one step; a no-op and an unknown machine are refused", () => {
    const { session, editability } = setup();
    expect(setMachineViewsVisible(session, editability, "機械1", { top: false, front: false, side: true }).ok).toBe(true);
    expect(session.nextUndoLabel).toBe("機械「機械1」の平面図・正面図を非表示");
    expect(machineInfos(session.document)[0].views).toMatchObject({ top: { shown: false }, front: { shown: false }, side: { shown: true } });
    const before = session.document;
    expect(setMachineViewsVisible(session, editability, "機械1", { top: false }).ok).toBe(false);
    expect(setMachineViewsVisible(session, editability, "ない", { top: false }).message).toContain("ありません");
    expect(session.document).toBe(before);
    // 名前の大文字・小文字は区別しない
    expect(setMachineViewsVisible(session, editability, "機械1", { top: true }).ok).toBe(true);
  });

  it("a hidden view still follows L and W (and shows up in the right place when shown again)", () => {
    const { session, editability } = setup();
    expect(setMachineViewsVisible(session, editability, "機械1", { side: false }).ok).toBe(true);
    expect(setInsertParameters(session, editability, machine(session).views.top!, { L: 4000, W: 800 }).ok).toBe(true);
    expect(parameterValues(view(session, "side"))).toEqual({ W: 800 });
    expect(isMachineViewHidden(view(session, "side"))).toBe(true);
    near(view(session, "side").position, machineViewPositions(ORIGIN, { length: 4000, width: 800 }, GAP).side);
  });

  it("refuses to hide a view that can not be edited", () => {
    const { session } = setup();
    const lockedFront = { isEditable: () => true, reasonFor: (id: string) => (id === machine(session).views.front ? "ロックされています" : null) };
    const before = session.document;
    expect(setMachineViewsVisible(session, lockedFront, "機械1", { front: false, top: false }).message).toContain("正面図が編集できません");
    expect(session.document).toBe(before);
  });
});

describe("the hidden mark belongs to machine views only", () => {
  it("refuses a hidden mark on an insert that is not a machine view", () => {
    const { session } = setup();
    const loose = { ...view(session, "front"), id: "n99", position: { x: 9000, y: 0 } } as CadInsert;
    expect(session.apply({ label: "足す", changes: [{ kind: "add", entity: loose, index: session.document.entities.length }] }).ok).toBe(true);
    const outcome = session.apply({ label: "隠す", changes: [{ kind: "replace", before: loose, after: { ...loose, machineHidden: true }, index: session.document.indexById.get("n99")! }] });
    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? "" : outcome.error).toContain("機械の図ではないので");
  });

  it("a copy of a hidden view comes back as a plain, visible insert", () => {
    const { session, editability } = setup();
    expect(setMachineViewsVisible(session, editability, "機械1", { front: false }).ok).toBe(true);
    const hidden = view(session, "front");
    const copy = { ...hidden, id: "n77", position: { x: hidden.position.x + 5000, y: hidden.position.y } };
    const outcome = session.apply({ label: "複写", changes: [{ kind: "add", entity: copy, index: session.document.entities.length }] });
    expect(outcome.ok, outcome.ok ? "" : outcome.error).toBe(true);
    const added = getEntity(session.document, "n77") as CadInsert;
    expect("machineHidden" in added).toBe(false);
    expect(expandInsert(added).length).toBeGreaterThan(0);
  });

  it("saves and reads back; a file whose hidden mark is on a non-machine insert is refused", () => {
    const { session, editability } = setup();
    expect(setMachineViewsVisible(session, editability, "機械1", { top: false }).ok).toBe(true);
    const content = { document: session.document, styles: { text: normalizeTextStyleTable(undefined), dimension: normalizeDimensionStyleTable(undefined) }, source: null, savedAt: "x" };
    const json = JSON.parse(JSON.stringify(projectToJson(content)));
    const back = parseProject(json);
    expect(isMachineViewHidden(getEntity(back.document, machine(session).views.top!) as CadInsert)).toBe(true);
    expect(isMachineViewHidden(getEntity(back.document, machine(session).views.front!) as CadInsert)).toBe(false);
    // 機械の表から図を外すと、目印が残る参照は、機械の図ではなくなる
    const broken = JSON.parse(JSON.stringify(json));
    broken.machines = [];
    expect(() => parseProject(broken)).toThrow("機械の図ではないので");
  });
});

describe("align (MALIGN)", () => {
  it("rule: puts the top and side views back to the rule positions (one undo step); the front view stays", () => {
    const { session, editability } = setup();
    offsetView(session, "top", 70, -30);
    offsetView(session, "side", -20, 55);
    const front = view(session, "front");
    const result = alignMachine(session, editability, "機械1", "rule");
    expect(result.ok, result.message).toBe(true);
    const rule = machineViewPositions(ORIGIN, { length: 3000, width: 600 }, GAP);
    near(view(session, "top").position, rule.top);
    near(view(session, "side").position, rule.side);
    expect(view(session, "front")).toBe(front);
    expect(session.nextUndoLabel).toBe("機械「機械1」を整列(平面図・側面図を規則の位置へ)");
    session.undo();
    near(view(session, "top").position, { x: rule.top.x + 70, y: rule.top.y - 30 });
  });

  it("projection: only the projection axes are aligned (top: left-right, side: floor height); the gaps stay", () => {
    const { session, editability } = setup();
    offsetView(session, "top", 70, -30);
    offsetView(session, "side", -20, 55);
    expect(alignMachine(session, editability, "機械1", "projection").ok).toBe(true);
    const rule = machineViewPositions(ORIGIN, { length: 3000, width: 600 }, GAP);
    near(view(session, "top").position, { x: rule.top.x, y: rule.top.y - 30 });
    near(view(session, "side").position, { x: rule.side.x - 20, y: rule.side.y });
  });

  it("a single view can be chosen; an already aligned machine says so and changes nothing", () => {
    const { session, editability } = setup();
    offsetView(session, "top", 10, 10);
    offsetView(session, "side", 10, 10);
    expect(alignMachine(session, editability, "機械1", "rule", ["top"]).ok).toBe(true);
    const rule = machineViewPositions(ORIGIN, { length: 3000, width: 600 }, GAP);
    near(view(session, "top").position, rule.top);
    near(view(session, "side").position, { x: rule.side.x + 10, y: rule.side.y + 10 });
    expect(alignMachine(session, editability, "機械1", "rule").ok).toBe(true);
    const before = session.document;
    const again = alignMachine(session, editability, "機械1", "rule");
    expect(again.ok && again.message).toContain("すでに整列");
    expect(session.document).toBe(before);
  });

  it("works for a machine turned as a whole (90 degrees)", () => {
    const { session, editability } = setup();
    const turn = (p: Point2D): Point2D => ({ x: ORIGIN.x - (p.y - ORIGIN.y), y: ORIGIN.y + (p.x - ORIGIN.x) });
    const changes = (["top", "front", "side"] as const).map((kind) => {
      const insert = view(session, kind);
      return { kind: "replace" as const, before: insert, after: { ...insert, position: turn(insert.position), rotation: Math.PI / 2 }, index: session.document.indexById.get(insert.id)! };
    });
    expect(session.apply({ label: "回す", changes }).ok).toBe(true);
    offsetView(session, "top", 40, 25);
    expect(alignMachine(session, editability, "機械1", "rule").ok).toBe(true);
    const rule = machineViewPositions(ORIGIN, { length: 3000, width: 600 }, GAP);
    near(view(session, "top").position, turn(rule.top));
  });

  it("refuses when there is no front view, the machine is unknown, or a view to move can not be edited", () => {
    const { session, editability } = setup();
    expect(alignMachine(session, editability, "ない", "rule").message).toContain("ありません");
    offsetView(session, "top", 10, 0);
    const lockedTop = { isEditable: () => true, reasonFor: (id: string) => (id === machine(session).views.top ? "ロックされています" : null) };
    const before = session.document;
    expect(alignMachine(session, lockedTop, "機械1", "rule").message).toContain("平面図が編集できません");
    expect(session.document).toBe(before);
    const front = view(session, "front");
    expect(session.apply({ label: "削除", changes: [{ kind: "remove", entity: front, index: session.document.indexById.get(front.id)! }] }).ok).toBe(true);
    expect(alignMachine(session, editability, "機械1", "rule").message).toContain("正面図が無い");
  });
});

describe("projection guides (display only)", () => {
  it("two vertical lines (front → top) and two horizontal lines (front → side) at the rule positions", () => {
    const { session } = setup();
    const guides = projectionGuides(session.document);
    expect(guides).toHaveLength(4);
    const far = machineViewPositions({ x: 0, y: 0 }, { length: 3000, width: 600 }, GAP);
    expect(guides[0]).toEqual({ a: { x: 1000, y: 500 }, b: { x: 1000, y: 500 + far.top.y + 300 } });
    expect(guides[1].a).toEqual({ x: 4000, y: 500 });
    expect(guides[2]).toEqual({ a: { x: 1000, y: 500 }, b: { x: 1000 + far.side.x + 300, y: 500 } });
    expect(guides[3].a).toEqual({ x: 1000, y: 1300 });
  });

  it("only joins the views that are shown; none when the front view is hidden or there is no machine", () => {
    const { session, editability } = setup();
    expect(setMachineViewsVisible(session, editability, "機械1", { side: false }).ok).toBe(true);
    expect(projectionGuides(session.document)).toHaveLength(2);
    expect(setMachineViewsVisible(session, editability, "機械1", { front: false }).ok).toBe(true);
    expect(projectionGuides(session.document)).toHaveLength(0);
    expect(projectionGuides(createDocument({ layers: LAYERS, entities: [] }))).toHaveLength(0);
  });
});

describe("DXF export", () => {
  it("does not write hidden machine views, and says so", () => {
    const { session, editability } = setup();
    expect(machineExportWarnings(session.document)).toHaveLength(1);
    expect(setMachineViewsVisible(session, editability, "機械1", { front: false }).ok).toBe(true);
    expect(machineExportWarnings(session.document)).toHaveLength(2);
    const prepared = prepareMachinesForExport(session.document);
    expect(prepared.document.entities).toHaveLength(2);
    expect(prepared.document.entities.map((entity) => entity.id)).not.toContain(machine(session).views.front);
    expect(prepared.document.groups[0].ids).toHaveLength(2);
    expect(prepared.notes[0]).toContain("書き出していません");
    expect(prepared.document.indexById.get(machine(session).views.side!)).toBe(1);
    // 非表示の図が無ければ、図面はそのまま
    expect(setMachineViewsVisible(session, editability, "機械1", { front: true }).ok).toBe(true);
    expect(prepareMachinesForExport(session.document).document).toBe(session.document);
  });
});

describe("no hidden mark outside the machine views (copy, block, file)", () => {
  it("copy and paste (also as a block) of a hidden view gives a plain, visible reference", () => {
    const { session, editability } = setup();
    expect(setMachineViewsVisible(session, editability, "機械1", { front: false }).ok).toBe(true);
    const copied = copyToClipboard(session.document, editability, [machine(session).views.front!], null);
    expect(copied.ok).toBe(true);
    if (!copied.ok) return;
    expect(copied.clipboard.entities.every((entity) => !("machineHidden" in entity))).toBe(true);
    const pasted = pasteClipboard(session, copied.clipboard, { offset: { x: 9000, y: 0 }, asBlock: false, allowTableChanges: true, style: STYLE });
    expect(pasted.ok, pasted.message).toBe(true);
    const asBlock = pasteClipboard(session, copied.clipboard, { offset: { x: 0, y: 9000 }, asBlock: true, allowTableChanges: true, style: STYLE });
    expect(asBlock.ok, asBlock.message).toBe(true);
    expect(session.document.entities.some((entity) => entity.type === "INSERT" && entity.machineHidden === true && entity.id !== machine(session).views.front)).toBe(false);
  });

  it("BLOCK of a selection that holds a hidden view makes a visible reference inside; the apply layer refuses a hidden mark inside a definition", () => {
    const { session, editability } = setup();
    expect(setMachineViewsVisible(session, editability, "機械1", { front: false }).ok).toBe(true);
    const sample = view(session, "top");
    const made = createBlock(session, editability, [machine(session).views.front!], { name: "部品", basePoint: { x: 0, y: 0 }, category: null, redefine: false, style: STYLE });
    expect(made.ok, made.message).toBe(true);
    const block = session.document.blocks.find((item) => item.name === "部品")!;
    expect(block.entities.every((entity) => !("machineHidden" in entity))).toBe(true);
    // 直接、定義の中に目印を入れる変更は、断る
    const hiddenChild = { ...sample, id: "n500", machineHidden: true as const };
    const bad = { name: "不正", basePoint: { x: 0, y: 0 }, entities: [hiddenChild] };
    const outcome = session.apply({ label: "不正な定義", changes: [{ kind: "blockAdd", block: bad, index: session.document.blocks.length }] });
    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? "" : outcome.error).toContain("非表示の機械の図は入れられません");
  });

  it("the DXF working document drops the hidden views from the machine table too", () => {
    const { session, editability } = setup();
    expect(setMachineViewsVisible(session, editability, "機械1", { top: false, side: false }).ok).toBe(true);
    const prepared = prepareMachinesForExport(session.document);
    expect(Object.keys(prepared.document.machines[0].views)).toEqual(["front"]);
    expect(setMachineViewsVisible(session, editability, "機械1", { front: false }).ok).toBe(true);
    expect(prepareMachinesForExport(session.document).document.machines).toHaveLength(0);
  });
});
