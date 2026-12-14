// 印刷スタイルの編集(Phase 25): 作る(複写)・名前変更・削除・設定・レイヤーの上書き・取り込み・レイアウトのスタイル。
// どれも Undo の 1 段階。名前変更・削除にレイアウトが、レイヤーの名前変更・削除にスタイルのレイヤーの上書きが、追従する
import { describe, expect, it } from "vitest";
import { createDocument } from "../../core/model";
import { MAX_PRINT_STYLES } from "../../core/print/printStyle";
import type { CadLayer, CadLayout, PrintStyle } from "../../types/cad";
import { DocumentSession } from "./documentSession";
import { deleteLayer, renameLayer } from "./layering";
import { createPrintStyle, deletePrintStyle, importPrintStyles, printStyleChangesForLayer, renamePrintStyle, setLayoutPrintStyle, setPrintStyleLayerRule, updatePrintStyle } from "./printStyles";

const LAYERS: CadLayer[] = [
  { name: "0", color: "#ffffff", visible: true },
  { name: "A", color: "#ff0000", visible: true },
  { name: "B", color: "#00ff00", visible: true },
];
const LAYOUTS: CadLayout[] = [
  { name: "L1", paper: "A3", orientation: "landscape", viewports: [] },
  { name: "L2", paper: "A4", orientation: "portrait", viewports: [] },
];

function setup(printStyles: PrintStyle[] = []) {
  return new DocumentSession(createDocument({ layers: LAYERS, entities: [], layouts: LAYOUTS, printStyles }));
}
const styleNames = (session: DocumentSession) => session.document.printStyles.map((style) => style.name);
const styleOf = (session: DocumentSession, name: string) => session.document.printStyles.find((style) => style.name === name)!;
const layoutStyle = (session: DocumentSession, name: string) => session.document.layouts.find((layout) => layout.name === name)!.printStyle;

