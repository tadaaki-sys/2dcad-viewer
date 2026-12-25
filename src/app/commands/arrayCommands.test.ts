import { describe, expect, it } from "vitest";
import { createSelectionPreview } from "../../core/commands/entityPreview";
import { applyAffine } from "../../core/geometry/transform";
import type { Affine2D, CadEntity } from "../../types/cad";
import { previewBounds } from "./arrayCommands";
import { createAppCommandSession } from "./builtinCommands";
import { makeContext } from "./testHelpers";
import { NO_EDITING } from "./types";
import type { AppEditing, AppRequest } from "./types";

const base = { layer: "0", color: "#ffffff" };
// 並べる図形: 0〜10 の正方形の折れ線。経路: 線・円・円弧・文字(経路にできない)
const ENTITIES: CadEntity[] = [
  { ...base, id: "box", type: "LWPOLYLINE", closed: true, vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] },
  { ...base, id: "rail", type: "LINE", start: { x: 0, y: -20 }, end: { x: 300, y: -20 } },
  { ...base, id: "ring", type: "CIRCLE", center: { x: 0, y: 0 }, radius: 100 },
  { ...base, id: "label", type: "TEXT", position: { x: 0, y: 0 }, text: "A", height: 5, rotation: 0 } as unknown as CadEntity,
  // 形の無い図形(点)。範囲は位置から決める
  { ...base, id: "dot", type: "POINT", position: { x: 50, y: 50 } },
  // 行って戻る折れ線(途中で始点に戻る経路)
  { ...base, id: "back", type: "LWPOLYLINE", closed: false, vertices: [{ x: -100, y: 300 }, { x: 0, y: 300 }, { x: -100, y: 300 }] },
];

/** クリックした点に応じて、指した図形(テスト用に、点の x で決める) */
function pickAt(x: number): string {
  if (x === -1000) return "back";
  if (x < -500) return "label";
  if (x > 500) return "ring";
  if (x === 5) return "box";
  return "rail";
}

function start(selection: string[], overrides: Partial<AppEditing> = {}) {
  const editing: AppEditing = {
    ...NO_EDITING,
    ready: true,
    getSelection: () => selection,
    resolveTargets: (ids) => ({ editable: ids, skipped: 0, reason: null }),
    createPreview: (ids) => createSelectionPreview(ENTITIES.filter((entity) => ids.includes(entity.id))),
    pickEntity: (point) => ({ ok: true, id: pickAt(point.x) }),
    entityOf: (id) => ENTITIES.find((entity) => entity.id === id) ?? null,
    ...overrides,
  };
  return createAppCommandSession(() => makeContext({ editing }));
}

function copyRequest(requests: readonly AppRequest[]): Extract<AppRequest, { type: "copyEntities" }> {
  if (requests.length !== 1 || requests[0].type !== "copyEntities") throw new Error(`複写の依頼ではありません: ${JSON.stringify(requests)}`);
  return requests[0];
}

const where = (matrix: Affine2D) => applyAffine(matrix, { x: 0, y: 0 });

