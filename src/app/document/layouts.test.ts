// レイアウトの編集(Phase 24): 作る・名前変更・複写・削除・用紙・ビューポート(置く・尺度・ロック・レイヤー・合わせる・削除)。
// どれも Undo の1段階。レイヤーの名前変更・削除に、ビューポートの「表示しないレイヤー」が追従する
import { describe, expect, it } from "vitest";
import { createDocument } from "../../core/model";
import type { CadBounds, CadEntity, CadLayer, CadLayout } from "../../types/cad";
import { DocumentSession } from "./documentSession";
import { deleteLayer, renameLayer } from "./layering";
import {
  addViewport,
  copyLayout,
  createLayout,
  deleteLayout,
  deleteViewport,
  fitViewportToModel,
  layoutChangesForLayer,
  renameLayout,
  setPageSetup,
  setViewportLayerHidden,
  setViewportLocked,
  setViewportScale,
  updateViewport,
} from "./layouts";

const LAYERS: CadLayer[] = [
  { name: "0", color: "#ffffff", visible: true },
  { name: "A", color: "#ff0000", visible: true },
  { name: "B", color: "#00ff00", visible: true },
];
const BOUNDS: CadBounds = { min: { x: 0, y: 0 }, max: { x: 5000, y: 3000 } };
const line: CadEntity = { id: "n1", type: "LINE", layer: "0", color: "#ffffff", start: { x: 0, y: 0 }, end: { x: 5000, y: 3000 } };

function setup(layouts: CadLayout[] = []) {
  return new DocumentSession(createDocument({ layers: LAYERS, entities: [line], layouts }));
}
const names = (session: DocumentSession) => session.document.layouts.map((layout) => layout.name);
const layoutOf = (session: DocumentSession, name: string) => session.document.layouts.find((layout) => layout.name === name)!;
const viewportOf = (session: DocumentSession, name: string, id: string) => layoutOf(session, name).viewports.find((viewport) => viewport.id === id)!;

function withLayout() {
  const session = setup();
  createLayout(session, { paper: "A3", orientation: "landscape", modelBounds: BOUNDS });
  return session;
}

