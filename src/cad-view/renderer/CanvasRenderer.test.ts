import { beforeAll, describe, expect, it } from "vitest";
import type { CadEntity, CadModel } from "../../types/cad";
import { Camera } from "../../core/view/Camera";
import { computeAllEntityBounds, unionOfEntityBounds } from "../../core/spatial/entityBounds";
import { buildSpatialIndex } from "../../core/spatial/SpatialIndex";
import { CanvasRenderer, fadeColor } from "./CanvasRenderer";
import type { RenderParams } from "./Renderer";

type Op = [string, ...number[]];

class RecordingPath {
  ops: Op[] = [];
  moveTo(x: number, y: number) { this.ops.push(["moveTo", x, y]); }
  lineTo(x: number, y: number) { this.ops.push(["lineTo", x, y]); }
  arc(x: number, y: number, r: number, a0: number, a1: number, ccw?: boolean) { this.ops.push(["arc", x, y, r, a0, a1, ccw ? 1 : 0]); }
  closePath() { this.ops.push(["closePath"]); }
  rect(x: number, y: number, w: number, h: number) { this.ops.push(["rect", x, y, w, h]); }
}

class RecordingContext extends RecordingPath {
  strokes: Array<{ style: string; path: RecordingPath | null; width: number; dash: number[] }> = [];
  currentDash: number[] = [];
  strokeStyle = "";
  fillStyle = "";
  lineWidth = 1;
  font = "";
  textAlign = "";
  textBaseline = "";
  fillTexts: string[] = [];
  beginPath() { /* パス記録はops側で行う */ }
  stroke(path?: RecordingPath) {
    this.strokes.push({ style: this.strokeStyle, path: path ?? null, width: this.lineWidth, dash: [...this.currentDash] });
  }
  fills: Array<{ style: string; path: RecordingPath | null }> = [];
  fill(path?: RecordingPath) { this.fills.push({ style: this.fillStyle, path: path ?? null }); }
  fillRect() {}
  strokeRect() {}
  save() {}
  restore() {}
  translate() {}
  rotate() {}
  scales: Array<[number, number]> = [];
  scale(x: number, y: number) { this.scales.push([x, y]); }
  setLineDash(dash: number[]) { this.currentDash = dash; }
  fillText(text: string) { this.fillTexts.push(text); }
}

beforeAll(() => {
  (globalThis as unknown as { Path2D: typeof RecordingPath }).Path2D = RecordingPath;
});

const common = { layer: "A" } as const;

function line(id: string, x0: number, y0: number, x1: number, y1: number, color: string): CadEntity {
  return { id, type: "LINE", ...common, color, start: { x: x0, y: y0 }, end: { x: x1, y: y1 } };
}

function makeModel(entities: CadEntity[]): CadModel {
  const entityBounds = computeAllEntityBounds(entities);
  return {
    entities,
    entityBounds,
    layers: [{ name: "A", color: "#fff", visible: true }],
    bounds: unionOfEntityBounds(entityBounds),
    stats: { totalEntityCount: entities.length, supportedEntityCount: entities.length, unsupportedEntityCount: 0, unsupportedBreakdown: {} },
  };
}

function render(model: CadModel, camera: Camera, options: Partial<RenderParams> = {}, viewport = { w: 200, h: 100 }) {
  const ctx = new RecordingContext();
  new CanvasRenderer().render({
    ctx: ctx as unknown as CanvasRenderingContext2D,
    viewportWidth: viewport.w,
    viewportHeight: viewport.h,
    model,
    camera,
    visibleLayerNames: new Set(["A"]),
    selectedEntityIds: new Set(),
    dragSelectionBox: null,
    measurements: [],
    selectedMeasurementId: null,
    pendingMeasurementPoint: null,
    spatialIndex: null,
    ...options,
  });
  return ctx;
}

function camera(scale = 1, offsetX = 0, offsetY = 100): Camera {
  const c = new Camera();
  c.scale = scale;
  c.offsetX = offsetX;
  c.offsetY = offsetY;
  return c;
}