describe("ARRAYRECT", () => {
  it("columns, rows and the two spacings make ONE copy request without the original", () => {
    const session = start(["box"]);
    expect(session.submitText("arrayrect").active).toMatchObject({ name: "ARRAYRECT", prompt: expect.stringContaining("列の数") });
    session.submitText("3");
    expect(session.submitText("2").active?.prompt).toContain("列の間隔");
    expect(session.submitText("100").active?.prompt).toContain("行の間隔");
    const done = session.submitText("-50");
    const request = copyRequest(done.requests);
    expect(request.ids).toEqual(["box"]);
    expect(request.matrices.map(where)).toEqual([
      { x: 100, y: 0 },
      { x: 200, y: 0 },
      { x: 0, y: -50 },
      { x: 100, y: -50 },
      { x: 200, y: -50 },
    ]);
    expect(request.label).toBe("図形を矩形配列(3列×2行)");
    expect(done.active).toBeNull();
  });

  it("a spacing can be given by a point (from the lower-left corner of the selection); the preview follows the cursor", () => {
    const session = start(["box"]);
    session.submitText("arrayrect");
    session.submitText("2");
    session.submitText("1");
    // 1 行なので、行の間隔は聞かない。列の間隔の仮表示は、カーソルの横の距離で並ぶ
    const shapes = session.previewAt({ x: 40, y: 99 });
    const boxes = shapes.filter((shape) => shape.kind === "polyline" && shape.closed);
    expect(boxes.map((shape) => (shape.kind === "polyline" ? shape.points[0] : null))).toEqual([{ x: 40, y: 0 }]);
    const done = session.submitPoint({ x: 40, y: 99 });
    expect(copyRequest(done.requests).matrices).toEqual([[1, 0, 0, 1, 40, 0]]);
  });

  it("a single column asks only the row spacing", () => {
    const session = start(["box"]);
    session.submitText("arrayrect");
    session.submitText("1");
    expect(session.submitText("3").active?.prompt).toContain("行の間隔");
    expect(copyRequest(session.submitText("20").requests).matrices.map(where)).toEqual([{ x: 0, y: 20 }, { x: 0, y: 40 }]);
  });

  it("refuses non-integers, 1 × 1, a zero spacing and too many items, and stays on the step", () => {
    const session = start(["box"]);
    session.submitText("arrayrect");
    expect(session.submitText("2.5").messages[0]).toContain("1 以上の整数");
    expect(session.submitText("0").messages[0]).toContain("1 以上の整数");
    session.submitText("1");
    expect(session.submitText("1").messages[0]).toContain("1 列 × 1 行");
    expect(session.submitText("10001").messages[0]).toContain("並べる数が多すぎます");
    session.submitText("2");
    const zero = session.submitText("0");
    expect(zero.messages[0]).toContain("行の間隔が 0");
    expect(zero.active?.prompt).toContain("行の間隔");
  });

  it("refuses too many added entities (copies × selected entities)", () => {
    const many = Array.from({ length: 200 }, (_, index) => `e${index}`);
    const session = start(many);
    session.submitText("arrayrect");
    session.submitText("50");
    expect(session.submitText("11").messages[0]).toContain("追加する図形が多すぎます");
  });

  it("many copies preview only their frames", () => {
    const session = start(["box", "rail", "ring"]);
    session.submitText("arrayrect");
    session.submitText("100");
    session.submitText("100");
    session.submitText("20");
    // 仮表示の形が上限を超えるので、複写ごとの範囲の枠(上限 5000 個)だけ
    const shapes = session.previewAt({ x: 0, y: 20 });
    expect(shapes.length).toBeLessThanOrEqual(5001);
    expect(shapes[0]).toMatchObject({ kind: "polyline", closed: true });
  });
});

describe("ARRAYPOLAR", () => {
  it("center, count, rotation and Enter for 360° go round evenly", () => {
    const session = start(["box"]);
    session.submitText("arraypolar");
    session.submitPoint({ x: 0, y: 0 });
    session.submitText("4");
    expect(session.submitText("").active?.prompt).toContain("全体の角度");
    const request = copyRequest(session.submitText("").requests);
    // 正方形の (10, 0) の角を回した位置
    expect(request.matrices.map((matrix) => applyAffine(matrix, { x: 10, y: 0 }))).toEqual([{ x: 0, y: 10 }, { x: -10, y: 0 }, { x: 0, y: -10 }]);
    expect(request.label).toBe("図形を円形配列(4個・360.0度)");
  });

  it("without rotation the items are moved so the centre of the selection goes round; a typed angle is used", () => {
    const session = start(["box"]);
    session.submitText("arraypolar");
    session.submitPoint({ x: 0, y: 0 });
    session.submitText("3");
    session.submitText("n");
    const request = copyRequest(session.submitText("-90").requests);
    // 範囲の中心 (5, 5) を、時計回りに 45°・90° 回した位置へ、平行移動
    expect(request.matrices[1]).toEqual([1, 0, 0, 1, 0, -10]);
    expect(request.matrices[0][0]).toBe(1);
    expect(request.label).toBe("図形を円形配列(3個・-90.0度)");
  });

  it("a clicked point gives the angle from the selection; bad answers and angles are refused", () => {
    const session = start(["box"]);
    session.submitText("arraypolar");
    session.submitPoint({ x: 0, y: 0 });
    expect(session.submitText("1").messages[0]).toContain("2 以上の整数");
    session.submitText("2");
    expect(session.submitText("maybe").messages[0]).toContain("Y(はい)か N(いいえ)");
    session.submitText("y");
    expect(session.submitText("400").messages[0]).toContain("-360〜360");
    expect(session.submitPoint({ x: 0, y: 0 }).messages[0]).toContain("中心と同じ点");
    // 範囲の中心 (5, 5) は 45°。(-5, 5) は 135° なので、全体の角度は 90°
    const request = copyRequest(session.submitPoint({ x: -5, y: 5 }).requests);
    expect(request.label).toBe("図形を円形配列(2個・90.0度)");
    const corner = applyAffine(request.matrices[0], { x: 10, y: 0 });
    expect(corner.x).toBeCloseTo(0, 9);
    expect(corner.y).toBeCloseTo(10, 9);
  });
});