describe("layouts", () => {
  it("creates A3 landscape with one fitted viewport; one undo step removes it", () => {
    const session = setup();
    const outcome = createLayout(session, { paper: "A3", orientation: "landscape", modelBounds: BOUNDS });
    expect(outcome).toMatchObject({ ok: true, name: "レイアウト1" });
    expect(outcome.message).toContain("1:20");
    expect(layoutOf(session, "レイアウト1").viewports).toHaveLength(1);
    expect(session.isDirty).toBe(true);
    expect(session.nextUndoLabel).toBe("レイアウト「レイアウト1」を作成");
    createLayout(session, { paper: "A1", orientation: "portrait", modelBounds: null, name: " 詳細 " });
    expect(names(session)).toEqual(["レイアウト1", "詳細"]);
    session.undo();
    expect(names(session)).toEqual(["レイアウト1"]);
    session.undo();
    expect(names(session)).toEqual([]);
    session.redo();
    expect(names(session)).toEqual(["レイアウト1"]);
  });

  it("refuses a duplicate or reserved name (nothing changes)", () => {
    const session = withLayout();
    expect(createLayout(session, { name: "レイアウト1", paper: "A3", orientation: "landscape", modelBounds: null })).toMatchObject({ ok: false });
    expect(createLayout(session, { name: "Model", paper: "A3", orientation: "landscape", modelBounds: null })).toMatchObject({ ok: false });
    expect(names(session)).toEqual(["レイアウト1"]);
  });

  it("renames (case-insensitive lookup), copies after the original, and deletes", () => {
    const session = withLayout();
    expect(renameLayout(session, "レイアウト1", "平面図")).toMatchObject({ ok: true });
    expect(renameLayout(session, "none", "x")).toMatchObject({ ok: false, message: expect.stringContaining("ありません") });
    expect(renameLayout(session, "平面図", "平面図")).toMatchObject({ ok: false, message: "名前が同じです" });
    createLayout(session, { name: "立面図", paper: "A3", orientation: "landscape", modelBounds: null });
    expect(copyLayout(session, "平面図")).toMatchObject({ ok: true, name: "平面図 (2)" });
    expect(names(session)).toEqual(["平面図", "平面図 (2)", "立面図"]);
    // 複写は、別のオブジェクト(片方を変えても、もう片方は変わらない)
    setViewportScale(session, "平面図 (2)", "1", 100);
    expect(viewportOf(session, "平面図", "1").scale).toBe(20);
    expect(deleteLayout(session, "平面図 (2)")).toMatchObject({ ok: true });
    expect(names(session)).toEqual(["平面図", "立面図"]);
    session.undo();
    expect(names(session)).toEqual(["平面図", "平面図 (2)", "立面図"]);
    expect(viewportOf(session, "平面図 (2)", "1").scale).toBe(100);
  });

  it("page setup changes the paper and warns about viewports outside it", () => {
    const session = withLayout();
    expect(setPageSetup(session, "レイアウト1", "A3", "landscape")).toMatchObject({ ok: false, message: expect.stringContaining("同じ用紙") });
    const toA4 = setPageSetup(session, "レイアウト1", "A4", "portrait");
    expect(toA4).toMatchObject({ ok: true });
    expect(toA4.message).toContain("はみ出しています");
    expect(layoutOf(session, "レイアウト1")).toMatchObject({ paper: "A4", orientation: "portrait" });
    // ビューポートは動かさない
    expect(viewportOf(session, "レイアウト1", "1")).toMatchObject({ width: 400, height: 277 });
    expect(setPageSetup(session, "レイアウト1", "A1", "landscape").message).not.toContain("はみ出し");
  });
});

