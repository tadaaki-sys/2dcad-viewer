// 用紙の上に描くもの(Phase 26。要件 57): 図枠と表題欄。
// 図枠は、用紙の大きさから決まる長方形(端から 10mm。とじしろは左を 20mm)。
// 表題欄は、ブロックの参照(用紙の mm で置く)。属性のうち、案件情報の項目と同じタグには案件情報が入る(core/project/projectInfo)。
// 画面(cad-view)と PDF(io/pdf)は、どちらもここで作った参照を描く。
import { attributeDefinitionsOf } from "../block/blockAttributes";
import type { CadDocument } from "../model/document";
import { getBlock } from "../model/document";
import { infoValueForTag, sheetValues } from "../project/projectInfo";
import type { CadBlock, CadBounds, CadEntity, CadInsert, CadLayout, CadText, Point2D } from "../../types/cad";
import { writeEntityBounds } from "../spatial/entityBounds";
import { formatScale, paperDimensions } from "./layoutRules";

/** 図枠の、用紙の端からの距離(mm) */
export const FRAME_MARGIN = 10;
/** とじしろ(左の余白。mm) */
export const BINDING_MARGIN = 20;
/** 内蔵の標準の表題欄のブロックの名前 */
export const STANDARD_TITLE_BLOCK_NAME = "表題欄_標準";
/** 表題欄の倍率の範囲 */
export const MIN_TITLE_BLOCK_SCALE = 0.1;
export const MAX_TITLE_BLOCK_SCALE = 10;

/** 図枠の長方形(用紙の mm。左下が原点) */
export function frameRect(layout: Pick<CadLayout, "paper" | "orientation" | "frame">): CadBounds {
  const { width, height } = paperDimensions(layout.paper, layout.orientation);
  const left = layout.frame?.binding === true ? BINDING_MARGIN : FRAME_MARGIN;
  return { min: { x: left, y: FRAME_MARGIN }, max: { x: width - FRAME_MARGIN, y: height - FRAME_MARGIN } };
}

/** 表題欄を最初に置く位置: 図枠(無ければ、図枠と同じ位置)の右下 */
export function defaultTitleBlockPosition(layout: Pick<CadLayout, "paper" | "orientation" | "frame">): Point2D {
  const rect = frameRect(layout);
  return { x: rect.max.x, y: rect.min.y };
}

/**
 * 表題欄のブロックの範囲の右下を、図枠の右下に合わせる位置(基準点の位置)。基準点が右下でない自社の表題欄も、図枠の中に収める。
 * 範囲が無いブロック(空)では、図枠の右下
 */
export function titleBlockCornerPosition(layout: Pick<CadLayout, "paper" | "orientation" | "frame">, block: CadBlock, scale: number): Point2D {
  const corner = defaultTitleBlockPosition(layout);
  const probe: CadInsert = { id: "probe", type: "INSERT", layer: "0", color: COLOR, block, position: { x: 0, y: 0 }, rotation: 0, scale };
  const bounds = new Float64Array(4);
  writeEntityBounds(probe, bounds, 0);
  const [minX, minY, maxX] = bounds;
  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || maxX < minX) return corner;
  return { x: corner.x - maxX, y: corner.y - minY };
}

// ---- 内蔵の標準の表題欄 ----

const WIDTH = 180;
const ROW = 8;
const LABEL_WIDTH = 16;
const LABEL_HEIGHT = 2.5;
const VALUE_HEIGHT = 3.5;
const TITLE_HEIGHT = 4.5;
const OUTER_WEIGHT = 50;
const COLOR = "#ffffff";

/** 行(下から)ごとの欄: 欄の左端(基準点 = 右下からの x)・見出し・タグ */
const ROWS: ReadonlyArray<ReadonlyArray<{ left: number; label: string; tag: string; height?: number }>> = [
  [
    { left: -180, label: "設計者", tag: "DESIGNER" },
    { left: -120, label: "日付", tag: "DATE" },
    { left: -60, label: "尺度", tag: "SCALE" },
  ],
  [
    { left: -180, label: "図番", tag: "DWGNO" },
    { left: -60, label: "改訂", tag: "REV" },
  ],
  [{ left: -180, label: "図面名", tag: "DWGNAME", height: TITLE_HEIGHT }],
  [
    { left: -180, label: "顧客", tag: "CUSTOMER" },
    { left: -90, label: "案件名", tag: "PROJECT" },
  ],
  [{ left: -180, label: "備考", tag: "NOTE" }],
];

