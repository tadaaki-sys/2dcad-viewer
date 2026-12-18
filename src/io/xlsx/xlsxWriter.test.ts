// XLSX の書き出し(Phase 31): ZIP の中身(Office Open XML)を読んで確かめる。式は書かず、文字は共有文字列、数は数のセル
import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { buildXlsx, columnName, encodeCellText, safeSheetName, XLSX_MAX_CELL_TEXT } from "./xlsxWriter";

function partsOf(bytes: Uint8Array): Record<string, string> {
  const files = unzipSync(bytes);
  return Object.fromEntries(Object.entries(files).map(([name, data]) => [name, strFromU8(data)]));
}

/** 共有文字列の表(<si> の順) */
function sharedStrings(xml: string): string[] {
  return [...xml.matchAll(/<si><t(?: xml:space="preserve")?>([\s\S]*?)<\/t><\/si>/g)].map((match) => match[1]);
}

describe("xlsx", () => {
  it("has the parts Excel needs, one sheet with the given name, a bold frozen header and column widths", () => {
    const parts = partsOf(buildXlsx("設備一覧", ["No", "型式"], [[1, "BC-1"]]));
    expect(Object.keys(parts).sort()).toEqual(["[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/sharedStrings.xml", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml"]);
    expect(parts["xl/workbook.xml"]).toContain('<sheet name="設備一覧" sheetId="1" r:id="rId1"/>');
    const sheet = parts["xl/worksheets/sheet1.xml"];
    expect(sheet).toContain('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>');
    expect(sheet).toContain('<c r="A1" s="1" t="s"><v>0</v></c>');
    expect(sheet).toContain('<c r="A2"><v>1</v></c>');
    expect(sheet).toContain('<c r="B2" t="s"><v>2</v></c>');
    expect(sheet).toMatch(/<col min="2" max="2" width="\d+" customWidth="1"\/>/);
    for (const xml of Object.values(parts)) expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>')).toBe(true);
  });

  it("writes text as shared strings, never as formulas; escapes XML; keeps outer spaces and new lines; encodes characters XML cannot hold", () => {
    const parts = partsOf(buildXlsx("S", ["A"], [["=SUM(A1:A9)"], ["<a & b>\"'"], [" pad "], ["x\ny"], ["bad\u0001char"], ["=SUM(A1:A9)"]]));
    const sheet = parts["xl/worksheets/sheet1.xml"];
    expect(sheet).not.toContain("<f>");
    expect(sharedStrings(parts["xl/sharedStrings.xml"])).toEqual(["A", "=SUM(A1:A9)", "&lt;a &amp; b&gt;&quot;'", " pad ", "x\ny", "bad_x0001_char"]);
    // 同じ文字は、1 つの共有文字列を使う
    expect(parts["xl/sharedStrings.xml"]).toContain('count="7" uniqueCount="6"');
    expect(sheet).toContain('<c r="A7" t="s"><v>1</v></c>');
  });

  it("writes finite numbers (negative, decimals, -0 as 0); skips blank cells; refuses NaN", () => {
    const sheet = partsOf(buildXlsx("S", ["N", "M"], [[-2.5, null], [-0, ""], [0.1, 3]]))["xl/worksheets/sheet1.xml"];
    expect(sheet).toContain('<row r="2"><c r="A2"><v>-2.5</v></c></row>');
    expect(sheet).toContain('<row r="3"><c r="A3"><v>0</v></c></row>');
    expect(sheet).toContain('<c r="B4"><v>3</v></c>');
    expect(() => buildXlsx("S", ["N"], [[Number.NaN]])).toThrow("有限の数");
  });

  it("encodes as Excel reads back (ST_Xstring): control characters and CR as _xHHHH_, a literal _xHHHH_ with an escaped underscore (Codex)", () => {
    expect(encodeCellText("a\u0001b\u001fc\rd\te\nf")).toBe("a_x0001_b_x001F_c_x000D_d\te\nf");
    expect(encodeCellText("_x0041_ and _X0041_ and _x004_ and __x0041__")).toBe("_x005F_x0041_ and _X0041_ and _x004_ and __x005F_x0041__");
    expect(encodeCellText("\uffff<&>")).toBe("_xFFFF_&lt;&amp;&gt;");
    // 絵文字(サロゲートの対)は、そのまま
    expect(encodeCellText("😀")).toBe("😀");
  });

  it("refuses a broken character (a lone surrogate cannot be written in any form)", () => {
    expect(() => buildXlsx("S", ["A"], [["x\ud800y"]])).toThrow("A2");
    expect(() => buildXlsx("S", ["A"], [["😀"]])).not.toThrow();
  });

  it("refuses text longer than an Excel cell holds (rather than cutting it)", () => {
    expect(() => buildXlsx("S", ["A"], [["x".repeat(XLSX_MAX_CELL_TEXT + 1)]])).toThrow("長すぎます");
    expect(() => buildXlsx("S", ["A"], [["x".repeat(XLSX_MAX_CELL_TEXT)]])).not.toThrow();
  });

  it("names columns A … Z, AA … and makes sheet names safe", () => {
    expect([0, 25, 26, 51, 52, 701, 702, 16383].map(columnName)).toEqual(["A", "Z", "AA", "AZ", "BA", "ZZ", "AAA", "XFD"]);
    expect(safeSheetName("a/b:c*?[d]\\")).toBe("a_b_c___d__");
    expect(safeSheetName("")).toBe("Sheet1");
    expect(safeSheetName("x".repeat(40))).toHaveLength(31);
  });

  it("a header-only sheet (no rows) has no frozen pane and still opens", () => {
    const sheet = partsOf(buildXlsx("S", ["A", "B"], []))["xl/worksheets/sheet1.xml"];
    expect(sheet).not.toContain("<pane");
    expect(sheet).toContain('<row r="1">');
  });
});
