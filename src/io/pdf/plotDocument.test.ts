// PDF の書き出し(Phase 25)のテスト。作った PDF の構造(相互参照表・ページ・フォント)と、描く命令(mm の正確さ・色・太さ・破線)を確かめる。
// 環境変数 PDF_DUMP_DIR があれば、作った PDF をそこへ書き出す(目で見て確かめるため)。
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { unzlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import { createStandardTitleBlock, titleBlockInsert } from "../../core/layout/paperContent";
import { createDocument } from "../../core/model";
import { BUILTIN_PRINT_STYLES } from "../../core/print/printStyle";
import { computeAllEntityBounds, unionOfEntityBounds } from "../../core/spatial/entityBounds";
import type { CadEntity, CadLayer, CadLayout, PrintStyle } from "../../types/cad";
import { layoutSheet, modelSheet, plotPdf } from "./plotDocument";
import { PdfFontUsage, pdfNumber, pdfTextString } from "./pdfWriter";
import type { PlotModel } from "./plotSheet";
import { parseTrueType, subsetTrueType } from "./trueType";

const fontBytes = new Uint8Array(readFileSync(join(process.cwd(), "public/fonts/BIZUDGothic-Regular.ttf")));
const latin1 = new TextDecoder("latin1");
const fixedDate = new Date(Date.UTC(2026, 11, 14, 0, 0, 0));

const layer = (name: string, color = "#ffffff", visible = true): CadLayer => ({ name, color, visible }) as CadLayer;

function modelOf(entities: CadEntity[], layers: CadLayer[] = [layer("0")]): PlotModel {
  return { entities, entityBounds: computeAllEntityBounds(entities), layers };
}

const line = (id: string, x1: number, y1: number, x2: number, y2: number, extra: Partial<CadEntity> = {}): CadEntity =>
  ({ id, type: "LINE", layer: "0", color: "#ffffff", start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, ...extra }) as CadEntity;

const text = (id: string, value: string, x: number, y: number, height: number, extra: Partial<CadEntity> = {}): CadEntity =>
  ({ id, type: "TEXT", layer: "0", color: "#ffffff", position: { x, y }, text: value, height, rotation: 0, horizontalAlign: "left", verticalAlign: "baseline", ...extra }) as CadEntity;

/** PDF の中のオブジェクトの本体を、番号で引く(相互参照表の位置が正しいことも確かめる) */
function readObjects(bytes: Uint8Array): { objects: Map<number, Uint8Array>; trailer: string } {
  const text = latin1.decode(bytes);
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1]);
  expect(text.slice(start, start + 4)).toBe("xref");
  const xref = /xref\n0 (\d+)\n/.exec(text.slice(start)) as RegExpExecArray;
  const size = Number(xref[1]);
  const objects = new Map<number, Uint8Array>();
  let at = start + xref[0].length + 20;
  for (let id = 1; id < size; id++) {
    const offset = Number(text.slice(at, at + 10));
    at += 20;
    const head = `${id} 0 obj\n`;
    expect(text.slice(offset, offset + head.length)).toBe(head);
    const end = text.indexOf("\nendobj\n", offset);
    objects.set(id, bytes.subarray(offset + head.length, end));
  }
  return { objects, trailer: text.slice(text.indexOf("trailer", start)) };
}

/** ストリームのオブジェクトの中身(Flate を戻したもの) */
function streamData(body: Uint8Array): { dict: string; data: Uint8Array } {
  const text = latin1.decode(body);
  const at = text.indexOf("stream\n");
  const dict = text.slice(0, at);
  const length = Number(/\/Length (\d+)/.exec(dict)?.[1]);
  const raw = body.subarray(at + 7, at + 7 + length);
  return { dict, data: dict.includes("/FlateDecode") ? unzlibSync(raw) : raw };
}

/** ページの中身(描く命令)を、ページの順に */
function pageContents(bytes: Uint8Array): string[] {
  const { objects } = readObjects(bytes);
  const contents: string[] = [];
  for (const body of objects.values()) {
    const dict = latin1.decode(body.subarray(0, 300));
    if (!dict.startsWith("<< /Type /Page ")) continue;
    const contentId = Number(/\/Contents (\d+) 0 R/.exec(dict)?.[1]);
    contents.push(new TextDecoder().decode(streamData(objects.get(contentId) as Uint8Array).data));
  }
  return contents;
}

