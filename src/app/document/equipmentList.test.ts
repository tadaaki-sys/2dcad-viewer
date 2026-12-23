// 設備一覧(Phase 31): 設定の変更は Undo の 1 段階で、プロジェクトファイルに保存して読み戻せる。
// 機械(Phase 28)は 3 つの図を 1 台と数え、パラメータ(L・W)と機械名の列が出る。図面が変わると、表も変わる
import { describe, expect, it } from "vitest";
import { createDocument, getEntity } from "../../core/model";
import { parseProject, projectToJson } from "../../core/project/projectFormat";
import { normalizeDimensionStyleTable } from "../../core/dimension/dimensionStyle";
import { normalizeTextStyleTable } from "../../core/text/textStyle";
import { EMPTY_EQUIPMENT_LIST } from "../../core/equipment/equipmentList";
import type { CadInsert, CadLayer, EquipmentListSettings } from "../../types/cad";
import { availableColumns, buildEquipmentTable, columnKey, equipmentContextOf, exportTargets, resolveColumns, tableColumnsOf } from "./attributeExport";
import { DocumentSession } from "./documentSession";
import { setEquipmentList } from "./equipmentList";
import { placeMachine } from "./machine";
import { setInsertParameters } from "./parametric";
import { createEditability } from "./editability";
import { migrateProject } from "../../core/project/projectMigration";
import type { CadEntity, CadMachine } from "../../types/cad";

const LAYERS: CadLayer[] = [{ name: "0", color: "#ffffff", visible: true }];
const STYLE = { layer: "0", color: "#ffffff" };

function setup() {
  const session = new DocumentSession(createDocument({ layers: LAYERS, entities: [] }));
  expect(placeMachine(session, { position: { x: 0, y: 0 }, length: 3000, width: 600, gap: 600 }, STYLE).ok).toBe(true);
  expect(placeMachine(session, { position: { x: 0, y: 10000 }, length: 4500, width: 900, gap: 600 }, STYLE).ok).toBe(true);
  return session;
}

/** パネルと同じ手順で、表を作る */
function tableOf(session: DocumentSession) {
  const document = session.document;
  const context = equipmentContextOf(document.entities, document.machines);
  const inserts = exportTargets(document.entities, !document.equipmentList.includeWithoutAttributes, context.machines, context.byId);
  const resolved = resolveColumns(availableColumns(inserts, context), document.equipmentList);
  return buildEquipmentTable(inserts, tableColumnsOf(resolved), { grouped: document.equipmentList.grouped, sort: document.equipmentList.sort }, context);
}

describe("machines in the equipment list", () => {
  it("count once per machine (3 views = 1 row), with the machine name and the L・W parameter columns; a row knows all its views", () => {
    const session = setup();
    const table = tableOf(session);
    expect(table.header).toEqual(["No", "ブロック名", "機械名", "L", "W", "TYPE"]);
    expect(table.rows.map((row) => row.cells)).toEqual([
      ["1", "コンベヤ_標準", "機械1", "3000", "600", "ベルトコンベヤ"],
      ["2", "コンベヤ_標準", "機械2", "4500", "900", "ベルトコンベヤ"],
    ]);
    const first = session.document.machines[0];
    expect(new Set(table.rows[0].ids)).toEqual(new Set(Object.values(first.views)));
  });

  it("follows drawing changes: a new L value shows in the table (no stored copy of the table)", () => {
    const session = setup();
    const front = getEntity(session.document, session.document.machines[0].views.front!) as CadInsert;
    const outcome = setInsertParameters(session, createEditability(null), front.id, { L: 5000 });
    expect(outcome.ok, outcome.message).toBe(true);
    expect(tableOf(session).rows[0].cells[3]).toBe("5000");
  });

  it("a selection of only the side view still gives the machine one row", () => {
    const session = setup();
    const side = session.document.machines[1].views.side!;
    const context = equipmentContextOf(session.document.entities, session.document.machines);
    const inserts = exportTargets(
      session.document.entities.filter((entity) => entity.id === side),
      true,
      context.machines,
      context.byId,
    );
    expect(inserts.map((insert) => insert.id)).toEqual([side]);
    const table = buildEquipmentTable(inserts, tableColumnsOf(resolveColumns(availableColumns(inserts, context), EMPTY_EQUIPMENT_LIST)), { grouped: false, sort: null }, context);
    expect(table.rows.map((row) => row.cells)).toEqual([["1", "コンベヤ_側面", "機械2", "4500", "900", "ベルトコンベヤ"]]);
  });
});

