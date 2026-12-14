// 印刷スタイルの決まり(Phase 25): 色の扱い・分類・線の太さの優先順・名前
import { describe, expect, it } from "vitest";
import type { PrintStyle } from "../../types/cad";
import {
  BUILTIN_PRINT_STYLES,
  createPrintStyleResolver,
  findPrintStyle,
  nextPrintStyleName,
  normalizeLayerRules,
  printCategoryOf,
  printColor,
  printStyleOrDefault,
  printStyleProblem,
  validatePrintStyleName,
} from "./printStyle";

const base: PrintStyle = { name: "S", colorMode: "color", weights: { outline: 50, annotation: 18, center: 13 }, useObjectLineWeight: true, layers: [{ layer: "太", lineWeight: 100, plot: true }, { layer: "消", plot: false }] };

describe("printColor", () => {
  it("color keeps the color, near-white prints black, broken colors print black", () => {
    expect(printColor("color", "#FF8000")).toBe("#ff8000");
    expect(printColor("color", "#ffffff")).toBe("#000000");
    expect(printColor("color", "#e6e6e6")).toBe("#000000");
    expect(printColor("color", "#e5ffff")).toBe("#e5ffff");
    expect(printColor("color", "red")).toBe("#000000");
  });
  it("monochrome is always black; grayscale uses luminance (white → black)", () => {
    expect(printColor("monochrome", "#ff0000")).toBe("#000000");
    expect(printColor("grayscale", "#ff0000")).toBe("#4c4c4c");
    expect(printColor("grayscale", "#00ff00")).toBe("#969696");
    expect(printColor("grayscale", "#ffffff")).toBe("#000000");
  });
});

describe("categories and line weights", () => {
  it("dimensions and text are annotation, CENTER linetypes are center lines, the rest are outlines", () => {
    expect(printCategoryOf({ type: "DIMENSION" })).toBe("annotation");
    expect(printCategoryOf({ type: "TEXT" })).toBe("annotation");
    expect(printCategoryOf({ type: "LINE", lineDash: { name: "center2" } })).toBe("center");
    expect(printCategoryOf({ type: "ARC", lineDash: { name: "DASHED" } })).toBe("outline");
    expect(printCategoryOf({ type: "LINE" })).toBe("outline");
  });
  it("layer override → entity's thick weight (when used) → category", () => {
    const r = createPrintStyleResolver(base);
    expect(r.resolve({ type: "LINE", layer: "太", color: "#fff", lineWeight: 70 }).lineWeight).toBe(100);
    expect(r.resolve({ type: "LINE", layer: "0", color: "#fff", lineWeight: 70 }).lineWeight).toBe(70);
    // 細い線(0.27mm 以下)の指定は、太線ではないので分類の太さ(0.30mm からが太線)
    expect(r.resolve({ type: "LINE", layer: "0", color: "#fff", lineWeight: 25 }).lineWeight).toBe(50);
    expect(r.resolve({ type: "LINE", layer: "0", color: "#fff", lineWeight: 30 }).lineWeight).toBe(30);
    expect(r.resolve({ type: "LINE", layer: "0", color: "#fff" }).lineWeight).toBe(50);
    expect(r.resolve({ type: "TEXT", layer: "0", color: "#fff" }).lineWeight).toBe(18);
    expect(r.resolve({ type: "LINE", layer: "0", color: "#fff", lineDash: { name: "CENTER" } }).lineWeight).toBe(13);
    const ignoring = createPrintStyleResolver({ ...base, useObjectLineWeight: false });
    expect(ignoring.resolve({ type: "LINE", layer: "0", color: "#fff", lineWeight: 70 }).lineWeight).toBe(50);
    expect(r.plots("消")).toBe(false);
    expect(r.plots("太")).toBe(true);
    expect(r.plots("無い")).toBe(true);
  });
});

describe("names and lookup", () => {
  it("built-ins are found ignoring case; an unknown or missing name falls back to the default", () => {
    expect(findPrintStyle([base], "s")).toBe(base);
    expect(findPrintStyle([], "カラー")?.colorMode).toBe("color");
    expect(printStyleOrDefault([], "無い")).toBe(BUILTIN_PRINT_STYLES[0]);
    expect(printStyleOrDefault([], undefined).name).toBe("モノクロ標準");
  });
  it("validates names", () => {
    expect(validatePrintStyleName("  A  ", [])).toEqual({ ok: true, value: "A" });
    expect(validatePrintStyleName("", []).ok).toBe(false);
    expect(validatePrintStyleName("a\tb", []).ok).toBe(false);
    expect(validatePrintStyleName("x".repeat(65), []).ok).toBe(false);
    expect(validatePrintStyleName("モノクロ標準", []).ok).toBe(false);
    expect(validatePrintStyleName("s", [base]).ok).toBe(false);
    expect(validatePrintStyleName("s", [base], "S").ok).toBe(true);
    expect(nextPrintStyleName([], "カラー")).toBe("カラー (2)");
    expect(nextPrintStyleName([{ ...base, name: "カラー (2)" }], "カラー")).toBe("カラー (3)");
    expect(nextPrintStyleName([], "x".repeat(64)).length).toBeLessThanOrEqual(64);
  });
  it("finds problems and drops rules that change nothing", () => {
    expect(printStyleProblem(base)).toBeNull();
    expect(printStyleProblem({ ...base, colorMode: "sepia" as never })).toContain("色の扱い");
    expect(printStyleProblem({ ...base, layers: [{ layer: "a", plot: true }, { layer: "a", plot: false }] })).toContain("重なって");
    expect(normalizeLayerRules([{ layer: "a", plot: true }, { layer: "b", plot: false }, { layer: "c", plot: true, lineWeight: 50 }])).toEqual([{ layer: "b", plot: false }, { layer: "c", plot: true, lineWeight: 50 }]);
  });
});