const dump = (name: string, bytes: Uint8Array) => {
  const dir = process.env.PDF_DUMP_DIR;
  if (dir !== undefined && dir !== "") writeFileSync(join(dir, name), bytes);
};

const a4Layout = (viewports: CadLayout["viewports"], printStyle?: string): CadLayout => ({ name: "配置1", paper: "A4", orientation: "landscape", viewports, ...(printStyle === undefined ? {} : { printStyle }) });

const viewport = (scale: number, extra: Partial<CadLayout["viewports"][number]> = {}): CadLayout["viewports"][number] => ({
  id: "1",
  center: { x: 148.5, y: 105 },
  width: 200,
  height: 150,
  viewCenter: { x: 0, y: 0 },
  scale,
  locked: false,
  hiddenLayers: [],
  ...extra,
});

describe("pdfNumber / pdfTextString", () => {
  it("小数 4 桁までで、指数の形にしない", () => {
    expect(pdfNumber(1)).toBe("1");
    expect(pdfNumber(0.5)).toBe("0.5");
    expect(pdfNumber(-0.00001)).toBe("0");
    expect(pdfNumber(1e-7)).toBe("0");
    expect(pdfNumber(123456789.123456)).toBe("123456789.1235");
    expect(pdfNumber(Number.NaN)).toBe("0");
  });
  it("ASCII は括弧を逃がし、日本語は UTF-16BE の 16 進", () => {
    expect(pdfTextString("a(b)\\")).toBe("(a\\(b\\)\\\\)");
    expect(pdfTextString("図")).toBe("<FEFF56F3>");
  });
});

describe("TrueType の部分フォント", () => {
  const font = parseTrueType(fontBytes);
  it("フォントの基本の値を読む", () => {
    expect(font.unitsPerEm).toBe(2048);
    expect(font.numGlyphs).toBe(13932);
    expect(font.glyphOf(0x41)).toBeGreaterThan(0);
    expect(font.glyphOf(0x56f3)).toBeGreaterThan(0); // 図
    expect(font.glyphOf(0x1f600)).toBe(0); // 絵文字は無い
    expect(font.advanceOf(font.glyphOf(0x56f3))).toBe(2048);
  });
  it("部分フォントは小さく、使うグリフの形とグリフの番号を保ち、読み直せる", () => {
    const glyphs = new Set([font.glyphOf(0x56f3), font.glyphOf(0x41)]);
    const subset = subsetTrueType(font, glyphs);
    expect(subset.length).toBeLessThan(fontBytes.length / 4);
    const view = new DataView(subset.buffer);
    const tags: string[] = [];
    for (let i = 0; i < view.getUint16(4); i++) tags.push(String.fromCharCode(...subset.subarray(12 + i * 16, 16 + i * 16)));
    expect(tags).toEqual(["cvt ", "fpgm", "glyf", "head", "hhea", "hmtx", "loca", "maxp", "prep"]);
    // 全体のチェックサムが 0xB1B0AFBA になる
    let sum = 0;
    for (let i = 0; i < subset.length; i += 4) sum = (sum + (((subset[i] << 24) | (subset[i + 1] << 16) | (subset[i + 2] << 8) | subset[i + 3]) >>> 0)) >>> 0;
    expect(sum).toBe(0xb1b0afba);
  });
  it("⌀(直径)はフォントに無いので、Ø のグリフで描く", () => {
    const usage = new PdfFontUsage(font);
    expect(font.glyphOf(0x2300)).toBe(0);
    expect(usage.glyphFor("⌀")).toBe(font.glyphOf(0xd8));
    // 文字ごとに CID を振る(⌀ と Ø は同じグリフでも、別の CID。コピー・検索で、それぞれの文字になる)
    expect(usage.encode("⌀50Ø").hex).toBe("0001000200030004");
    expect(usage.cidToGlyph[1]).toBe(font.glyphOf(0xd8));
    expect(usage.cidToGlyph[4]).toBe(font.glyphOf(0xd8));
    expect(usage.encode("😀").hex).toBe("0000");
    expect(usage.glyphCount).toBe(4);
  });
  it("⌀ と Ø が同じ PDF にあっても、ToUnicode はそれぞれの文字。CIDToGIDMap はストリーム", () => {
    const result = plotPdf({ title: "d", model: modelOf([text("1", "⌀10 Ø20", 0, 0, 5)]), sheets: [layoutSheet(a4Layout([viewport(1)]), [], false)], fontBytes, date: fixedDate });
    const all = latin1.decode(result.bytes);
    expect(all).toMatch(/\/CIDToGIDMap \d+ 0 R/);
    const { objects } = readObjects(result.bytes);
    const toUnicode = [...objects.values()]
      .filter((body) => latin1.decode(body.subarray(0, 200)).includes("stream\n"))
      .map((body) => new TextDecoder().decode(streamData(body).data))
      .find((data) => data.includes("beginbfchar"));
    expect(toUnicode).toContain("<0001> <2300>");
    expect(toUnicode).toContain("<00d8>");
  });
  it("TrueType でないデータは、理由の付いたエラー", () => {
    expect(() => parseTrueType(new Uint8Array(20))).toThrow("TrueType");
    expect(() => parseTrueType(fontBytes.subarray(0, 100))).toThrow();
  });
});

