// 用紙の上の改訂表(Phase 32。要件 83)。行は、図面の改訂の表から、そのたびに作る(表そのものは保存しない)。
// 形: 幅 180mm(標準の表題欄と同じ)。見出しの行が下、その上に古い順(いちばん上が最新)。基準点は表の右下。
// 欄に収まらない文字は、欄の中で折り返し、その行を高くする(印刷した図面だけで、改訂の内容を全部読めるように。Codex の指摘)。
// 画面(cad-view)と PDF(io/pdf)は、どちらも、ここで作った線と文字を描く(app/document/renderModel の paperModelFor)。
import type { CadDocument } from "../model/document";
import { writeEntityBounds } from "../spatial/entityBounds";
import type { CadBounds, CadEntity, CadLayout, CadRevision, CadRevisionTable, CadText, Point2D } from "../../types/cad";
import { defaultTitleBlockPosition, titleBlockInsert } from "./paperContent";
import { paperDimensions } from "./layoutRules";

/** 改訂表の倍率の範囲(表題欄と同じ) */
export const MIN_REVISION_TABLE_SCALE = 0.1;
export const MAX_REVISION_TABLE_SCALE = 10;

const COLOR = "#ffffff";
const ROW = 7;
const TEXT_HEIGHT = 2.5;
const PADDING = 1.5;
/** 折り返した文字の行の間隔(mm) */
const LINE_PITCH = 4;
const OUTER_WEIGHT = 50;

/** 列(左から): 見出し・幅(mm)・改訂の項目・文字の揃え */
export const REVISION_TABLE_COLUMNS: ReadonlyArray<{ label: string; width: number; field: keyof CadRevision; align: "left" | "center" }> = [
  { label: "記号", width: 15, field: "number", align: "center" },
  { label: "日付", width: 25, field: "date", align: "center" },
  { label: "内容", width: 110, field: "description", align: "left" },
  { label: "設計者", width: 30, field: "designer", align: "center" },
];
export const REVISION_TABLE_WIDTH = REVISION_TABLE_COLUMNS.reduce((sum, column) => sum + column.width, 0);

const isWide = (ch: string): boolean => (ch.codePointAt(0) ?? 0) > 0xff;
const charWidth = (ch: string, height: number): number => (isWide(ch) ? height : height * 0.6);

/**
 * 文字を、幅 width(mm)の欄に収まる行に分ける(見積もり: 全角 = 文字の高さ、半角 = 高さの 0.6)。
 * 英数字の語の途中にあたるときだけ、その語の前の空白で分ける(語を途中で切らない)。日本語の文字は、どこでも分ける。
 * 1 語が欄より長ければ、文字の途中で分ける。空の文字は、行なし
 */
export function wrapText(text: string, width: number, height: number): string[] {
  if (text === "") return [];
  const lines: string[] = [];
  let line: string[] = [];
  let used = 0;
  let lastSpace = -1;
  for (const ch of text) {
    const w = charWidth(ch, height);
    if (used + w > width && line.length > 0) {
      // 英数字の語の途中(この文字も、空白の後ろの文字もすべて半角)なら、空白の位置で分ける
      const inWord = ch !== " " && !isWide(ch) && lastSpace > 0 && line.slice(lastSpace + 1).every((c) => c !== " " && !isWide(c));
      if (inWord) {
        // 空白の位置で分け、その後ろの部分を次の行へ送る
        lines.push(line.slice(0, lastSpace).join(""));
        line = line.slice(lastSpace + 1);
      } else {
        lines.push(line.join(""));
        line = [];
      }
      used = line.reduce((sum, c) => sum + charWidth(c, height), 0);
      lastSpace = -1;
      if (ch === " " && line.length === 0) continue;
    }
    if (ch === " ") lastSpace = line.length;
    line.push(ch);
    used += w;
  }
  if (line.length > 0) lines.push(line.join(""));
  return lines.map((item) => item.trimEnd()).filter((item) => item !== "");
}

/** 1 つの改訂の欄ごとの行(折り返したもの) */
function cellLines(revision: CadRevision): string[][] {
  return REVISION_TABLE_COLUMNS.map((column) => wrapText(revision[column.field], column.width - PADDING * 2, TEXT_HEIGHT));
}

/** 改訂の行の高さ(倍率 1。mm): 1 行なら 7mm。折り返すと、行の数に合わせて高くする */
function rowHeightOf(lines: readonly string[][]): number {
  const count = Math.max(1, ...lines.map((cell) => cell.length));
  return Math.max(ROW, (count - 1) * LINE_PITCH + ROW);
}

/** 改訂表の高さ(倍率 1。mm): 見出し + 改訂の行(折り返した行の分、高くなる) */
export function revisionTableHeight(revisions: readonly CadRevision[]): number {
  let height = ROW;
  for (const revision of revisions) height += rowHeightOf(cellLines(revision));
  return height;
}

/** 改訂表の範囲(用紙の mm) */
export function revisionTableBounds(table: CadRevisionTable, revisions: readonly CadRevision[]): CadBounds {
  return {
    min: { x: table.position.x - REVISION_TABLE_WIDTH * table.scale, y: table.position.y },
    max: { x: table.position.x, y: table.position.y + revisionTableHeight(revisions) * table.scale },
  };
}