describe("viewports", () => {
  it("places a viewport from two paper corners, fitted to the model, and selects the next id", () => {
    const session = withLayout();
    const outcome = addViewport(session, "レイアウト1", { x: 300, y: 180 }, { x: 400, y: 280 }, BOUNDS);
    expect(outcome).toMatchObject({ ok: true, id: "2" });
    expect(viewportOf(session, "レイアウト1", "2")).toMatchObject({ center: { x: 350, y: 230 }, width: 100, height: 100, scale: 100 });
    expect(addViewport(session, "レイアウト1", { x: 0, y: 0 }, { x: 0.5, y: 0.5 }, BOUNDS)).toMatchObject({ ok: false, message: expect.stringContaining("小さすぎます") });
    expect(addViewport(session, "none", { x: 0, y: 0 }, { x: 10, y: 10 }, BOUNDS)).toMatchObject({ ok: false });
    session.undo();
    expect(layoutOf(session, "レイアウト1").viewports).toHaveLength(1);
  });

  it("scale: set, range checked, and refused while locked (lock itself is always allowed)", () => {
    const session = withLayout();
    expect(setViewportScale(session, "レイアウト1", "1", 50)).toMatchObject({ ok: true, message: "ビューポート 1 の尺度を 1:50 に変更しました" });
    expect(session.nextUndoLabel).toBe("ビューポート 1 の尺度を 1:50 に変更");
    expect(setViewportScale(session, "レイアウト1", "1", 50)).toMatchObject({ ok: false, message: "変更がありません" });
    expect(setViewportScale(session, "レイアウト1", "1", 0)).toMatchObject({ ok: false, message: expect.stringContaining("範囲") });
    expect(setViewportScale(session, "レイアウト1", "1", Number.NaN)).toMatchObject({ ok: false });
    expect(setViewportLocked(session, "レイアウト1", "1", true)).toMatchObject({ ok: true });
    expect(setViewportScale(session, "レイアウト1", "1", 100)).toMatchObject({ ok: false, message: expect.stringContaining("ロックされています") });
    expect(updateViewport(session, "レイアウト1", "1", { viewCenter: { x: 1, y: 1 } }, "x")).toMatchObject({ ok: false, message: expect.stringContaining("ロックされています") });
    expect(fitViewportToModel(session, "レイアウト1", "1", { min: { x: 0, y: 0 }, max: { x: 10, y: 10 } })).toMatchObject({ ok: false });
    // ロック中も、位置・大きさ・レイヤーの表示は変えられる
    expect(updateViewport(session, "レイアウト1", "1", { center: { x: 200, y: 140 } }, "ビューポート 1 を移動")).toMatchObject({ ok: true });
    expect(setViewportLayerHidden(session, "レイアウト1", "1", "A", true)).toMatchObject({ ok: true });
    // ロックを外す変更と一緒なら、尺度も変えてよい
    expect(updateViewport(session, "レイアウト1", "1", { locked: false, scale: 100 }, "x")).toMatchObject({ ok: true });
    expect(viewportOf(session, "レイアウト1", "1")).toMatchObject({ locked: false, scale: 100 });
    expect(updateViewport(session, "レイアウト1", "1", { width: 0.5 }, "x")).toMatchObject({ ok: false, message: expect.stringContaining("1mm") });
  });

  it("per-viewport hidden layers (unknown layer refused) and fit to the model", () => {
    const session = withLayout();
    expect(setViewportLayerHidden(session, "レイアウト1", "1", "A", true)).toMatchObject({ ok: true });
    expect(setViewportLayerHidden(session, "レイアウト1", "1", "A", true)).toMatchObject({ ok: false, message: "変更がありません" });
    expect(setViewportLayerHidden(session, "レイアウト1", "1", "Z", true)).toMatchObject({ ok: false, message: expect.stringContaining("ありません") });
    setViewportLayerHidden(session, "レイアウト1", "1", "B", true);
    expect(viewportOf(session, "レイアウト1", "1").hiddenLayers).toEqual(["A", "B"]);
    setViewportLayerHidden(session, "レイアウト1", "1", "A", false);
    expect(viewportOf(session, "レイアウト1", "1").hiddenLayers).toEqual(["B"]);
    setViewportScale(session, "レイアウト1", "1", 7);
    const fit = fitViewportToModel(session, "レイアウト1", "1", BOUNDS);
    expect(fit).toMatchObject({ ok: true, message: expect.stringContaining("1:20") });
    expect(viewportOf(session, "レイアウト1", "1")).toMatchObject({ scale: 20, viewCenter: { x: 2500, y: 1500 } });
  });

  it("deletes a viewport (undo brings it back)", () => {
    const session = withLayout();
    expect(deleteViewport(session, "レイアウト1", "9")).toMatchObject({ ok: false });
    expect(deleteViewport(session, "レイアウト1", "1")).toMatchObject({ ok: true });
    expect(layoutOf(session, "レイアウト1").viewports).toEqual([]);
    session.undo();
    expect(layoutOf(session, "レイアウト1").viewports).toHaveLength(1);
  });
});

describe("history checks for layouts", () => {
  it("refuses duplicate names, empty names, duplicate viewport ids and bad sizes", () => {
    const session = withLayout();
    const layout = layoutOf(session, "レイアウト1");
    const apply = (after: CadLayout) => session.apply({ label: "x", changes: [{ kind: "layoutReplace", before: layout, after, index: 0 }] });
    expect(session.apply({ label: "x", changes: [{ kind: "layoutAdd", layout: { ...layout, name: "レイアウト1".toUpperCase() }, index: 1 }] }).ok).toBe(false);
    expect(apply({ ...layout, name: " " }).ok).toBe(false);
    expect(apply({ ...layout, viewports: [layout.viewports[0], layout.viewports[0]] }).ok).toBe(false);
    expect(apply({ ...layout, viewports: [{ ...layout.viewports[0], scale: 0 }] }).ok).toBe(false);
    expect(apply({ ...layout, viewports: [{ ...layout.viewports[0], width: Number.POSITIVE_INFINITY }] }).ok).toBe(false);
    expect(session.apply({ label: "x", changes: [{ kind: "layoutRemove", layout: { ...layout }, index: 0 }] }).ok).toBe(false);
    expect(names(session)).toEqual(["レイアウト1"]);
  });
});