describe("plotPdf", () => {
  it("相互参照表・ページの大きさ・mm の換算が正しい(A4 横 = 841.89 × 595.28 pt)", () => {
    const model = modelOf([line("1", -50, 0, 50, 0)]);
    const result = plotPdf({ title: "テスト", model, sheets: [layoutSheet(a4Layout([viewport(1)]), [], false)], fontBytes, date: fixedDate });
    dump("basic.pdf", result.bytes);
    const head = latin1.decode(result.bytes.subarray(0, 9));
    expect(head).toBe("%PDF-1.7\n");
    const { objects, trailer } = readObjects(result.bytes);
    expect(trailer).toMatch(/\/Root 1 0 R/);
    const pageDict = [...objects.values()].map((body) => latin1.decode(body.subarray(0, 300))).find((dict) => dict.startsWith("<< /Type /Page "));
    expect(pageDict).toContain("/MediaBox [0 0 841.8898 595.2756]");
    const [content] = pageContents(result.bytes);
    // 用紙の mm で書く: 1:1 で、モデルの (-50,0)–(50,0) は 用紙の (98.5,105)–(198.5,105)
    expect(content).toContain("2.8346 0 0 2.8346 0 0 cm");
    expect(content).toContain("98.5 105 m 198.5 105 l");
    // ビューポートの枠で切り抜く
    expect(content).toContain("48.5 30 200 150 re W n");
    // 文字が無ければ、フォントを埋め込まない
    expect(result.embeddedGlyphs).toBe(0);
    expect(latin1.decode(result.bytes)).not.toContain("/FontFile2");
  });

  it("塗りつぶしは図形ごとに塗る(重なりが抜けない)。中心が枠の外の点も、記号が枠に入るなら描く", () => {
    const point = (id: string, x: number): CadEntity => ({ id, type: "POINT", layer: "0", color: "#ffffff", position: { x, y: 0 } }) as CadEntity;
    const dots = plotPdf({ title: "p", model: modelOf([point("1", 0), point("2", 0.1)]), sheets: [layoutSheet(a4Layout([viewport(1)]), [], false)], fontBytes: null });
    const [content] = pageContents(dots.bytes);
    expect(content.match(/ re\s+f(?=\s|$)/g)?.length).toBe(2);
    // 枠は x = -100〜100。大きさ 20(用紙で半径 10mm)の点を、枠の 3mm 外に置く
    const outside = { ...modelOf([point("1", 103)]), pointStyle: { mode: 3, size: 20 } };
    expect(plotPdf({ title: "p", model: outside, sheets: [layoutSheet(a4Layout([viewport(1)]), [], false)], fontBytes: null }).counts.entities).toBe(1);
    const far = { ...modelOf([point("1", 140)]), pointStyle: { mode: 3, size: 20 } };
    expect(plotPdf({ title: "p", model: far, sheets: [layoutSheet(a4Layout([viewport(1)]), [], false)], fontBytes: null }).counts.entities).toBe(0);
  });

  it("尺度 1:50 では、モデルの 5000mm が用紙の 100mm", () => {
    const model = modelOf([line("1", 0, 0, 5000, 0)]);
    const [content] = pageContents(plotPdf({ title: "t", model, sheets: [layoutSheet(a4Layout([viewport(50)]), [], false)], fontBytes: null }).bytes);
    expect(content).toContain("148.5 105 m 248.5 105 l");
  });

  it("モノクロ標準: 色は黒、外形線 0.35mm、寸法・文字 0.18mm、中心線 0.18mm、太線の指定はそのまま", () => {
    const model = modelOf([
      line("1", 0, 0, 10, 0, { color: "#ff0000" }),
      line("2", 0, 1, 10, 1, { color: "#00ff00", lineDash: { key: "CENTER", name: "CENTER", pattern: [31.75, 6.35, 6.35, 6.35] } }),
      line("3", 0, 2, 10, 2, { lineWeight: 70 }),
    ]);
    const [content] = pageContents(plotPdf({ title: "t", model, sheets: [layoutSheet(a4Layout([viewport(1)]), [], false)], fontBytes: null }).bytes);
    expect(content).toContain("0 0 0 RG");
    expect(content).not.toContain("1 0 0 RG");
    expect(content).toMatch(/0\.35 w[\s\S]*0\.18 w[\s\S]*0\.7 w/);
    expect(content).toContain("[31.75 6.35 6.35 6.35] 0 d");
  });

  it("カラー: 色はそのまま、白は黒。グレー: 明るさの灰色", () => {
    const entities = [line("1", 0, 0, 10, 0, { color: "#ff0000" }), line("2", 0, 1, 10, 1, { color: "#ffffff" })];
    const color = pageContents(plotPdf({ title: "t", model: modelOf(entities), sheets: [layoutSheet(a4Layout([viewport(1)], "カラー"), [], false)], fontBytes: null }).bytes)[0];
    expect(color).toContain("1 0 0 RG");
    expect(color).toContain("0 0 0 RG");
    const grayStyle: PrintStyle = { ...BUILTIN_PRINT_STYLES[0], name: "灰", colorMode: "grayscale" };
    const gray = pageContents(plotPdf({ title: "t", model: modelOf(entities), sheets: [layoutSheet(a4Layout([viewport(1)], "灰"), [grayStyle], false)], fontBytes: null }).bytes)[0];
    expect(gray).toContain("0.298 0.298 0.298 RG");
  });

  it("レイヤーの上書き: 印刷しないレイヤーは描かず、太さを上書きできる。モデルで隠したレイヤー・ビューポートで隠したレイヤーも描かない", () => {
    const layers = [layer("0"), layer("寸法"), layer("下書き"), layer("隠す", "#ffffff", false), layer("VP")];
    const entities = [
      line("1", 0, 0, 10, 0),
      line("2", 0, 1, 11, 1, { layer: "寸法" }),
      line("3", 0, 2, 12, 2, { layer: "下書き" }),
      line("4", 0, 3, 13, 3, { layer: "隠す" }),
      line("5", 0, 4, 14, 4, { layer: "VP" }),
    ];
    const style: PrintStyle = { ...BUILTIN_PRINT_STYLES[0], name: "S", layers: [{ layer: "寸法", lineWeight: 100, plot: true }, { layer: "下書き", plot: false }] };
    const result = plotPdf({ title: "t", model: modelOf(entities, layers), sheets: [layoutSheet(a4Layout([viewport(1, { hiddenLayers: ["VP"] })], "S"), [style], false)], fontBytes: null });
    const [content] = pageContents(result.bytes);
    expect(content).toContain("1 w\n148.5 106 m 159.5 106 l");
    expect(content).not.toContain("160.5 107 l");
    expect(content).not.toContain("161.5 108 l");
    expect(content).not.toContain("162.5 109 l");
    expect(result.counts.entities).toBe(2);
  });

  it("映す範囲の外の図形は描かない", () => {
    const model = modelOf([line("1", 0, 0, 10, 0), line("2", 10000, 0, 10010, 0)]);
    const result = plotPdf({ title: "t", model, sheets: [layoutSheet(a4Layout([viewport(1)]), [], false)], fontBytes: null });
    expect(result.counts.entities).toBe(1);
  });

  it("円と円弧はベジェ曲線、破線は尺度で縮め、細かすぎる破線は実線", () => {
    const dashed = { key: "DASHED", name: "DASHED", pattern: [12.7, 6.35] };
    const model = modelOf([
      { id: "1", type: "CIRCLE", layer: "0", color: "#ffffff", center: { x: 0, y: 0 }, radius: 50, lineDash: dashed } as CadEntity,
      { id: "2", type: "ARC", layer: "0", color: "#ffffff", center: { x: 0, y: 0 }, radius: 20, startAngle: 0, endAngle: Math.PI / 2 } as CadEntity,
    ]);
    const [content] = pageContents(plotPdf({ title: "t", model, sheets: [layoutSheet(a4Layout([viewport(1)]), [], false)], fontBytes: null }).bytes);
    expect((content.match(/ c(?=\s|$)/g) ?? []).length).toBe(5);
    expect(content).toContain("[12.7 6.35] 0 d");
    expect(content).toContain("168.5 105 m 168.5 116.0457 159.5457 125 148.5 125 c");
    const small = pageContents(plotPdf({ title: "t", model, sheets: [layoutSheet(a4Layout([viewport(100)]), [], false)], fontBytes: null }).bytes)[0];
    expect(small).not.toMatch(/\] 0 d/);
  });

  it("日本語の文字を、部分フォントで埋め込む(ToUnicode 付き)。フォントに無い文字を数える", () => {
    const model = modelOf([text("1", "図面 ABC", 0, 0, 5), text("2", "2行目\n二行目", 0, -20, 3.5, { horizontalAlign: "center", verticalAlign: "top" }), text("3", "😀", 0, -40, 5)]);
    const result = plotPdf({ title: "日本語", model, sheets: [layoutSheet(a4Layout([viewport(1)]), [], false)], fontBytes, date: fixedDate });
    dump("text.pdf", result.bytes);
    expect(result.counts.textLines).toBe(4);
    expect(result.counts.missingGlyphs).toBe(1);
    expect(result.bytes.length).toBeLessThan(200_000);
    const all = latin1.decode(result.bytes);
    expect(all).toContain("/Subtype /Type0");
    expect(all).toContain("/Encoding /Identity-H");
    expect(all).toMatch(/\/CIDToGIDMap \d+ 0 R/);
    expect(all).toMatch(/\/BaseFont \/[A-Z]{6}\+BIZUDGothic-Regular/);
    const [content] = pageContents(result.bytes);
    expect(content).toContain("BT /F1 5 Tf 1 0 0 1 148.5 105 Tm <");
    // ToUnicode に「図」(56F3)がある
    const { objects } = readObjects(result.bytes);
    const toUnicode = [...objects.values()]
      .filter((body) => latin1.decode(body.subarray(0, 200)).includes("stream\n"))
      .map((body) => new TextDecoder().decode(streamData(body).data.subarray(0, 100_000)))
      .find((data) => data.includes("beginbfchar"));
    expect(toUnicode).toContain("<56f3>");
  });

  it("複数の用紙は、複数のページ。モデルの印刷は、用紙に合わせた尺度", () => {
    const entities = [line("1", 0, 0, 1000, 500)];
    const model = modelOf(entities);
    const bounds = unionOfEntityBounds(model.entityBounds);
    const sheet = modelSheet(bounds, { paper: "A3", orientation: "landscape", scale: "fit", style: "カラー" }, []);
    expect(sheet.viewports[0].scale).toBeCloseTo(1000 / 400);
    expect(sheet.style.name).toBe("カラー");
    const result = plotPdf({ title: "t", model, sheets: [sheet, layoutSheet(a4Layout([viewport(10)]), [], true)], fontBytes: null });
    expect(result.pages).toBe(2);
    const contents = pageContents(result.bytes);
    expect(contents).toHaveLength(2);
    // 2 ページ目は、ビューポートの枠を描く
    expect(contents[1]).toMatch(/48\.5 30 200 150 re\nS/);
    expect(() => plotPdf({ title: "t", model, sheets: [], fontBytes: null })).toThrow("用紙");
  });

  it("ブロックの中身を描く。参照のレイヤーを印刷しなければ、中身ごと描かない", () => {
    const block = { name: "B", basePoint: { x: 0, y: 0 }, entities: [line("b1", 0, 0, 10, 0), line("b2", 0, 5, 10, 5, { layer: "下書き" })] };
    const insert = { id: "i", type: "INSERT", layer: "0", color: "#ffffff", block, position: { x: 20, y: 0 }, scale: 2, rotation: 0 } as unknown as CadEntity;
    const layers = [layer("0"), layer("下書き"), layer("部品")];
    const style: PrintStyle = { ...BUILTIN_PRINT_STYLES[0], name: "S", layers: [{ layer: "下書き", plot: false }] };
    const result = plotPdf({ title: "t", model: modelOf([insert], layers), sheets: [layoutSheet(a4Layout([viewport(1)], "S"), [style], false)], fontBytes: null });
    expect(result.counts.entities).toBe(1);
    expect(pageContents(result.bytes)[0]).toContain("168.5 105 m 188.5 105 l");
    const off: PrintStyle = { ...style, layers: [{ layer: "0", plot: false }] };
    expect(plotPdf({ title: "t", model: modelOf([insert], layers), sheets: [layoutSheet(a4Layout([viewport(1)], "S"), [off], false)], fontBytes: null }).counts.entities).toBe(0);
  });
});