describe("ARRAYPATH", () => {
  it("path, alignment, count, then Enter confirms with the preview shown", () => {
    const session = start(["box"]);
    session.submitText("arraypath");
    expect(session.submitPoint({ x: 10, y: -20 }).active?.prompt).toContain("向きを経路に沿わせますか");
    session.submitText("");
    const confirm = session.submitText("4");
    expect(confirm.active?.prompt).toContain("4個で並べます");
    expect(session.previewAt({ x: 0, y: 0 }).filter((shape) => shape.kind === "polyline" && shape.closed)).toHaveLength(3);
    expect(session.submitPoint({ x: 1, y: 1 }).messages[0]).toContain("Enter で確定");
    const request = copyRequest(session.submitText("").requests);
    expect(request.matrices.map(where)).toEqual([{ x: 100, y: 0 }, { x: 200, y: 0 }, { x: 300, y: 0 }]);
    expect(request.label).toBe("図形を経路配列(4個)");
  });

  it("D switches to a spacing; the click near the far end reverses the line", () => {
    const session = start(["box"]);
    session.submitText("arraypath");
    session.submitPoint({ x: 290, y: -20 });
    session.submitText("n");
    expect(session.submitText("d").active?.prompt).toContain("間隔を数値で");
    expect(session.submitText("0").messages[0]).toContain("0 より大きい");
    expect(session.submitText("500").messages[0]).toContain("1 つだけ");
    expect(session.submitText("120").active?.prompt).toContain("間隔 120.0・3個");
    const request = copyRequest(session.submitText("").requests);
    expect(request.matrices.map(where)).toEqual([{ x: -120, y: 0 }, { x: -240, y: 0 }]);
  });

  it("a circle path with alignment turns the copies; Esc on the confirmation copies nothing", () => {
    const session = start(["box"]);
    session.submitText("arraypath");
    session.submitPoint({ x: 600, y: 0 }); // 円(クリックした点の向き = 0° が始点)
    session.submitText("y");
    session.submitText("4");
    expect(session.cancel().requests).toEqual([]);
  });

  it("refuses a path that is not a curve, or one of the selected entities", () => {
    const session = start(["box"]);
    session.submitText("arraypath");
    expect(session.submitPoint({ x: -600, y: 0 }).messages[0]).toContain("線・折れ線・円弧・円");
    expect(session.submitPoint({ x: 5, y: 0 }).messages[0]).toContain("並べる図形は、経路にできません");
    const failed = start(["box"], { pickEntity: () => ({ ok: false, message: "配列の経路にできる図形がありません" }) });
    failed.submitText("arraypath");
    expect(failed.submitPoint({ x: 0, y: 0 }).messages[0]).toBe("配列の経路にできる図形がありません");
  });
});

