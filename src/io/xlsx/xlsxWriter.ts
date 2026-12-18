// XLSX(Excel のブック)を書く(Phase 31。設備一覧の書き出し。要件 86)。ライブラリを足さず、fflate で ZIP にする。
//
// 1 枚のシート・見出しの行(太字・固定)・列の幅だけを持つ、最小の Office Open XML(ECMA-376)。
// 文字のセルは共有文字列(sharedStrings.xml)に入れる。式(<f>)は書かないので、= で始まる文字も、式としては読まれない。
// XML に書けない文字は _xHHHH_ の形で書く(Excel が元の文字に戻す)。
// 数のセルは、有限の数だけ(<v>)。空のセルは書かない。
import { strToU8, zipSync } from "fflate";
import type { Zippable } from "fflate";

/** セルの値: 文字・数・空 */
export type XlsxCell = string | number | null;

/** Excel の上限(行の数・列の数・1 つのセルの文字数) */
export const XLSX_MAX_ROWS = 1_048_576;
export const XLSX_MAX_COLUMNS = 16_384;
export const XLSX_MAX_CELL_TEXT = 32_767;

/** XML に書けない文字(タブ・改行以外の制御文字、対になっていないサロゲート、U+FFFE・U+FFFF)を除く(シートの名前だけに使う。セルの文字は encodeCellText) */
function xmlSafe(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "");
}

function escapeXml(text: string): string {
  return xmlSafe(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** 対になっていないサロゲート(UTF-8 にできない。どの形でも、元の文字には戻せない) */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/**
 * セルの文字を、共有文字列の <t> の中身にする(Office Open XML の ST_Xstring の形。Excel が元の文字に戻せる)。
 * XML に書けない文字(タブ・改行以外の制御文字、U+FFFE・U+FFFF)と CR は `_xHHHH_` に、もとから `_xHHHH_` の形の文字は、
 * 先頭の _ を `_x005F_` にする(Excel が、ほかの文字に読み替えないように)。値を黙って変えないため(Codex の指摘)
 */
export function encodeCellText(text: string): string {
  const encoded = text
    .replace(/_(?=x[0-9a-fA-F]{4}_)/g, "_x005F_")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000d\u000e-\u001f\ufffe\uffff]/g, (ch) => `_x${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`);
  return encoded.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** 列の番号(0 から)を、列の名前(A, B, …, Z, AA, …)にする */
export function columnName(index: number): string {
  let name = "";
  let n = index + 1;
  while (n > 0) {
    const rest = (n - 1) % 26;
    name = String.fromCharCode(65 + rest) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/** シートの名前として使える形にする(使えない文字 []:*?/\ を _ に、31 文字まで、空なら Sheet1) */
export function safeSheetName(name: string): string {
  const cleaned = xmlSafe(name).replace(/[[\]:*?/\\]/g, "_").replace(/^'+|'+$/g, "").slice(0, 31).trim();
  return cleaned === "" ? "Sheet1" : cleaned;
}

/** 表示の幅(全角は 2、半角は 1 と数える) */
function displayWidth(text: string): number {
  let width = 0;
  // eslint-disable-next-line no-control-regex
  for (const ch of text) width += /[\u0000-\u00ff\uff61-\uff9f]/.test(ch) ? 1 : 2;
  return width;
}

/** 数の書き方(Excel が読める形。-0 は 0) */
function numberText(value: number): string {
  return String(value === 0 ? 0 : value);
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;

const WORKBOOK_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`;

// 書式: 0 = ふつう、1 = 見出し(太字)
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Yu Gothic"/><family val="2"/></font><font><b/><sz val="11"/><name val="Yu Gothic"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/**
 * 1 枚のシートのブックを作る。header = 見出しの行(太字・スクロールしても上に残す)。rows = データの行(header と同じ列の数でなくてよい)。
 * 上限(行・列・セルの文字数)を超えたら例外(切り捨てて、気づかないまま値が欠けないように)。数でない数(NaN など)も例外
 */
export function buildXlsx(sheetName: string, header: readonly string[], rows: readonly (readonly XlsxCell[])[]): Uint8Array {
  if (rows.length + 1 > XLSX_MAX_ROWS) throw new Error(`行が多すぎます(Excel の上限は ${XLSX_MAX_ROWS.toLocaleString()} 行)`);
  let columnCount = header.length;
  for (const row of rows) if (row.length > columnCount) columnCount = row.length;
  if (columnCount > XLSX_MAX_COLUMNS) throw new Error(`列が多すぎます(Excel の上限は ${XLSX_MAX_COLUMNS.toLocaleString()} 列)`);

  const strings: string[] = [];
  const stringIndex = new Map<string, number>();
  let stringCount = 0;
  const stringRef = (text: string): number => {
    stringCount++;
    const known = stringIndex.get(text);
    if (known !== undefined) return known;
    strings.push(text);
    stringIndex.set(text, strings.length - 1);
    return strings.length - 1;
  };
  const widths = new Array<number>(columnCount).fill(0);

  const cellXml = (value: XlsxCell, row: number, column: number, style: number): string => {
    if (value === null || value === "") return "";
    const ref = `${columnName(column)}${row}`;
    const s = style === 0 ? "" : ` s="${style}"`;
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new Error(`${ref} の値が、有限の数ではありません`);
      const text = numberText(value);
      widths[column] = Math.max(widths[column], text.length);
      return `<c r="${ref}"${s}><v>${text}</v></c>`;
    }
    if (value.length > XLSX_MAX_CELL_TEXT) throw new Error(`${ref} の文字が長すぎます(Excel の上限は ${XLSX_MAX_CELL_TEXT.toLocaleString()} 文字)`);
    if (LONE_SURROGATE.test(value)) throw new Error(`${ref} の文字に、書き出せない文字(壊れた文字コード)があります`);
    widths[column] = Math.max(widths[column], displayWidth(value));
    return `<c r="${ref}"${s} t="s"><v>${stringRef(value)}</v></c>`;
  };
  const rowXml = (cells: readonly XlsxCell[], row: number, style: number): string => `<row r="${row}">${cells.map((value, column) => cellXml(value, row, column, style)).join("")}</row>`;

  const body = [rowXml(header, 1, 1), ...rows.map((cells, i) => rowXml(cells, i + 2, 0))].join("");
  const cols = widths.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(60, Math.max(6, width + 2))}" customWidth="1"/>`).join("");
  const frozen = rows.length > 0 ? `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>` : "";
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${frozen}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/>${cols === "" ? "" : `<cols>${cols}</cols>`}<sheetData>${body}</sheetData></worksheet>`;
  const shared = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${stringCount}" uniqueCount="${strings.length}">${strings
    .map((text) => {
      const escaped = encodeCellText(text);
      // 前後の空白・改行を、そのまま残す
      return /^\s|\s$|\n/.test(text) ? `<si><t xml:space="preserve">${escaped}</t></si>` : `<si><t>${escaped}</t></si>`;
    })
    .join("")}</sst>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escapeXml(safeSheetName(sheetName))}" sheetId="1" r:id="rId1"/></sheets></workbook>`;

  const files: Zippable = {
    "[Content_Types].xml": strToU8(CONTENT_TYPES),
    "_rels/.rels": strToU8(ROOT_RELS),
    "xl/workbook.xml": strToU8(workbook),
    "xl/_rels/workbook.xml.rels": strToU8(WORKBOOK_RELS),
    "xl/styles.xml": strToU8(STYLES),
    "xl/sharedStrings.xml": strToU8(shared),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  };
  return zipSync(files, { level: 6 });
}
