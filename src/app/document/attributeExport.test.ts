// 属性の一覧(設備一覧。Phase 20d)の表と CSV
import { describe, expect, it } from "vitest";
import type { CadBlock, CadEntity, CadText, Point2D } from "../../types/cad";
import { availableColumns, buildAttributeTable, columnKey, exportTargets, toCsv } from "./attributeExport";
import type { ExportColumn } from "./attributeExport";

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
