// 属性の一覧(設備一覧。Phase 20d)の表と CSV
import { describe, expect, it } from "vitest";
import type { CadBlock, CadEntity, CadInsert, CadText, EquipmentListSettings, Point2D } from "../../types/cad";
import { availableColumns, buildAttributeTable, buildEquipmentTable, columnFromKey, columnKey, columnsToSettings, compareCells, exportTargets, isPlainNumber, resolveColumns, tableColumnsOf, toCsv, toSheetRows } from "./attributeExport";
import type { ExportColumn, TableColumn } from "./attributeExport";
import { equipmentListProblem, MAX_EQUIPMENT_COLUMNS } from "../../core/equipment/equipmentList";

const pt = (x: number, y: number): Point2D => ({ x, y });
const attdef = (id: string, tag: string, defaultValue = ""): CadText => ({
  id,
  type: "TEXT",
  layer: "0",
  color: "#ffffff",
  position: pt(0, 0),
  text: tag,
  height: 2.5,
  rotation: 0,
  horizontalAlign: "left",
  verticalAlign: "baseline",
  attribute: { prompt: tag, defaultValue },
});
const CONV: CadBlock = { name: "Conv", basePoint: pt(0, 0), entities: [attdef("a", "MODEL"), attdef("b", "L", "1000")] };
const MOTOR: CadBlock = { name: "Motor", basePoint: pt(0, 0), entities: [attdef("c", "MODEL"), attdef("d", "KW")] };
const PLAIN: CadBlock = { name: "Plain", basePoint: pt(0, 0), entities: [] };
const insert = (id: string, block: CadBlock, attributes: Record<string, string> | undefined, x = 0, rotation = 0): CadEntity =>
  ({ id, type: "INSERT", layer: "P", color: "#ffffff", block, position: pt(x, -0.0001), rotation, scale: 1, ...(attributes === undefined ? {} : { attributes }) }) as CadEntity;
const line: CadEntity = { id: "l", type: "LINE", layer: "0", color: "#ffffff", start: pt(0, 0), end: pt(1, 0) };

const ENTITIES: CadEntity[] = [
  insert("1", CONV, { MODEL: "BC-1", L: "2000" }, 10, Math.PI / 2),
  line,
  insert("2", MOTOR, { MODEL: "M-1", KW: "0.4" }, 20),
  insert("3", PLAIN, undefined, 30),
  insert("4", CONV, { MODEL: "BC-1", L: "2000" }, 40, -Math.PI / 2),
  insert("5", CONV, { MODEL: "BC-2" }, 50),
];

describe("targets and columns", () => {
  it("are the top-level inserts in drawing order (only those with attributes unless asked); attribute columns come in first-seen order", () => {
    expect(exportTargets(ENTITIES, true).map((e) => e.id)).toEqual(["1", "2", "4", "5"]);
    expect(exportTargets(ENTITIES, false).map((e) => e.id)).toEqual(["1", "2", "3", "4", "5"]);
    expect(availableColumns(exportTargets(ENTITIES, true)).map(columnKey)).toEqual(["no", "block", "layer", "x", "y", "rotation", "scale", "attribute:MODEL", "attribute:L", "attribute:KW"]);
  });
});

describe("table", () => {
  const columns: ExportColumn[] = [{ kind: "no" }, { kind: "block" }, { kind: "attribute", tag: "MODEL" }, { kind: "attribute", tag: "L" }, { kind: "x" }, { kind: "y" }, { kind: "rotation" }];

  it("one row per insert: a number, values (missing value = default, tag not in the block = blank), rounded coordinates and degrees", () => {
    const table = buildAttributeTable(exportTargets(ENTITIES, true), columns, false);
    expect(table.header).toEqual(["No", "ブロック名", "MODEL", "L", "挿入点X", "挿入点Y", "回転(度)"]);
    expect(table.rows).toEqual([
      ["1", "Conv", "BC-1", "2000", "10", "0", "90"],
      ["2", "Motor", "M-1", "", "20", "0", "0"],
      ["3", "Conv", "BC-1", "2000", "40", "0", "270"],
      ["4", "Conv", "BC-2", "1000", "50", "0", "0"],
    ]);
  });

  it("grouped: per-insert columns are left out, equal rows are counted in a quantity column (first-seen order)", () => {
    const table = buildAttributeTable(exportTargets(ENTITIES, true), columns, true);
    expect(table.header).toEqual(["No", "ブロック名", "MODEL", "L", "数量"]);
    expect(table.rows).toEqual([
      ["1", "Conv", "BC-1", "2000", "2"],
      ["2", "Motor", "M-1", "", "1"],
      ["3", "Conv", "BC-2", "1000", "1"],
    ]);
  });
});

describe("CSV", () => {
  it("has a BOM and CRLF, quotes commas, quotes, new lines and outer spaces, and keeps formula-like text from running (numbers stay numbers)", () => {
    const csv = toCsv({ header: ["A", "B"], rows: [["x,y", 'say "hi"'], [" pad", "=SUM(A1)"], ["-5", "-x"], ["@me", "+1.5"]] });
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv.slice(1).split("\r\n")).toEqual(["A,B", '"x,y","say ""hi"""', `" pad",'=SUM(A1)`, "-5,'-x", "'@me,+1.5", ""]);
    // 前に空白のある式も、式として読ませない(空白を読み飛ばすソフトがあるため。Codex の指摘)。前に空白のある数値は、そのまま
    const padded = toCsv({ header: ["A"], rows: [[" =1+1"], ["\u3000@x"], [" -5"]] });
    expect(padded.slice(1).split("\r\n")).toEqual(["A", "' =1+1", "'\u3000@x", '" -5"', ""]);
  });
});