describe("settings", () => {
  const settings = (session: DocumentSession, patch: Partial<EquipmentListSettings>): EquipmentListSettings => ({ ...session.document.equipmentList, ...patch });

  it("each change is one undo step; an unchanged setting adds no step; labels are trimmed and an empty label means the default", () => {
    const session = setup();
    expect(session.document.equipmentList).toBe(EMPTY_EQUIPMENT_LIST);
    const outcome = setEquipmentList(session, settings(session, { columns: [{ key: "attribute:TYPE", visible: true, label: " 種類 " }, { key: "block", visible: false, label: "  " }], sort: { key: "parameter:L", descending: true } }), "設備一覧の列を変更");
    expect(outcome).toEqual({ ok: true, message: "設備一覧の列を変更しました" });
    expect(session.document.equipmentList.columns).toEqual([{ key: "attribute:TYPE", visible: true, label: "種類" }, { key: "block", visible: false }]);
    const table = tableOf(session);
    expect(table.header).toEqual(["種類", "No", "機械名", "L", "W"]);
    // L の降順。No は、並べ替えたあとの番号
    expect(table.rows.map((row) => [row.cells[1], row.cells[2]])).toEqual([["1", "機械2"], ["2", "機械1"]]);
    expect(setEquipmentList(session, session.document.equipmentList).message).toBe("変更はありません");
    expect(session.undo()).toMatchObject({ type: "done", label: "設備一覧の列を変更" });
    expect(session.document.equipmentList).toBe(EMPTY_EQUIPMENT_LIST);
    expect(session.canUndo).toBe(true);
    expect(session.redo()).toMatchObject({ type: "done" });
    expect(session.document.equipmentList.sort).toEqual({ key: "parameter:L", descending: true });
  });

  it("refuses broken settings without changing the drawing", () => {
    const session = setup();
    expect(setEquipmentList(session, settings(session, { columns: [{ key: "no", visible: true, label: "a\nb" }] })).ok).toBe(false);
    expect(setEquipmentList(session, settings(session, { columns: [{ key: "zzz", visible: true }] })).message).toContain("識別子");
    expect(setEquipmentList(session, settings(session, { sort: { key: "", descending: false } })).ok).toBe(false);
    expect(session.document.equipmentList).toBe(EMPTY_EQUIPMENT_LIST);
  });

  it("grouped: equal machines are counted, sorting by the quantity works", () => {
    const session = setup();
    expect(placeMachine(session, { position: { x: 0, y: 20000 }, length: 3000, width: 600, gap: 600 }, STYLE).ok).toBe(true);
    // 機械名を隠すと、同じ大きさの機械 2 台が 1 行になる
    setEquipmentList(session, settings(session, { grouped: true, columns: [{ key: "machine", visible: false }], sort: { key: "quantity", descending: true } }));
    const table = tableOf(session);
    expect(table.header).toEqual(["No", "ブロック名", "L", "W", "TYPE", "数量"]);
    expect(table.rows.map((row) => row.cells)).toEqual([
      ["1", "コンベヤ_標準", "3000", "600", "ベルトコンベヤ", "2"],
      ["2", "コンベヤ_標準", "4500", "900", "ベルトコンベヤ", "1"],
    ]);
    expect(table.rows[0].ids).toHaveLength(6);
  });

  it("columns that are not in the drawing now stay in the settings (order and label come back with the attribute)", () => {
    const session = setup();
    setEquipmentList(session, settings(session, { columns: [{ key: "attribute:MOTOR", visible: true, label: "モーター" }, { key: "block", visible: false }] }));
    const resolved = resolveColumns(availableColumns(exportTargets(session.document.entities, true)), session.document.equipmentList);
    expect(resolved.map((item) => item.key)).not.toContain("attribute:MOTOR");
    expect(resolved.map((item) => item.key)[0]).toBe("block");
    expect(availableColumns([]).map(columnKey)).toEqual(["no", "block", "layer", "x", "y", "rotation", "scale"]);
  });

  it("round trips through the project file", () => {
    const session = setup();
    setEquipmentList(session, settings(session, { columns: [{ key: "parameter:W", visible: true, label: "幅" }], grouped: true, sort: { key: "parameter:W", descending: false } }));
    const content = { document: session.document, styles: { text: normalizeTextStyleTable(undefined), dimension: normalizeDimensionStyleTable(undefined) }, source: null, savedAt: "" };
    const json = JSON.parse(JSON.stringify(projectToJson(content)));
    expect(json.projectVersion).toBe(10);
    expect(parseProject(json).document.equipmentList).toEqual(session.document.equipmentList);
  });
});