/** 内蔵の標準の表題欄(幅 180mm・高さ 40mm。基準点は右下)。見出しは文字、値は属性 */
export function createStandardTitleBlock(): CadBlock {
  const entities: CadEntity[] = [];
  let id = 0;
  const line = (a: Point2D, b: Point2D, weight?: number) =>
    entities.push({ id: `tb${++id}`, type: "LINE", layer: "0", color: COLOR, start: a, end: b, ...(weight === undefined ? {} : { lineWeight: weight }) });
  const text = (x: number, y: number, value: string, height: number, horizontalAlign: CadText["horizontalAlign"], attribute?: CadText["attribute"]) =>
    entities.push({ id: `tb${++id}`, type: "TEXT", layer: "0", color: COLOR, position: { x, y }, text: value, height, rotation: 0, horizontalAlign, verticalAlign: "middle", ...(attribute === undefined ? {} : { attribute }) });
  const top = ROW * ROWS.length;
  // 外形(太線)
  line({ x: -WIDTH, y: 0 }, { x: 0, y: 0 }, OUTER_WEIGHT);
  line({ x: 0, y: 0 }, { x: 0, y: top }, OUTER_WEIGHT);
  line({ x: 0, y: top }, { x: -WIDTH, y: top }, OUTER_WEIGHT);
  line({ x: -WIDTH, y: top }, { x: -WIDTH, y: 0 }, OUTER_WEIGHT);
  ROWS.forEach((cells, row) => {
    const bottom = row * ROW;
    const middle = bottom + ROW / 2;
    if (row > 0) line({ x: -WIDTH, y: bottom }, { x: 0, y: bottom });
    cells.forEach((cell, index) => {
      if (index > 0) line({ x: cell.left, y: bottom }, { x: cell.left, y: bottom + ROW });
      line({ x: cell.left + LABEL_WIDTH, y: bottom }, { x: cell.left + LABEL_WIDTH, y: bottom + ROW });
      text(cell.left + LABEL_WIDTH / 2, middle, cell.label, LABEL_HEIGHT, "center");
      text(cell.left + LABEL_WIDTH + 2, middle, cell.tag, cell.height ?? VALUE_HEIGHT, "left", { prompt: cell.label, defaultValue: "" });
    });
  });
  return { name: STANDARD_TITLE_BLOCK_NAME, basePoint: { x: 0, y: 0 }, entities };
}

// ---- 表題欄の参照 ----

/** レイアウトのビューポートの尺度(違う尺度があれば「、」でつなぐ。無ければ空) */
export function layoutScaleText(layout: Pick<CadLayout, "viewports">): string {
  const scales: string[] = [];
  for (const viewport of layout.viewports) {
    const text = formatScale(viewport.scale);
    if (!scales.includes(text)) scales.push(text);
  }
  return scales.join("、");
}

/** 表題欄の属性の値: 案件情報・自動のタグ → レイアウトで入れた値 → 既定値 */
export function titleBlockValues(document: Pick<CadDocument, "projectInfo">, layout: CadLayout, block: CadBlock): Record<string, string> {
  const values = sheetValues(document.projectInfo, layout);
  const auto = { scale: layoutScaleText(layout), sheet: layout.name, paper: `${layout.paper} ${layout.orientation === "landscape" ? "横" : "縦"}` };
  const result: Record<string, string> = {};
  for (const definition of attributeDefinitionsOf(block)) {
    const linked = infoValueForTag(definition.tag, values, auto);
    const own = layout.titleBlock?.attributes;
    result[definition.tag] = linked ?? (own !== undefined && Object.prototype.hasOwnProperty.call(own, definition.tag) ? own[definition.tag] : definition.defaultValue);
  }
  return result;
}

/** 用紙の上に置く、表題欄の参照(属性の値は案件情報から)。表題欄が無い・ブロックが無ければ null */
export function titleBlockInsert(document: Pick<CadDocument, "projectInfo" | "blocks">, layout: CadLayout): CadInsert | null {
  const titleBlock = layout.titleBlock;
  if (titleBlock === undefined) return null;
  const block = getBlock(document as CadDocument, titleBlock.block);
  if (block === undefined) return null;
  const attributes = titleBlockValues(document, layout, block);
  return {
    id: "title-block",
    type: "INSERT",
    layer: "0",
    color: COLOR,
    block,
    position: titleBlock.position,
    rotation: 0,
    scale: titleBlock.scale,
    ...(Object.keys(attributes).length === 0 ? {} : { attributes }),
  };
}

/** 表題欄の中身の確かめ(位置・倍率・値)。問題が無ければ null。ブロックがあるかは見ない(呼ぶ側が見る) */
export function titleBlockProblem(titleBlock: CadLayout["titleBlock"], maxCoordinate: number): string | null {
  if (titleBlock === undefined) return null;
  if (typeof titleBlock !== "object" || titleBlock === null) return "表題欄の設定が正しくありません";
  if (typeof titleBlock.block !== "string" || titleBlock.block.trim() === "") return "表題欄のブロックの名前が正しくありません";
  if (typeof titleBlock.position !== "object" || titleBlock.position === null) return "表題欄の位置が正しくありません";
  const { x, y } = titleBlock.position;
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > maxCoordinate || Math.abs(y) > maxCoordinate) return "表題欄の位置が正しくありません";
  if (!(titleBlock.scale >= MIN_TITLE_BLOCK_SCALE && titleBlock.scale <= MAX_TITLE_BLOCK_SCALE)) return `表題欄の倍率は ${MIN_TITLE_BLOCK_SCALE}〜${MAX_TITLE_BLOCK_SCALE} にしてください`;
  return null;
}
