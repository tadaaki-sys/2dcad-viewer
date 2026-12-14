// レイアウトの決まり(Phase 24): 用紙・尺度の読み書き・合う尺度・用紙とモデルの換算・名前・既定のビューポート
import { describe, expect, it } from "vitest";
import type { CadLayout, CadViewport } from "../../types/cad";
import {
  createDefaultLayout,
  fitScale,
  fitViewport,
  formatScale,
  isPaperOrientation,
  isPaperSize,
  modelToPaper,
  nextLayoutName,
  nextViewportId,
  panViewport,
  paperDimensions,
  paperToModel,
  parseScale,
  validateLayoutName,
  viewportAt,
  viewportFromCorners,
  viewportProblem,
  MAX_LAYOUT_NAME_LENGTH,
  viewportModelBounds,
  zoomViewportAt,
} from "./layoutRules";

const vp = (extra: Partial<CadViewport> = {}): CadViewport => ({
  id: "1",
  center: { x: 100, y: 100 },
  width: 200,
  height: 100,
  viewCenter: { x: 5000, y: 2000 },
  scale: 50,
  locked: false,
  hiddenLayers: [],
  ...extra,
});

describe("paper", () => {
  it("A4 to A1 in both orientations (JIS A series, mm)", () => {
    expect(paperDimensions("A4", "landscape")).toEqual({ width: 297, height: 210 });
    expect(paperDimensions("A4", "portrait")).toEqual({ width: 210, height: 297 });
    expect(paperDimensions("A3", "landscape")).toEqual({ width: 420, height: 297 });
    expect(paperDimensions("A2", "portrait")).toEqual({ width: 420, height: 594 });
    expect(paperDimensions("A1", "landscape")).toEqual({ width: 841, height: 594 });
    expect(isPaperSize("A3")).toBe(true);
    expect(isPaperSize("A0")).toBe(false);
    expect(isPaperSize("a3")).toBe(false);
    expect(isPaperOrientation("portrait")).toBe(true);
    expect(isPaperOrientation("tall")).toBe(false);
  });
});

describe("scale", () => {
  it("formats reductions as 1:n and enlargements as n:1", () => {
    expect(formatScale(50)).toBe("1:50");
    expect(formatScale(1)).toBe("1:1");
    expect(formatScale(0.5)).toBe("2:1");
    expect(formatScale(0.1)).toBe("10:1");
    expect(formatScale(12.752563)).toBe("1:12.75");
  });

  it("reads 1:50, 1/50, 2:1, a plain number, full-width marks and spaces", () => {
    expect(parseScale("1:50")).toEqual({ ok: true, value: 50 });
    expect(parseScale(" 1 / 100 ")).toEqual({ ok: true, value: 100 });
    expect(parseScale("2:1")).toEqual({ ok: true, value: 0.5 });
    expect(parseScale("50")).toEqual({ ok: true, value: 50 });
    expect(parseScale("1：200")).toEqual({ ok: true, value: 200 });
    expect(parseScale("1:2.5")).toEqual({ ok: true, value: 2.5 });
  });

  it("refuses empty, zero, negative, junk and out-of-range scales", () => {
    expect(parseScale("")).toMatchObject({ ok: false, error: expect.stringContaining("入力してください") });
    for (const text of ["0:1", "1:0", "-1:50", "abc", "1:50:2", "1e3"]) expect(parseScale(text).ok).toBe(false);
    expect(parseScale("1:10000000")).toMatchObject({ ok: false, error: expect.stringContaining("範囲") });
    expect(parseScale("10000:1")).toMatchObject({ ok: false, error: expect.stringContaining("範囲") });
  });

  it("fits the model with the largest standard scale (95% of the window)", () => {
    expect(fitScale(5000, 3000, 400, 277)).toBe(20);
    expect(fitScale(1000, 1000, 400, 277)).toBe(5);
    // 小さなモデルは、拡大の尺度
    expect(fitScale(10, 5, 400, 277)).toBe(0.1);
    expect(fitScale(100, 50, 400, 277)).toBe(0.5);
    // 一覧に収まらない大きなモデルは、1・2・5 × 10^n
    expect(fitScale(2_000_000, 100, 400, 277)).toBe(10_000);
    expect(fitScale(1e12, 1e12, 400, 277)).toBe(1e6);
  });
});