describe("locked layers (Phase 19)", () => {
  it("draws figures on a locked layer with the color halved toward the black background; other layers keep their color", () => {
    const entities: CadEntity[] = [{ ...line("a", 0, 5, 30, 5, "#ff0000"), layer: "LOCK" } as CadEntity, line("b", 0, 40, 30, 40, "#ff0000")];
    const ctx = render(makeModel(entities), camera(), { visibleLayerNames: new Set(["A", "LOCK"]), lockedLayerNames: new Set(["LOCK"]) });
    expect(ctx.strokes.map((s) => s.style).sort()).toEqual(["#800000", "#ff0000"]);
    expect(fadeColor("#ffffff")).toBe("#808080");
    expect(fadeColor("#0a0b0c")).toBe("#050606"); // 0x0b / 2 = 5.5 は 6 に丸める
    expect(fadeColor("red")).toBe("red");
  });
});

describe("block references (Phase 20)", () => {
  const block = { name: "B", basePoint: { x: 0, y: 0 }, entities: [{ ...line("c1", 0, 0, 10, 0, "#00ff00"), layer: "IN" } as CadEntity, { ...line("c2", 0, 0, 0, 10, "#ffffff"), layer: "0" } as CadEntity] };
  const insert = { id: "n1", type: "INSERT", layer: "A", color: "#0000ff", block, position: { x: 50, y: 20 }, rotation: 0, scale: 1 } as CadEntity;

  it("draws the contents at the insert's place; layer-0 contents use the insert's layer for visibility; hidden content layers are skipped", () => {
    const ctx = render(makeModel([insert]), camera(), { visibleLayerNames: new Set(["A", "IN"]) });
    const byStyle = new Map(ctx.strokes.map((s) => [s.style, s.path?.ops ?? []]));
    expect(byStyle.get("#00ff00")).toEqual([["moveTo", 50, 80], ["lineTo", 60, 80]]);
    // レイヤー 0 の中身は、ByLayer でなければ自分の色(ここでは白)
    expect(byStyle.get("#ffffff")).toEqual([["moveTo", 50, 80], ["lineTo", 50, 70]]);
    const hidden = render(makeModel([insert]), camera(), { visibleLayerNames: new Set(["A"]) });
    expect(hidden.strokes.map((s) => s.style)).toEqual(["#ffffff"]);
    expect(render(makeModel([insert]), camera(), { visibleLayerNames: new Set(["IN"]) }).strokes).toEqual([]);
  });

  it("a selected insert highlights all its contents; an insert on a locked layer draws all its contents faded", () => {
    const selected = render(makeModel([insert]), camera(), { visibleLayerNames: new Set(["A", "IN"]), selectedEntityIds: new Set(["n1"]) });
    expect(selected.strokes.filter((s) => s.style === "#ffff00")).toHaveLength(2);
    const locked = render(makeModel([insert]), camera(), { visibleLayerNames: new Set(["A", "IN"]), lockedLayerNames: new Set(["A"]) });
    expect(locked.strokes.map((s) => s.style).sort()).toEqual(["#008000", "#808080"]);
  });

  it("a nested insert on a hidden layer is not drawn, even its contents on visible layers (the outer insert's own contents still are)", () => {
    const nested = { id: "i", type: "INSERT", layer: "H", color: "#0000ff", block, position: { x: 0, y: 0 }, rotation: 0, scale: 1 } as CadEntity;
    const outer = { name: "O", basePoint: { x: 0, y: 0 }, entities: [nested, { ...line("own", 0, 0, 5, 5, "#ff00ff"), layer: "IN" } as CadEntity] };
    const placed = { ...insert, block: outer } as CadEntity;
    const hidden = render(makeModel([placed]), camera(), { visibleLayerNames: new Set(["A", "IN"]) });
    expect(hidden.strokes.map((s) => s.style)).toEqual(["#ff00ff"]);
    const shown = render(makeModel([placed]), camera(), { visibleLayerNames: new Set(["A", "IN", "H"]) });
    expect(shown.strokes.map((s) => s.style).sort()).toEqual(["#00ff00", "#ff00ff", "#ffffff"]);
  });
});

