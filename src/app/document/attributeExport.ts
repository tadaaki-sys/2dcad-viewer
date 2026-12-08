// ブロックの属性の一覧(設備一覧。Phase 20d。仕様 47 の一部)を、表にして CSV に書き出す。React にも画面にも依存しない。
//
// 対象は、図面(または選択)の最上位の参照(入れ子の参照は数えない)。列は、固定の列(No・ブロック名・レイヤー・挿入点・回転・倍率)と、
// 属性のタグ(対象の参照のブロックにある順。最初に出てきた順)から選ぶ。
// まとめる(grouped)と、選んだ列(No・挿入点・回転を除く)の値がすべて同じ参照を1行にし、「数量」の列に数を出す。
import { attributeDefinitionsOf, attributeValueOf } from "../../core/block/blockAttributes";
import type { CadEntity, CadInsert } from "../../types/cad";

/** 表の列 */
export type ExportColumn =
  | { kind: "no" }
  | { kind: "block" }
  | { kind: "layer" }
  | { kind: "x" }
  | { kind: "y" }
  | { kind: "rotation" }
  | { kind: "scale" }
  | { kind: "attribute"; tag: string };

/** 列の識別子(画面の選択・順番の入れ替えに使う) */
export function columnKey(column: ExportColumn): string {
  return column.kind === "attribute" ? `attribute:${column.tag}` : column.kind;
}

const FIXED_LABELS: Record<Exclude<ExportColumn["kind"], "attribute">, string> = {
  no: "No",
  block: "ブロック名",
  layer: "レイヤー",
  x: "挿入点X",
  y: "挿入点Y",
  rotation: "回転(度)",
  scale: "倍率",
};

export function columnLabel(column: ExportColumn): string {
  return column.kind === "attribute" ? column.tag : FIXED_LABELS[column.kind];
}

/** まとめたときに、意味を持たない列(参照ごとに違う値) */
export function isPerInstanceColumn(column: ExportColumn): boolean {
  return column.kind === "no" || column.kind === "x" || column.kind === "y" || column.kind === "rotation";
}

/** 対象の参照を集める(図面の順)。onlyWithAttributes なら、属性のあるブロックの参照だけ */
export function exportTargets(entities: readonly CadEntity[], onlyWithAttributes: boolean): CadInsert[] {
  const inserts: CadInsert[] = [];
  for (const entity of entities) {
    if (entity.type !== "INSERT") continue;
    if (onlyWithAttributes && attributeDefinitionsOf(entity.block).length === 0) continue;
    inserts.push(entity);
  }
  return inserts;
}

/** 選べる列: 固定の列と、対象の参照のブロックにある属性のタグ(最初に出てきた順) */
export function availableColumns(inserts: readonly CadInsert[]): ExportColumn[] {
  const columns: ExportColumn[] = [{ kind: "no" }, { kind: "block" }, { kind: "layer" }, { kind: "x" }, { kind: "y" }, { kind: "rotation" }, { kind: "scale" }];
  const seen = new Set<string>();
  for (const insert of inserts) {
    for (const definition of attributeDefinitionsOf(insert.block)) {
      if (seen.has(definition.tag)) continue;
      seen.add(definition.tag);
      columns.push({ kind: "attribute", tag: definition.tag });
    }
  }
  return columns;
}

/** 数値の表示(小数3桁まで。末尾の0は付けない。-0 は 0) */
function number(value: number): string {
  const rounded = Number(value.toFixed(3));
  return String(rounded === 0 ? 0 : rounded);
}

function cellOf(insert: CadInsert, column: ExportColumn): string {
  switch (column.kind) {
    case "no":
      return "";
    case "block":
      return insert.block.name;
    case "layer":
      return insert.layer;
    case "x":
      return number(insert.position.x);
    case "y":
      return number(insert.position.y);
    case "rotation": {
      const degrees = (((insert.rotation * 180) / Math.PI) % 360 + 360) % 360;
      return number(degrees >= 359.9995 ? 0 : degrees);
    }
    case "scale":
      return number(insert.scale);
    case "attribute": {
      // そのブロックに無いタグは、空欄
      const definition = attributeDefinitionsOf(insert.block).find((item) => item.tag === column.tag);
      return definition === undefined ? "" : attributeValueOf(insert, definition);
    }
  }
}

export type AttributeTable = { header: string[]; rows: string[][] };

/**
 * 表を作る。grouped なら、参照ごとの列(No 以外)を除いた列の値で、同じ参照を1行にまとめ、最後に「数量」の列を足す(行は、最初に出てきた順)。
 * No の列は、行の番号(1から)
 */
export function buildAttributeTable(inserts: readonly CadInsert[], columns: readonly ExportColumn[], grouped: boolean): AttributeTable {
  if (!grouped) {
    return {
      header: columns.map(columnLabel),
      rows: inserts.map((insert, i) => columns.map((column) => (column.kind === "no" ? String(i + 1) : cellOf(insert, column)))),
    };
  }
  const kept = columns.filter((column) => column.kind === "no" || !isPerInstanceColumn(column));
  const groups = new Map<string, { cells: string[]; count: number }>();
  for (const insert of inserts) {
    const cells = kept.map((column) => cellOf(insert, column));
    const key = JSON.stringify(cells);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { cells, count: 1 });
    else group.count++;
  }
  const rows: string[][] = [];
  let n = 0;
  for (const group of groups.values()) {
    n++;
    rows.push([...kept.map((column, i) => (column.kind === "no" ? String(n) : group.cells[i])), String(group.count)]);
  }
  return { header: [...kept.map(columnLabel), "数量"], rows };
}

/** 表計算ソフトが式として読む先頭の文字(前の空白を読み飛ばすソフトがあるので、空白のあとも見る。数値として読める値は除く) */
const FORMULA_START = /^[ \u3000]*[=+\-@\t\r]/;

/** CSV の1つの欄。式として読まれないよう、= + - @ タブ CR で始まる(空白のあとを含む。数値でない)値の先頭に ' を付ける。, " 改行を含めば "" で囲む */
function csvCell(value: string): string {
  let text = value;
  if (FORMULA_START.test(text) && !(text.trim() !== "" && Number.isFinite(Number(text)))) text = `'${text}`;
  return /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV(Excel でそのまま開けるように、BOM 付きの UTF-8 の文字列・改行は CRLF) */
export function toCsv(table: AttributeTable): string {
  const lines = [table.header, ...table.rows].map((row) => row.map(csvCell).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}