describe("paper ↔ model", () => {
  it("converts both ways through the viewport (scale = model mm per paper mm)", () => {
    const viewport = vp();
    expect(paperToModel(viewport, { x: 100, y: 100 })).toEqual({ x: 5000, y: 2000 });
    expect(paperToModel(viewport, { x: 110, y: 90 })).toEqual({ x: 5500, y: 1500 });
    expect(modelToPaper(viewport, { x: 5500, y: 1500 })).toEqual({ x: 110, y: 90 });
    expect(viewportModelBounds(viewport)).toEqual({ min: { x: 0, y: -500 }, max: { x: 10000, y: 4500 } });
  });

  it("zooming keeps the anchor point, panning moves the view with the cursor", () => {
    const viewport = vp();
    const anchor = { x: 150, y: 120 };
    const zoomed = zoomViewportAt(viewport, anchor, 0.5);
    expect(zoomed.scale).toBe(25);
    expect(paperToModel(zoomed, anchor)).toEqual(paperToModel(viewport, anchor));
    // 範囲の端で止まる
    expect(zoomViewportAt(viewport, anchor, 1e-9).scale).toBe(1e-3);
    expect(zoomViewportAt(viewport, anchor, 1e9).scale).toBe(1e6);
    const panned = panViewport(viewport, 10, -4);
    expect(panned.viewCenter).toEqual({ x: 4500, y: 2200 });
    expect(panned.scale).toBe(50);
  });

  it("finds the topmost viewport under a paper point (with tolerance)", () => {
    const layout: CadLayout = { name: "L", paper: "A3", orientation: "landscape", viewports: [vp({ id: "1" }), vp({ id: "2", center: { x: 150, y: 100 } })] };
    expect(viewportAt(layout, { x: 160, y: 100 })?.id).toBe("2");
    expect(viewportAt(layout, { x: 20, y: 100 })?.id).toBe("1");
    expect(viewportAt(layout, { x: 300, y: 300 })).toBeUndefined();
    expect(viewportAt(layout, { x: 251, y: 100 })).toBeUndefined();
    expect(viewportAt(layout, { x: 251, y: 100 }, 2)?.id).toBe("2");
  });

  it("fits a viewport to the model bounds, or centers on the origin without a model", () => {
    const fitted = fitViewport(vp(), { min: { x: 0, y: 0 }, max: { x: 1000, y: 400 } });
    expect(fitted.scale).toBe(10);
    expect(fitted.viewCenter).toEqual({ x: 500, y: 200 });
    expect(fitViewport(vp(), null).viewCenter).toEqual({ x: 0, y: 0 });
  });
});