describe("CanvasRenderer batching", () => {
  it("strokes all entities of one color with a single stroke call", () => {
    const entities: CadEntity[] = [];
    for (let i = 0; i < 50; i++) entities.push(line(`r${i}`, i, 5, i + 3, 20, "#ff0000"));
    for (let i = 0; i < 30; i++) entities.push(line(`b${i}`, i, 40, i + 3, 60, "#0000ff"));

    const ctx = render(makeModel(entities), camera());

    expect(ctx.strokes.map((s) => s.style).sort()).toEqual(["#0000ff", "#ff0000"]);
    const red = ctx.strokes.find((s) => s.style === "#ff0000")!.path!;
    expect(red.ops.filter((op) => op[0] === "moveTo")).toHaveLength(50);
  });

  it("does not draw entities that are smaller than the minimum on-screen size", () => {
    const entities = [line("tiny", 10, 10, 10.2, 10.2, "#fff"), line("ok", 20, 20, 40, 20, "#fff")];

    const ctx = render(makeModel(entities), camera());

    const ops = ctx.strokes[0].path!.ops.filter((op) => op[0] === "moveTo");
    expect(ops).toHaveLength(1);
  });

  it("converts world to screen with the Y axis flipped", () => {
    const ctx = render(makeModel([line("l", 10, 20, 30, 40, "#fff")]), camera(2, 5, 100));

    const ops = ctx.strokes[0].path!.ops;
    expect(ops[0]).toEqual(["moveTo", 25, 60]);
    expect(ops[1]).toEqual(["lineTo", 65, 20]);
  });

  it("draws an ARC with the native arc call using flipped, counter-clockwise angles", () => {
    const arc: CadEntity = { id: "a", type: "ARC", ...common, color: "#fff", center: { x: 10, y: 20 }, radius: 5, startAngle: 0, endAngle: Math.PI / 2 };

    const ctx = render(makeModel([arc]), camera(1, 0, 100));

    const ops = ctx.strokes[0].path!.ops;
    expect(ops[0][0]).toBe("moveTo");
    expect(ops[0][1]).toBeCloseTo(15, 9);
    expect(ops[0][2]).toBeCloseTo(80, 9);
    const arcOp = ops[1];
    expect(arcOp.slice(0, 4)).toEqual(["arc", 10, 80, 5]);
    expect(arcOp[4]).toBeCloseTo(-0, 9);
    expect(arcOp[5]).toBeCloseTo(-Math.PI / 2, 9);
    expect(arcOp[6]).toBe(1);
  });

  it("draws a CIRCLE as a full native arc", () => {
    const circle: CadEntity = { id: "c", type: "CIRCLE", ...common, color: "#fff", center: { x: 10, y: 20 }, radius: 5 };
    const ctx = render(makeModel([circle]), camera(1, 0, 100));
    const arcOp = ctx.strokes[0].path!.ops[1];
    expect(arcOp[0]).toBe("arc");
    expect(arcOp[5] - arcOp[4]).toBeCloseTo(Math.PI * 2, 9);
  });

  it("draws selected entities in the highlight color instead of their own", () => {
    const entities = [line("sel", 0, 10, 50, 10, "#ff0000"), line("other", 0, 20, 50, 20, "#ff0000")];

    const ctx = render(makeModel(entities), camera(), { selectedEntityIds: new Set(["sel"]) });

    const red = ctx.strokes.find((s) => s.style === "#ff0000")!.path!;
    expect(red.ops.filter((op) => op[0] === "moveTo")).toHaveLength(1);
    expect(ctx.strokes.some((s) => s.style === "#ffff00" && s.path === null)).toBe(true);
  });

  it("draws TEXT through fillText, not through stroke batching", () => {
    const text: CadEntity = {
      id: "t", type: "TEXT", ...common, color: "#fff", position: { x: 10, y: 50 }, text: "ABC", height: 10, rotation: 0,
      horizontalAlign: "left", verticalAlign: "baseline",
    };
    const ctx = render(makeModel([text]), camera());
    expect(ctx.fillTexts).toEqual(["ABC"]);
    expect(ctx.strokes).toHaveLength(0);
  });
});