describe("large drawings and old files (Codex review)", () => {
  it("190,000 figures with 300 machines: a selection without the top views still gives one row per machine, quickly (no scan per view)", () => {
    const session = setup();
    const machineInserts = session.document.entities;
    const lines: CadEntity[] = Array.from({ length: 190_000 }, (_, i) => ({ id: `l${i}`, type: "LINE", layer: "0", color: "#ffffff", start: { x: i, y: 0 }, end: { x: i, y: 1 } }));
    // 機械 2 台の図を 150 回ずつ並べた、機械 300 台の表(ID は図ごとに別)
    const entities: CadEntity[] = [...lines];
    const machines: CadMachine[] = [];
    for (let k = 0; k < 150; k++) {
      for (const machine of session.document.machines) {
        const views: Record<string, string> = {};
        for (const [kind, id] of Object.entries(machine.views)) {
          const view = machineInserts.find((entity) => entity.id === id)!;
          const copy = { ...view, id: `${id}-${k}` };
          entities.push(copy);
          views[kind] = copy.id;
        }
        machines.push({ name: `${machine.name}-${k}`, gap: machine.gap, views });
      }
    }
    const context = equipmentContextOf(entities, machines);
    // 平面図を除いた選択: 正面図が、その機械を表す
    const topIds = new Set(machines.map((machine) => machine.views.top));
    const selection = entities.filter((entity) => !topIds.has(entity.id));
    const started = performance.now();
    const inserts = exportTargets(selection, true, context.machines, context.byId);
    const elapsed = performance.now() - started;
    expect(inserts).toHaveLength(300);
    expect(inserts.every((insert) => insert.id === machines.find((machine) => machine.views.front === insert.id)?.views.front)).toBe(true);
    expect(elapsed).toBeLessThan(2000);
  });

  it("a version 7 file opens with the default settings; a change, its undo and a save then work", () => {
    const session = setup();
    const content = { document: session.document, styles: { text: normalizeTextStyleTable(undefined), dimension: normalizeDimensionStyleTable(undefined) }, source: null, savedAt: "" };
    const json = JSON.parse(JSON.stringify(projectToJson(content)));
    delete json.equipmentList;
    json.projectVersion = 7;
    const migrated = migrateProject(json);
    expect(migrated).toMatchObject({ from: 7, migrated: true });
    const opened = new DocumentSession(parseProject(migrated.raw).document);
    expect(opened.document.equipmentList).toEqual(EMPTY_EQUIPMENT_LIST);
    expect(setEquipmentList(opened, { ...opened.document.equipmentList, grouped: true }).ok).toBe(true);
    expect(opened.undo()).toMatchObject({ type: "done" });
    expect(opened.document.equipmentList.grouped).toBe(false);
    expect(opened.redo()).toMatchObject({ type: "done" });
    const saved = JSON.parse(JSON.stringify(projectToJson({ ...content, document: opened.document })));
    expect(saved.projectVersion).toBe(10);
    expect(parseProject(saved).document.equipmentList.grouped).toBe(true);
  });
});