describe("layers follow into viewports", () => {
  it("renaming a layer renames it in hidden layers, in the same undo step", () => {
    const session = withLayout();
    setViewportLayerHidden(session, "レイアウト1", "1", "A", true);
    copyLayout(session, "レイアウト1");
    expect(renameLayer(session, "A", "壁")).toMatchObject({ ok: true });
    expect(viewportOf(session, "レイアウト1", "1").hiddenLayers).toEqual(["壁"]);
    expect(viewportOf(session, "レイアウト1 (2)", "1").hiddenLayers).toEqual(["壁"]);
    session.undo();
    expect(viewportOf(session, "レイアウト1", "1").hiddenLayers).toEqual(["A"]);
    expect(session.document.layers.map((layer) => layer.name)).toContain("A");
  });

  it("deleting a layer removes it from hidden layers (a re-created layer is not hidden)", () => {
    const session = withLayout();
    setViewportLayerHidden(session, "レイアウト1", "1", "B", true);
    setViewportLayerHidden(session, "レイアウト1", "1", "A", true);
    expect(deleteLayer(session, "B", "0")).toMatchObject({ ok: true });
    expect(viewportOf(session, "レイアウト1", "1").hiddenLayers).toEqual(["A"]);
    session.undo();
    expect(viewportOf(session, "レイアウト1", "1").hiddenLayers).toEqual(["B", "A"]);
  });

  it("no layout changes when no viewport hides the layer", () => {
    const session = withLayout();
    expect(layoutChangesForLayer(session.document, "A", "X")).toEqual([]);
    expect(layoutChangesForLayer(session.document, "A", null)).toEqual([]);
  });
});

describe("Codex review: what can be made can be read back", () => {
  it("refuses a viewport larger than a project file allows (placing and changing)", () => {
    const session = withLayout();
    expect(addViewport(session, "レイアウト1", { x: 0, y: 0 }, { x: 200_000, y: 10 }, BOUNDS)).toMatchObject({ ok: false });
    expect(updateViewport(session, "レイアウト1", "1", { width: 100_001 }, "変更")).toMatchObject({ ok: false });
    expect(updateViewport(session, "レイアウト1", "1", { viewCenter: { x: 5e12, y: 0 } }, "変更")).toMatchObject({ ok: false });
    expect(layoutOf(session, "レイアウト1").viewports).toHaveLength(1);
  });

  it("refuses more layouts than a project file allows", () => {
    const many: CadLayout[] = Array.from({ length: 1000 }, (_, i) => ({ name: `L${i}`, paper: "A3", orientation: "landscape", viewports: [] }));
    const session = setup(many);
    expect(createLayout(session, { paper: "A3", orientation: "landscape", modelBounds: BOUNDS })).toMatchObject({ ok: false });
    expect(copyLayout(session, "L0")).toMatchObject({ ok: false });
    expect(session.document.layouts).toHaveLength(1000);
  });

  it("a layout-only change keeps the figure list and its index (no work in proportion to the figures)", () => {
    const session = setup();
    const { entities, indexById } = session.document;
    createLayout(session, { paper: "A3", orientation: "landscape", modelBounds: BOUNDS });
    expect(session.document.entities).toBe(entities);
    expect(session.document.indexById).toBe(indexById);
    session.undo();
    expect(session.document.entities).toBe(entities);
    expect(session.document.layouts).toEqual([]);
  });

  it("the page setup note tells what can be done now (no moving by mouse yet)", () => {
    const session = withLayout();
    const outcome = setPageSetup(session, "レイアウト1", "A4", "landscape");
    expect(outcome.message).toContain("置き直すか、削除してください");
  });
});