describe("print styles", () => {
  it("creates a copy of a built-in style; one undo step removes it", () => {
    const session = setup();
    expect(createPrintStyle(session)).toMatchObject({ ok: true, name: "モノクロ標準 (2)" });
    expect(createPrintStyle(session, "カラー", " 社内 ")).toMatchObject({ ok: true, name: "社内" });
    expect(styleOf(session, "社内").colorMode).toBe("color");
    expect(session.nextUndoLabel).toBe("印刷スタイル「社内」を作成");
    session.undo();
    expect(styleNames(session)).toEqual(["モノクロ標準 (2)"]);
    expect(createPrintStyle(session, "なし").message).toContain("ありません");
    expect(createPrintStyle(session, "カラー", "カラー").message).toContain("内蔵");
    expect(createPrintStyle(session, "カラー", "モノクロ標準 (2)").message).toContain("すでにあります");
  });

  it("refuses more than the limit", () => {
    const many = Array.from({ length: MAX_PRINT_STYLES }, (_, i): PrintStyle => ({ name: `S${i}`, colorMode: "color", weights: { outline: 35, annotation: 18, center: 18 }, useObjectLineWeight: true, layers: [] }));
    expect(createPrintStyle(setup(many)).message).toContain(`${MAX_PRINT_STYLES} 個まで`);
  });

  it("built-in styles cannot be renamed, deleted or changed", () => {
    const session = setup();
    expect(renamePrintStyle(session, "モノクロ標準", "X").ok).toBe(false);
    expect(deletePrintStyle(session, "カラー").ok).toBe(false);
    expect(updatePrintStyle(session, "カラー", { colorMode: "grayscale" }).message).toContain("複写して");
  });

  it("rename and delete follow the layouts that use the style, in the same undo step", () => {
    const session = setup();
    createPrintStyle(session, "カラー", "社内");
    expect(setLayoutPrintStyle(session, "L1", "社内")).toMatchObject({ ok: true });
    expect(layoutStyle(session, "L1")).toBe("社内");
    expect(renamePrintStyle(session, "社内", "社内2").ok).toBe(true);
    expect(layoutStyle(session, "L1")).toBe("社内2");
    session.undo();
    expect(layoutStyle(session, "L1")).toBe("社内");
    expect(deletePrintStyle(session, "社内").message).toContain("レイアウト 1 個");
    expect(styleNames(session)).toEqual([]);
    expect(layoutStyle(session, "L1")).toBeUndefined();
    session.undo();
    expect(layoutStyle(session, "L1")).toBe("社内");
  });

  it("a layout uses a built-in style by name; the default style stores no name", () => {
    const session = setup();
    expect(setLayoutPrintStyle(session, "L2", "カラー").ok).toBe(true);
    expect(layoutStyle(session, "L2")).toBe("カラー");
    expect(setLayoutPrintStyle(session, "L2", "モノクロ標準").ok).toBe(true);
    expect("printStyle" in session.document.layouts[1]).toBe(false);
    expect(setLayoutPrintStyle(session, "L2", "モノクロ標準").message).toBe("変更はありません");
    expect(setLayoutPrintStyle(session, "L9", "カラー").ok).toBe(false);
    expect(setLayoutPrintStyle(session, "L2", "なし").ok).toBe(false);
  });

  it("changes settings; a non-standard weight is refused", () => {
    const session = setup();
    createPrintStyle(session, "モノクロ標準", "S");
    expect(updatePrintStyle(session, "S", { colorMode: "grayscale", weights: { outline: 50 }, useObjectLineWeight: false }).ok).toBe(true);
    expect(styleOf(session, "S")).toMatchObject({ colorMode: "grayscale", weights: { outline: 50, annotation: 18, center: 18 }, useObjectLineWeight: false });
    expect(updatePrintStyle(session, "S", { weights: { outline: 33 } }).message).toContain("標準の太さ");
    expect(updatePrintStyle(session, "S", { colorMode: "grayscale" }).message).toBe("変更はありません");
  });

  it("layer rules: set, clear (rules with nothing left are removed), and refuse a missing layer", () => {
    const session = setup();
    createPrintStyle(session, "モノクロ標準", "S");
    expect(setPrintStyleLayerRule(session, "S", "A", { plot: false }).ok).toBe(true);
    expect(setPrintStyleLayerRule(session, "S", "B", { lineWeight: 70 }).ok).toBe(true);
    expect(styleOf(session, "S").layers).toEqual([{ layer: "A", plot: false }, { layer: "B", plot: true, lineWeight: 70 }]);
    expect(setPrintStyleLayerRule(session, "S", "A", { plot: true }).ok).toBe(true);
    expect(setPrintStyleLayerRule(session, "S", "B", { lineWeight: null }).ok).toBe(true);
    expect(styleOf(session, "S").layers).toEqual([]);
    expect(setPrintStyleLayerRule(session, "S", "Z", { plot: false }).message).toContain("レイヤー「Z」");
  });

  it("renaming or deleting a layer follows the style's layer rules, in the same undo step", () => {
    const session = setup();
    createPrintStyle(session, "モノクロ標準", "S");
    setPrintStyleLayerRule(session, "S", "A", { plot: false });
    expect(renameLayer(session, "A", "A2").ok).toBe(true);
    expect(styleOf(session, "S").layers).toEqual([{ layer: "A2", plot: false }]);
    session.undo();
    expect(styleOf(session, "S").layers).toEqual([{ layer: "A", plot: false }]);
    expect(deleteLayer(session, "A", "0").ok).toBe(true);
    expect(styleOf(session, "S").layers).toEqual([]);
    expect(printStyleChangesForLayer(session.document, "B", null)).toEqual([]);
  });

  it("imports styles: adds new ones and replaces same-named ones in one undo step", () => {
    const session = setup();
    createPrintStyle(session, "モノクロ標準", "S");
    const incoming: PrintStyle[] = [
      { name: "s", colorMode: "color", weights: { outline: 50, annotation: 25, center: 18 }, useObjectLineWeight: true, layers: [] },
      { name: "新しい", colorMode: "grayscale", weights: { outline: 35, annotation: 18, center: 18 }, useObjectLineWeight: true, layers: [{ layer: "A", plot: false }] },
    ];
    const outcome = importPrintStyles(session, incoming, 2);
    expect(outcome.message).toBe("印刷スタイルを取り込みました(追加 1 個・置き換え 1 個。この図面に無いレイヤーの設定 2 個は除きました)");
    expect(styleNames(session)).toEqual(["S", "新しい"]);
    expect(styleOf(session, "S").colorMode).toBe("color");
    session.undo();
    expect(styleNames(session)).toEqual(["S"]);
    expect(styleOf(session, "S").colorMode).toBe("monochrome");
    expect(importPrintStyles(session, []).ok).toBe(false);
  });
});