describe("CanvasRenderer line weights", () => {
  const weighted = (id: string, y: number, lineWeight?: number, color = "#fff"): CadEntity => ({
    ...(line(id, 0, y, 100, y, color) as Extract<CadEntity, { type: "LINE" }>),
    ...(lineWeight !== undefined ? { lineWeight } : {}),
  });

  it("strokes heavy lines in a separate, wider batch and thin lines at 1 px", () => {
    const ctx = render(makeModel([weighted("thin", 10), weighted("heavy", 30, 50)]), camera());

    const widths = ctx.strokes.map((s) => s.width).sort((a, b) => a - b);
    expect(widths).toEqual([1, 2]);
    const heavy = ctx.strokes.find((s) => s.width === 2)!;
    expect(heavy.path!.ops.filter((op) => op[0] === "moveTo")).toHaveLength(1);
  });

  it("batches heavy lines of the same color and weight together", () => {
    const ctx = render(makeModel([weighted("a", 10, 50), weighted("b", 30, 50), weighted("c", 50, 100)]), camera());
    expect(ctx.strokes.map((s) => s.width).sort((a, b) => a - b)).toEqual([2, 4]);
  });

  it("restores the standard width after drawing heavy batches", () => {
    const ctx = render(makeModel([weighted("heavy", 30, 100)]), camera());
    expect(ctx.lineWidth).toBe(1);
  });

  it("highlights a heavy selected line wider than the line itself", () => {
    const ctx = render(makeModel([weighted("heavy", 30, 100)]), camera(), { selectedEntityIds: new Set(["heavy"]) });
    const highlight = ctx.strokes.find((s) => s.style === "#ffff00")!;
    expect(highlight.width).toBe(5);
  });

  it("keeps the normal highlight width for thin selected lines", () => {
    const ctx = render(makeModel([weighted("thin", 30)]), camera(), { selectedEntityIds: new Set(["thin"]) });
    expect(ctx.strokes.find((s) => s.style === "#ffff00")!.width).toBe(2.5);
  });
});

describe("CanvasRenderer text width factor", () => {
  const textWith = (widthFactor?: number): CadEntity => ({
    id: "t", type: "TEXT", ...common, color: "#fff", position: { x: 10, y: 50 }, text: "ABC", height: 10, rotation: 0,
    horizontalAlign: "left", verticalAlign: "baseline", ...(widthFactor !== undefined ? { widthFactor } : {}),
  });

  it("stretches or squeezes the text horizontally by the width factor", () => {
    expect(render(makeModel([textWith(0.5)]), camera()).scales).toEqual([[0.5, 1]]);
    expect(render(makeModel([textWith(1.6)]), camera()).scales).toEqual([[1.6, 1]]);
  });

  it("does not touch the transform when the factor is 1 or absent", () => {
    expect(render(makeModel([textWith(1)]), camera()).scales).toEqual([]);
    expect(render(makeModel([textWith()]), camera()).scales).toEqual([]);
  });
});