describe("review fixes (Phase 38)", () => {
  it("a point (no shape) gives its own position as the range; a selection without any range refuses point-based spacing and no rotation", () => {
    const dot = start(["dot"]);
    dot.submitText("arrayrect");
    dot.submitText("2");
    dot.submitText("1");
    // 点の位置 (50, 50) が左下。2 列目の左下を (80, 0) にすると、間隔 30
    expect(copyRequest(dot.submitPoint({ x: 80, y: 0 }).requests).matrices).toEqual([[1, 0, 0, 1, 30, 0]]);

    const shapeless = start(["box"], { createPreview: () => () => [] });
    shapeless.submitText("arrayrect");
    shapeless.submitText("2");
    shapeless.submitText("1");
    expect(shapeless.previewAt({ x: 80, y: 0 })).toEqual([]);
    expect(shapeless.submitPoint({ x: 80, y: 0 }).messages[0]).toContain("列の間隔は数値で入力してください");
    expect(copyRequest(shapeless.submitText("30").requests).matrices).toEqual([[1, 0, 0, 1, 30, 0]]);

    const polar = start(["box"], { createPreview: () => () => [] });
    polar.submitText("arraypolar");
    polar.submitPoint({ x: 0, y: 0 });
    polar.submitText("3");
    expect(polar.submitText("n").messages[0]).toContain("回転させる(Y)を選んでください");
    expect(polar.submitText("y").active?.prompt).toContain("全体の角度");
  });

  it("no rotation around the centre of the selection itself would stack every copy, so it is refused", () => {
    const session = start(["box"]);
    session.submitText("arraypolar");
    session.submitPoint({ x: 5, y: 5 });
    session.submitText("4");
    const refused = session.submitText("n");
    expect(refused.messages[0]).toContain("すべて同じ位置に重なります");
    expect(refused.active?.prompt).toContain("回転させますか");
  });

  it("a path that comes back to its start would put a copy on the original: refused on the count step", () => {
    const session = start(["box"]);
    session.submitText("arraypath");
    session.submitPoint({ x: -1000, y: 300 });
    session.submitText("n");
    const refused = session.submitText("3");
    expect(refused.messages[0]).toContain("同じ位置に重なる複写");
    expect(refused.active?.prompt).toContain("並べる個数");
    // 沿わせると、戻った位置では向きが逆なので、重ならない
    const aligned = start(["box"]);
    aligned.submitText("arraypath");
    aligned.submitPoint({ x: -1000, y: 300 });
    aligned.submitText("y");
    expect(aligned.submitText("3").active?.prompt).toContain("3個で並べます");
  });

  it("an overflowing spacing is refused before anything is requested", () => {
    const session = start(["box"]);
    session.submitText("arrayrect");
    session.submitText("3");
    session.submitText("1");
    const refused = session.submitText("9".repeat(308)); // 約 1e308。2 列目の位置で Infinity になる
    expect(refused.requests).toEqual([]);
    expect(refused.messages[0]).toContain("位置が大きすぎて");
  });
});

describe("previewBounds", () => {
  it("an arc includes its extreme points exactly", () => {
    const bounds = previewBounds([{ kind: "arc", center: { x: 0, y: 0 }, radius: 10, startAngle: 0.3, endAngle: 2 }])!;
    expect(bounds.max.y).toBe(10);
    expect(bounds.min.y).toBeCloseTo(10 * Math.sin(0.3), 12);
    const wrapped = previewBounds([{ kind: "arc", center: { x: 0, y: 0 }, radius: 10, startAngle: -0.4, endAngle: 0.4 }])!;
    expect(wrapped.max.x).toBe(10);
  });

  it("covers polylines, circles and arcs; nothing gives null", () => {
    expect(previewBounds([])).toBeNull();
    const bounds = previewBounds([
      { kind: "circle", center: { x: 0, y: 0 }, radius: 5 },
      { kind: "arc", center: { x: 100, y: 0 }, radius: 10, startAngle: 0, endAngle: Math.PI / 2 },
    ])!;
    expect(bounds.min).toEqual({ x: -5, y: -5 });
    expect(bounds.max.x).toBeCloseTo(110, 9);
    expect(bounds.max.y).toBeCloseTo(10, 9);
  });
});