/** 改訂表が用紙からはみ出すか */
export function revisionTableOverflows(layout: Pick<CadLayout, "paper" | "orientation">, table: CadRevisionTable, revisions: readonly CadRevision[]): boolean {
  const { width, height } = paperDimensions(layout.paper, layout.orientation);
  const bounds = revisionTableBounds(table, revisions);
  const eps = 1e-6;
  return bounds.min.x < -eps || bounds.min.y < -eps || bounds.max.x > width + eps || bounds.max.y > height + eps;
}

/** 改訂表を最初に置く位置: 表題欄があれば、その範囲の右上(表題欄の上に載せる)。無ければ、図枠の右下 */
export function defaultRevisionTablePosition(document: Pick<CadDocument, "projectInfo" | "blocks">, layout: CadLayout): Point2D {
  const insert = titleBlockInsert(document, layout);
  if (insert !== null) {
    const bounds = new Float64Array(4);
    writeEntityBounds(insert, bounds, 0);
    const [minX, minY, maxX, maxY] = bounds;
    if (Number.isFinite(minX) && Number.isFinite(minY) && Number.isFinite(maxX) && Number.isFinite(maxY) && maxX >= minX && maxY >= minY) return { x: maxX, y: maxY };
  }
  return defaultTitleBlockPosition(layout);
}

/** 用紙の上に描く改訂表の線と文字(用紙の mm)。改訂が無くても、見出しの行は描く。欄に収まらない文字は、折り返す */
export function revisionTableEntities(table: CadRevisionTable, revisions: readonly CadRevision[]): CadEntity[] {
  const { position, scale } = table;
  const entities: CadEntity[] = [];
  let id = 0;
  const at = (x: number, y: number): Point2D => ({ x: position.x + x * scale, y: position.y + y * scale });
  const line = (a: Point2D, b: Point2D, weight?: number) =>
    entities.push({ id: `revision-table-${++id}`, type: "LINE", layer: "0", color: COLOR, start: at(a.x, a.y), end: at(b.x, b.y), ...(weight === undefined ? {} : { lineWeight: weight }) });
  const text = (x: number, y: number, value: string, horizontalAlign: CadText["horizontalAlign"]) =>
    entities.push({ id: `revision-table-${++id}`, type: "TEXT", layer: "0", color: COLOR, position: at(x, y), text: value, height: TEXT_HEIGHT * scale, rotation: 0, horizontalAlign, verticalAlign: "middle" });
  const lines = revisions.map(cellLines);
  // 行の下端(見出しの上から、古い順に積む)
  const bottoms: number[] = [];
  let y = ROW;
  for (const cells of lines) {
    bottoms.push(y);
    y += rowHeightOf(cells);
  }
  const top = y;
  const left = -REVISION_TABLE_WIDTH;
  // 外形(太線)
  line({ x: left, y: 0 }, { x: 0, y: 0 }, OUTER_WEIGHT);
  line({ x: 0, y: 0 }, { x: 0, y: top }, OUTER_WEIGHT);
  line({ x: 0, y: top }, { x: left, y: top }, OUTER_WEIGHT);
  line({ x: left, y: top }, { x: left, y: 0 }, OUTER_WEIGHT);
  // 行の区切り(見出しの上は太線)
  bottoms.forEach((bottom, row) => line({ x: left, y: bottom }, { x: 0, y: bottom }, row === 0 ? OUTER_WEIGHT : undefined));
  // 列の区切りと、文字
  let x = left;
  REVISION_TABLE_COLUMNS.forEach((column, index) => {
    if (index > 0) line({ x, y: 0 }, { x, y: top });
    const center = x + column.width / 2;
    text(center, ROW / 2, column.label, "center");
    lines.forEach((cells, i) => {
      const cell = cells[index];
      const rowHeight = rowHeightOf(cells);
      // 欄の行を、行の中で上下の真ん中にそろえる(上から下へ)
      const first = bottoms[i] + rowHeight / 2 + ((cell.length - 1) * LINE_PITCH) / 2;
      cell.forEach((value, k) => text(column.align === "center" ? center : x + PADDING, first - k * LINE_PITCH, value, column.align));
    });
    x += column.width;
  });
  return entities;
}

/** 改訂表の設定の確かめ(位置・倍率)。問題が無ければ null */
export function revisionTableProblem(table: CadLayout["revisionTable"], maxCoordinate: number): string | null {
  if (table === undefined) return null;
  if (typeof table !== "object" || table === null) return "改訂表の設定が正しくありません";
  if (typeof table.position !== "object" || table.position === null) return "改訂表の位置が正しくありません";
  const { x, y } = table.position;
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > maxCoordinate || Math.abs(y) > maxCoordinate) return "改訂表の位置が正しくありません";
  if (!(table.scale >= MIN_REVISION_TABLE_SCALE && table.scale <= MAX_REVISION_TABLE_SCALE)) return `改訂表の倍率は ${MIN_REVISION_TABLE_SCALE}〜${MAX_REVISION_TABLE_SCALE} にしてください`;
  return null;
}