describe("CanvasRenderer linetypes", () => {
  const dashed = { key: "DASHED@1", name: "DASHED", pattern: [10, 5] };
  const withDash = (id: string, y: number, lineDash?: typeof dashed, color = "#fff"): CadEntity => ({
    ...(line(id, 0, y, 100, y, color) as Extract<CadEntity, { type: "LINE" }>),
    ...(lineDash ? { lineDash } : {}),
  });

  it("strokes dashed lines in their own batch with the pattern scaled to screen pixels", () => {
    const ctx = render(makeModel([withDash("d", 10, dashed), withDash("s", 30)]), camera(2, 0, 100));

    const dashedStroke = ctx.strokes.find((s) => s.dash.length > 0)!;
    expect(dashedStroke.dash).toEqual([20, 10]);
    expect(dashedStroke.path!.ops.filter((op) => op[0] === "moveTo")).toHaveLength(1);
    const solidStroke = ctx.strokes.find((s) => s.dash.length === 0)!;
    expect(solidStroke.path!.ops.filter((op) => op[0] === "moveTo")).toHaveLength(1);
  });

  it("batches dashed entities of the same color and linetype together", () => {
    const entities = [withDash("a", 10, dashed), withDash("b", 20, dashed), withDash("c", 30, dashed)];
    const ctx = render(makeModel(entities), camera(2, 0, 100));
    const dashedStrokes = ctx.strokes.filter((s) => s.dash.length > 0);
    expect(dashedStrokes).toHaveLength(1);
    expect(dashedStrokes[0].path!.ops.filter((op) => op[0] === "moveTo")).toHaveLength(3);
  });

  it("separates the same linetype in different colors", () => {
    const ctx = render(makeModel([withDash("a", 10, dashed, "#f00"), withDash("b", 20, dashed, "#00f")]), camera(2, 0, 100));
    expect(ctx.strokes.filter((s) => s.dash.length > 0).map((s) => s.style).sort()).toEqual(["#00f", "#f00"]);
  });

  it("draws a pattern as solid when one period would be too small on screen", () => {
    const fine = { key: "FINE@1", name: "FINE", pattern: [0.5, 0.5] };
    const ctx = render(makeModel([withDash("f", 10, fine)]), camera(1, 0, 100));
    expect(ctx.strokes).toHaveLength(1);
    expect(ctx.strokes[0].dash).toEqual([]);
  });

  it("draws a zero-length dash (dot) as a short visible mark", () => {
    const dotted = { key: "DOT@1", name: "DOT", pattern: [0, 10] };
    const ctx = render(makeModel([withDash("d", 10, dotted)]), camera(2, 0, 100));
    expect(ctx.strokes[0].dash).toEqual([1, 20]);
  });

  it("restores a solid dash state after drawing dashed batches", () => {
    const ctx = render(makeModel([withDash("d", 10, dashed)]), camera(2, 0, 100));
    expect(ctx.currentDash).toEqual([]);
  });

  it("highlights a selected dashed entity as a solid line", () => {
    const ctx = render(makeModel([withDash("d", 10, dashed)]), camera(2, 0, 100), { selectedEntityIds: new Set(["d"]) });
    const highlight = ctx.strokes.find((s) => s.style === "#ffff00")!;
    expect(highlight.dash).toEqual([]);
  });
});

describe("CanvasRenderer viewport culling", () => {
  it("skips entities outside the view when a spatial index is available, matching a full scan for visible ones", () => {
    const entities: CadEntity[] = [];
    for (let i = 0; i < 400; i++) entities.push(line(`l${i}`, i * 20, 10, i * 20 + 15, 30, "#fff"));
    const model = makeModel(entities);
    const index = buildSpatialIndex(model);
    // 画面は x:0..200 だけを映す(エンティティは x:0..8000 に広がっている)
    const cam = camera(1, 0, 100);

    const withIndex = render(model, cam, { spatialIndex: index });
    const withoutIndex = render(model, cam);

    const drawn = (ctx: RecordingContext) => ctx.strokes[0].path!.ops.filter((op) => op[0] === "moveTo").length;
    expect(drawn(withIndex)).toBeLessThan(40);
    // 索引なしは全件を描画命令に積む(画面外はcanvas側で切られる)。索引ありが描く分は、その部分集合で画面内を欠かさない
    expect(drawn(withoutIndex)).toBe(400);
    const visibleXs = withoutIndex.strokes[0].path!.ops.filter((op) => op[0] === "moveTo" && op[1] <= 200).map((op) => op[1]);
    const indexedXs = withIndex.strokes[0].path!.ops.filter((op) => op[0] === "moveTo").map((op) => op[1]);
    for (const x of visibleXs) expect(indexedXs).toContain(x);
  });
});

