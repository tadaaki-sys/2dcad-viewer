// PDF の書き出し(Phase 25)の全体: 用紙(レイアウト、またはモデル)を並べて、1 つの PDF にする。ワーカーからも、テストからも使う。
import { MAX_VIEWPORT_SCALE, MIN_VIEWPORT_SCALE, PAPER_MARGIN, paperDimensions } from "../../core/layout/layoutRules";
import { frameRect } from "../../core/layout/paperContent";
import { printStyleOrDefault } from "../../core/print/printStyle";
import type { CadBounds, CadLayout, PaperOrientation, PaperSize, PrintStyle } from "../../types/cad";
import { buildPdf, PdfFontUsage } from "./pdfWriter";
import type { PdfPage } from "./pdfWriter";
import { plotSheet } from "./plotSheet";
import type { PlotCounts, PlotModel, PlotSheet } from "./plotSheet";
import { parseTrueType } from "./trueType";

/** モデルのタブを印刷するときの設定。scale = 尺度(用紙の 1mm に映るモデルの mm)、"fit" = 用紙に合わせる */
export type ModelPlotSettings = {
  paper: PaperSize;
  orientation: PaperOrientation;
  scale: number | "fit";
  style: string;
};

/**
 * レイアウトを、印刷する用紙にする(印刷スタイルは、名前で引く。無ければ既定)。
 * paperModel は、用紙の上に描くもの(表題欄。Phase 26)。図枠は、レイアウトに図枠があれば描く
 */
export function layoutSheet(layout: CadLayout, styles: readonly PrintStyle[], drawViewportFrames: boolean, paperModel: PlotModel | null = null): PlotSheet {
  return {
    name: layout.name,
    paper: layout.paper,
    orientation: layout.orientation,
    viewports: layout.viewports,
    style: printStyleOrDefault(styles, layout.printStyle),
    drawViewportFrames,
    frame: layout.frame === undefined ? null : frameRect(layout),
    paperModel,
  };
}

/**
 * モデルを、1 つのビューポートで用紙に置いた用紙にする。ビューポートは、用紙から余白(PAPER_MARGIN)を除いた範囲。
 * 図形の範囲(bounds)の中心を、用紙の中心に置く。"fit" なら、範囲がちょうど収まる尺度。
 */
export function modelSheet(bounds: CadBounds | null, settings: ModelPlotSettings, styles: readonly PrintStyle[]): PlotSheet {
  const { width, height } = paperDimensions(settings.paper, settings.orientation);
  const innerWidth = width - PAPER_MARGIN * 2;
  const innerHeight = height - PAPER_MARGIN * 2;
  const modelWidth = bounds === null ? 0 : bounds.max.x - bounds.min.x;
  const modelHeight = bounds === null ? 0 : bounds.max.y - bounds.min.y;
  let scale = settings.scale === "fit" ? Math.max(modelWidth / innerWidth, modelHeight / innerHeight) : settings.scale;
  if (!(scale > 0) || !Number.isFinite(scale)) scale = 1;
  scale = Math.min(MAX_VIEWPORT_SCALE, Math.max(MIN_VIEWPORT_SCALE, scale));
  return {
    name: "モデル",
    paper: settings.paper,
    orientation: settings.orientation,
    viewports: [
      {
        id: "1",
        center: { x: width / 2, y: height / 2 },
        width: innerWidth,
        height: innerHeight,
        viewCenter: bounds === null ? { x: 0, y: 0 } : { x: (bounds.min.x + bounds.max.x) / 2, y: (bounds.min.y + bounds.max.y) / 2 },
        scale,
        locked: false,
        hiddenLayers: [],
      },
    ],
    style: printStyleOrDefault(styles, settings.style),
    drawViewportFrames: false,
  };
}

export type PdfPlotResult = {
  bytes: Uint8Array;
  pages: number;
  counts: PlotCounts;
  /** 埋め込んだグリフの数(文字が無ければ 0) */
  embeddedGlyphs: number;
};

/**
 * 用紙を並べた PDF を作る。fontBytes は埋め込む TrueType フォント(文字を描くのに使う)。null なら文字は描かない。
 * 失敗(フォントが壊れているなど)は、例外(理由の付いた Error)
 */
export function plotPdf(input: { title: string; model: PlotModel; sheets: readonly PlotSheet[]; fontBytes: Uint8Array | null; date?: Date }): PdfPlotResult {
  if (input.sheets.length === 0) throw new Error("印刷する用紙がありません");
  const font = input.fontBytes === null ? null : new PdfFontUsage(parseTrueType(input.fontBytes));
  const pages: PdfPage[] = [];
  const counts: PlotCounts = { entities: 0, textLines: 0, missingGlyphs: 0 };
  for (const sheet of input.sheets) {
    const result = plotSheet(input.model, sheet, font);
    pages.push(result.page);
    counts.entities += result.counts.entities;
    counts.textLines += result.counts.textLines;
    counts.missingGlyphs += result.counts.missingGlyphs;
  }
  const bytes = buildPdf({ title: input.title, pages, font, ...(input.date === undefined ? {} : { date: input.date }) });
  return { bytes, pages: pages.length, counts, embeddedGlyphs: font === null || !font.used ? 0 : font.glyphCount };
}