describe("names and defaults", () => {
  const layouts = [{ name: "レイアウト1" }, { name: "Plan" }];

  it("validates layout names (trim, reserved, forbidden, duplicates case-insensitively, except itself)", () => {
    expect(validateLayoutName("  詳細図 ", layouts)).toEqual({ ok: true, value: "詳細図" });
    expect(validateLayoutName("", layouts).ok).toBe(false);
    expect(validateLayoutName("モデル", layouts).ok).toBe(false);
    expect(validateLayoutName("model", layouts).ok).toBe(false);
    expect(validateLayoutName("a/b", layouts).ok).toBe(false);
    expect(validateLayoutName("a\u0001b", layouts).ok).toBe(false);
    expect(validateLayoutName("x".repeat(256), layouts).ok).toBe(false);
    expect(validateLayoutName("PLAN", layouts)).toMatchObject({ ok: false, error: expect.stringContaining("すでにあります") });
    expect(validateLayoutName("PLAN", layouts, "Plan")).toEqual({ ok: true, value: "PLAN" });
  });

  it("names new layouts and copies, and numbers viewports", () => {
    expect(nextLayoutName([])).toBe("レイアウト1");
    expect(nextLayoutName(layouts)).toBe("レイアウト2");
    expect(nextLayoutName(layouts, "Plan")).toBe("Plan (2)");
    expect(nextLayoutName([...layouts, { name: "plan (2)" }], "Plan")).toBe("Plan (3)");
    expect(nextViewportId({ viewports: [] })).toBe("1");
    expect(nextViewportId({ viewports: [vp({ id: "1" }), vp({ id: "4" })] })).toBe("5");
  });

  it("a viewport from two corners (any order) is fitted to the model; too small is refused", () => {
    const viewport = viewportFromCorners("2", { x: 300, y: 280 }, { x: 200, y: 180 }, { min: { x: 0, y: 0 }, max: { x: 4000, y: 4000 } });
    expect(viewport).toMatchObject({ id: "2", center: { x: 250, y: 230 }, width: 100, height: 100, scale: 50, viewCenter: { x: 2000, y: 2000 }, locked: false, hiddenLayers: [] });
    expect(viewportFromCorners("2", { x: 0, y: 0 }, { x: 0.5, y: 100 }, null)).toBeNull();
    expect(viewportFromCorners("2", { x: 0, y: 0 }, { x: Number.NaN, y: 100 }, null)).toBeNull();
  });

  it("a new layout has one viewport filling the printable area (10mm margin)", () => {
    const layout = createDefaultLayout("L", "A3", "landscape", { min: { x: 0, y: 0 }, max: { x: 5000, y: 3000 } });
    expect(layout).toMatchObject({ name: "L", paper: "A3", orientation: "landscape" });
    expect(layout.viewports).toHaveLength(1);
    expect(layout.viewports[0]).toMatchObject({ id: "1", center: { x: 210, y: 148.5 }, width: 400, height: 277, scale: 20, viewCenter: { x: 2500, y: 1500 } });
    const portrait = createDefaultLayout("P", "A4", "portrait", null);
    expect(portrait.viewports[0]).toMatchObject({ center: { x: 105, y: 148.5 }, width: 190, height: 277, viewCenter: { x: 0, y: 0 } });
  });
});

describe("Codex review: ids, long names and limits", () => {
  const vp = (id: string): CadViewport => ({ id, center: { x: 0, y: 0 }, width: 10, height: 10, viewCenter: { x: 0, y: 0 }, scale: 1, locked: false, hiddenLayers: [] });

  it("a huge numeric id from a file does not block the next id", () => {
    expect(nextViewportId({ viewports: [vp("9007199254740992")] })).toBe("1");
    expect(nextViewportId({ viewports: [vp("9007199254740992"), vp("1"), vp("3")] })).toBe("4");
    expect(nextViewportId({ viewports: [vp("2"), vp("x"), vp("3")] })).toBe("4");
  });

  it("copying a layout with the longest name makes a valid shorter name", () => {
    const long = "あ".repeat(MAX_LAYOUT_NAME_LENGTH);
    const name = nextLayoutName([{ name: long }], long);
    expect(name.endsWith(" (2)")).toBe(true);
    expect(validateLayoutName(name, [{ name: long }])).toMatchObject({ ok: true });
    // 縮めると同じ名前になるものがあっても、次の番号を使う
    expect(nextLayoutName([{ name: long }, { name }], long).endsWith(" (3)")).toBe(true);
  });

  it("viewportProblem uses the same limits as reading a project file", () => {
    expect(viewportProblem(vp("1"))).toBeNull();
    expect(viewportProblem({ ...vp("1"), width: 100_001 })).toContain("幅・高さ");
    expect(viewportProblem({ ...vp("1"), height: 0.5 })).toContain("幅・高さ");
    expect(viewportProblem({ ...vp("1"), scale: 0 })).toContain("尺度");
    expect(viewportProblem({ ...vp("1"), viewCenter: { x: 2e12, y: 0 } })).toContain("位置");
    expect(viewportProblem({ ...vp("1"), center: { x: Number.NaN, y: 0 } })).toContain("位置");
    expect(viewportProblem(vp(""))).toContain("ID");
    expect(viewportProblem(vp("1".repeat(21)))).toContain("ID");
  });
});