describe("CanvasRenderer points", () => {
  const point = (id: string, x: number, y: number, color = "#ff0000"): CadEntity => ({
    id,
    type: "POINT",
    ...common,
    color,
    position: { x, y },
  });
  const withStyle = (entities: CadEntity[], pointStyle: { mode: number; size: number }): CadModel => ({
    ...makeModel(entities),
    pointStyle,
  });

  it("draws a POINT (default PDMODE 0) as a small filled dot even though it has no size", () => {
    const ctx = render(makeModel([point("p", 10, 20)]), camera(1, 0, 100));
    expect(ctx.fills).toHaveLength(1);
    expect(ctx.fills[0].style).toBe("#ff0000");
    // 画面座標(10,80)の中心に2x2の四角
    expect(ctx.fills[0].path!.ops).toEqual([["rect", 9, 79, 2, 2]]);
  });

  it("draws one fill per color regardless of the number of points", () => {
    const entities = [point("a", 10, 10), point("b", 20, 20), point("c", 30, 30, "#00ff00")];
    const ctx = render(makeModel(entities), camera());
    expect(ctx.fills.map((f) => f.style).sort()).toEqual(["#00ff00", "#ff0000"]);
  });

  it("draws crosses for PDMODE 3 and a circle for PDMODE 32+2", () => {
    const cross = render(withStyle([point("p", 10, 20)], { mode: 3, size: 0 }), camera(1, 0, 100));
    expect(cross.fills).toHaveLength(1); // 塗りは空のパスだが、呼び出しは色ごとに1回
    expect(cross.fills[0].path!.ops).toEqual([]);
    const crossOps = cross.strokes[0].path!.ops;
    expect(crossOps.filter((op) => op[0] === "moveTo")).toHaveLength(2);

    const circle = render(withStyle([point("p", 10, 20)], { mode: 34, size: 0 }), camera(1, 0, 100));
    expect(circle.strokes[0].path!.ops.some((op) => op[0] === "arc")).toBe(true);
  });

  it("scales the marker with zoom when PDSIZE is a positive drawing size", () => {
    const small = render(withStyle([point("p", 10, 20)], { mode: 64, size: 10 }), camera(1, 0, 100));
    const large = render(withStyle([point("p", 10, 20)], { mode: 64, size: 10 }), camera(4, 0, 100));
    const width = (ctx: RecordingContext) => (ctx.strokes[0].path!.ops.find((op) => op[0] === "rect") as Op)[3];
    expect(width(small)).toBe(10);
    expect(width(large)).toBe(40);
  });

  it("does not draw points when PDMODE is 1 (not displayed)", () => {
    const ctx = render(withStyle([point("p", 10, 20)], { mode: 1, size: 0 }), camera());
    expect(ctx.fills).toHaveLength(0);
  });

  it("skips points on hidden layers", () => {
    const ctx = render(makeModel([point("p", 10, 20)]), camera(), { visibleLayerNames: new Set() });
    expect(ctx.fills).toHaveLength(0);
  });
});