describe("equipment list (Phase 31): sort, labels and spreadsheet cells", () => {
  const SIZES: CadBlock = { name: "Size", basePoint: pt(0, 0), entities: [attdef("s", "MODEL"), attdef("t", "QTY")] };
  const rows = [
    insert("a", SIZES, { MODEL: "A10", QTY: "10" }),
    insert("b", SIZES, { MODEL: "A2", QTY: "9" }),
    insert("c", SIZES, { MODEL: "", QTY: "" }),
    insert("d", SIZES, { MODEL: "B1", QTY: "007" }),
  ] as CadInsert[];
  const columns: TableColumn[] = [{ column: { kind: "no" } }, { column: { kind: "attribute", tag: "MODEL" }, label: "型式" }, { column: { kind: "attribute", tag: "QTY" } }];

  it("sorts numbers by size and text with numbers inside by number (A2 < A10); blanks go last in both directions; No follows the new order", () => {
    const up = buildEquipmentTable(rows, columns, { grouped: false, sort: { key: "attribute:MODEL", descending: false } });
    expect(up.header).toEqual(["No", "型式", "QTY"]);
    expect(up.rows.map((row) => row.cells)).toEqual([["1", "A2", "9"], ["2", "A10", "10"], ["3", "B1", "007"], ["4", "", ""]]);
    expect(up.rows.map((row) => row.ids)).toEqual([["b"], ["a"], ["d"], ["c"]]);
    const down = buildEquipmentTable(rows, columns, { grouped: false, sort: { key: "attribute:QTY", descending: true } });
    expect(down.rows.map((row) => row.cells[2])).toEqual(["10", "9", "007", ""]);
    // 並べ替えの列が表に無ければ、図面の順
    expect(buildEquipmentTable(rows, columns, { grouped: false, sort: { key: "layer", descending: false } }).rows.map((row) => row.ids[0])).toEqual(["a", "b", "c", "d"]);
  });

  it("compares numbers before text, and equal values keep their order", () => {
    expect(["b", "10", "", "2", "a"].sort((x, y) => compareCells(x, y))).toEqual(["2", "10", "a", "b", ""]);
    expect(compareCells("1.50", "1.5")).toBe(0);
  });

  it("spreadsheet cells: number columns and plain-number attributes become numbers; leading zeros, long digit strings and formulas stay text; blanks are empty", () => {
    const table = buildEquipmentTable(
      [insert("x", SIZES, { MODEL: "=1+1", QTY: "007" }), insert("y", SIZES, { MODEL: "1234567890123456", QTY: "-2.5" })] as CadInsert[],
      [{ column: { kind: "no" } }, { column: { kind: "attribute", tag: "MODEL" } }, { column: { kind: "attribute", tag: "QTY" } }, { column: { kind: "x" } }, { column: { kind: "layer" } }],
      { grouped: true, sort: null },
    );
    expect(toSheetRows(table)).toEqual([
      [1, "=1+1", "007", "P", 1],
      [2, "1234567890123456", -2.5, "P", 1],
    ]);
    expect(isPlainNumber("0")).toBe(true);
    expect(isPlainNumber("0.25")).toBe(true);
    expect(isPlainNumber("1e3")).toBe(false);
    expect(isPlainNumber(" 1")).toBe(false);
    expect(isPlainNumber("123456789012345")).toBe(true);
    // 数にすると表記が変わる値は、文字のまま(Codex の指摘)
    for (const text of ["1.00", "1.50", "-0", "0.10"]) expect(isPlainNumber(text), text).toBe(false);
  });

  it("column keys turn back into columns; unknown keys do not", () => {
    for (const column of [{ kind: "machine" }, { kind: "attribute", tag: "A:B" }, { kind: "parameter", name: "L" }, { kind: "scale" }] as ExportColumn[]) expect(columnFromKey(columnKey(column))).toEqual(column);
    expect(columnFromKey("quantity")).toBeNull();
    expect(columnFromKey("attribute:")).toBeNull();
  });

  it("saved settings decide order, visibility and labels; new columns are added at the end; hidden settings of missing columns are kept", () => {
    const available = availableColumns(rows);
    const settings: EquipmentListSettings = { columns: [{ key: "attribute:QTY", visible: true, label: "数" }, { key: "attribute:GONE", visible: true }, { key: "no", visible: false }], grouped: false, includeWithoutAttributes: false, sort: null };
    const resolved = resolveColumns(available, settings);
    expect(resolved.slice(0, 3).map((item) => [item.key, item.visible, item.label])).toEqual([["attribute:QTY", true, "数"], ["no", false, undefined], ["block", true, undefined]]);
    expect(tableColumnsOf(resolved).map((item) => columnKey(item.column))).toEqual(["attribute:QTY", "block", "attribute:MODEL"]);
    const moved = [resolved[1], resolved[0], ...resolved.slice(2)];
    expect(columnsToSettings(moved, settings.columns).map((item) => item.key)).toEqual(["no", "attribute:QTY", "block", "layer", "x", "y", "rotation", "scale", "attribute:MODEL", "attribute:GONE"]);
    // 上限を超えるなら、図面に無い列の設定の古いものを捨てる(列の設定を変えられなくならないように。Codex の指摘)
    const many = Array.from({ length: MAX_EQUIPMENT_COLUMNS }, (_, i) => ({ key: `attribute:OLD${i}`, visible: true }));
    const trimmed = columnsToSettings(moved, many);
    expect(trimmed).toHaveLength(MAX_EQUIPMENT_COLUMNS);
    expect(trimmed.slice(0, 9).map((item) => item.key)).toEqual(moved.map((item) => item.key));
    expect(trimmed[9].key).toBe("attribute:OLD0");
    expect(equipmentListProblem({ ...settings, columns: trimmed })).toBeNull();
  });
});