describe("図枠と表題欄(Phase 26)", () => {
  it("図枠は外形線の太さで描く(とじしろは左 20mm)。表題欄は用紙の mm で、案件情報の値を入れて描く(文字があるのでフォントを埋め込む)", () => {
    const block = createStandardTitleBlock();
    const layout: CadLayout = { ...a4Layout([viewport(1)]), frame: { binding: true }, titleBlock: { block: block.name, position: { x: 287, y: 10 }, scale: 1 } };
    const document = createDocument({ layers: [layer("0")], entities: [], blocks: [block], layouts: [layout], projectInfo: { customer: "", projectName: "", drawingName: "配置図", drawingNumber: "K-001", designer: "", date: "", revision: "", note: "", pdfNamePattern: "{図番}_{図面名}" } });
    const insert = titleBlockInsert(document, layout)!;
    const paperModel = { entities: [insert], entityBounds: computeAllEntityBounds([insert]), layers: [layer("0")] };
    const result = plotPdf({ title: "t", model: modelOf([]), sheets: [layoutSheet(layout, [], false, paperModel)], fontBytes, date: fixedDate });
    dump("title-block.pdf", result.bytes);
    const [content] = pageContents(result.bytes);
    // 図枠: (20,10)–(287,200)、外形線 0.35mm
    expect(content).toContain("0.35 w");
    expect(content).toContain("20 10 267 190 re");
    // 表題欄: 外枠は右下 (287,10) から 左へ 180mm・上へ 40mm(図形の太さ 0.5mm)
    expect(content).toContain("0.5 w");
    expect(content).toMatch(/107 10 m 287 10 l|287 10 m 107 10 l/);
    expect(result.embeddedGlyphs).toBeGreaterThan(0);
    expect(result.counts.textLines).toBeGreaterThan(5);
    // 図枠・表題欄が無ければ、描かない
    const plain = pageContents(plotPdf({ title: "t", model: modelOf([]), sheets: [layoutSheet(a4Layout([viewport(1)]), [], false)], fontBytes: null }).bytes)[0];
    expect(plain).not.toContain("20 10 267 190 re");
  });
});