describe("CanvasRenderer dimensions", () => {
  const values = { textHeight: 10, arrowSize: 10, decimals: 0, angleDecimals: 1, unit: "mm", showUnit: false, extensionOffset: 5 } as const;
  const horizontal = (extra: Partial<Extract<CadEntity, { type: "DIMENSION" }>> = {}): CadEntity => ({
    id: "d", type: "DIMENSION", ...common, color: "#00ff00", kind: "linear", rotation: 0,
    p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 }, position: { x: 50, y: 30 }, values, ...extra,
  });

  it("strokes the lines in the entity color, fills the arrows, and writes the value as text", () => {
    const ctx = render(makeModel([horizontal()]), camera());
    const lines = ctx.strokes.filter((s) => s.style === "#00ff00" && s.path !== null);
    // 線(寸法線・補助線)と、矢印の縁
    expect(lines.length).toBeGreaterThanOrEqual(1);
    const moves = lines[0].path!.ops.filter((op) => op[0] === "moveTo");
    // 寸法線 1 本 + 補助線 2 本
    expect(moves).toHaveLength(3);
    // 矢印 2 つを、1つのパスにまとめて、塗りつぶす
    expect(ctx.fills).toHaveLength(1);
    expect(ctx.fills[0].style).toBe("#00ff00");
    expect((ctx.fills[0].path as unknown as RecordingPath).ops.filter((op) => op[0] === "closePath")).toHaveLength(2);
    expect(ctx.fillTexts).toEqual(["100"]);
  });

  it("converts the dimension line to screen coordinates with the Y axis flipped", () => {
    const ctx = render(makeModel([horizontal()]), camera(2, 5, 100));
    const ops = ctx.strokes.find((s) => s.path !== null)!.path!.ops;
    // 補助線 1 本目: (0, 5) → (0, 35)。画面: x = 0 × 2 + 5、y = 100 − 5 × 2
    expect(ops[0]).toEqual(["moveTo", 5, 90]);
    expect(ops[1]).toEqual(["lineTo", 5, 30]);
  });

  it("is drawn after (on top of) the ordinary figures", () => {
    const ctx = render(makeModel([horizontal(), line("l", 0, 10, 100, 10, "#ff0000")]), camera());
    const red = ctx.strokes.findIndex((s) => s.style === "#ff0000");
    const green = ctx.strokes.findIndex((s) => s.style === "#00ff00");
    expect(red).toBeGreaterThanOrEqual(0);
    expect(green).toBeGreaterThan(red);
  });

  it("uses the dash pattern of its linetype for the lines, but fills the arrows solid", () => {
    const dash = { key: "dim:dashed:4", name: "破線", pattern: [48, 24] };
    const ctx = render(makeModel([horizontal({ lineDash: dash })]), camera());
    const lines = ctx.strokes.find((s) => s.path !== null && s.dash.length > 0);
    expect(lines?.dash).toEqual([48, 24]);
    // 矢印の縁は、実線
    expect(ctx.strokes.some((s) => s.dash.length === 0)).toBe(true);
  });

  it("draws a selected dimension in the highlight color: lines, arrows and text", () => {
    const ctx = render(makeModel([horizontal()]), camera(), { selectedEntityIds: new Set(["d"]) });
    expect(ctx.strokes.every((s) => s.style === "#ffff00")).toBe(true);
    expect(ctx.fills.every((f) => f.style === "#ffff00")).toBe(true);
    expect(ctx.fillTexts).toEqual(["100"]);
  });

  it("an angular dimension draws its arc with the native arc call", () => {
    const angular = horizontal({ kind: "angular", rotation: undefined, p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 }, p3: { x: 0, y: 100 }, position: { x: 70, y: 70 } });
    const ctx = render(makeModel([angular]), camera());
    const ops = ctx.strokes.find((s) => s.path !== null)!.path!.ops;
    const arc = ops.find((op) => op[0] === "arc");
    expect(arc).toBeDefined();
    expect(arc![3]).toBeCloseTo(Math.hypot(70, 70), 9);
    expect(ctx.fillTexts).toEqual(["90.0\u00b0"]);
  });

  it("does not draw a dimension on a hidden layer, or one that cannot be computed", () => {
    expect(render(makeModel([horizontal()]), camera(), { visibleLayerNames: new Set(["other"]) }).strokes).toHaveLength(0);
    const broken = horizontal({ p2: { x: 0, y: 0 } });
    const ctx = render(makeModel([broken]), camera());
    expect(ctx.strokes).toHaveLength(0);
    expect(ctx.fills).toHaveLength(0);
    expect(ctx.fillTexts).toEqual([]);
  });

  it("draws a dimension with a broken reference in the warning color (red) for its lines, arrows and text; a dimension with healthy references keeps its own color", () => {
    const broken = horizontal({ refs: [{ slot: "p1", id: "x", anchor: { kind: "start" }, broken: true }, { slot: "p2", id: "y", anchor: { kind: "end" } }] });
    const ctx = render(makeModel([broken]), camera());
    expect(ctx.strokes.length).toBeGreaterThan(0);
    expect(ctx.strokes.every((s) => s.style === "#ff3b30")).toBe(true);
    expect(ctx.fills.every((f) => f.style === "#ff3b30")).toBe(true);
    expect(ctx.fillTexts).toEqual(["100"]);
    const healthy = horizontal({ refs: [{ slot: "p1", id: "x", anchor: { kind: "start" } }] });
    expect(render(makeModel([healthy]), camera()).strokes.every((s) => s.style === "#00ff00")).toBe(true);
  });

  it("the selection highlight wins over the warning color", () => {
    const broken = horizontal({ refs: [{ slot: "p1", id: "x", anchor: { kind: "start" }, broken: true }] });
    const ctx = render(makeModel([broken]), camera(), { selectedEntityIds: new Set(["d"]) });
    expect(ctx.strokes.every((s) => s.style === "#ffff00")).toBe(true);
  });
});