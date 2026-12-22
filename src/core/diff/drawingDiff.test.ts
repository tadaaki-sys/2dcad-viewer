import { describe, expect, it } from "vitest";
import type { CadBlock, CadEntity, CadInsert } from "../../types/cad";
import { compareDrawings } from "./drawingDiff";

const line = (id: string, x1: number, y1: number, x2: number, y2: number, extra: Partial<CadEntity> = {}): CadEntity =>
  ({ id, type: "LINE", layer: "0", color: "#ffffff", start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, ...extra }) as CadEntity;
const circle = (id: string, x: number, y: number, radius: number): CadEntity => ({ id, type: "CIRCLE", layer: "0", color: "#ffffff", center: { x, y }, radius });
const text = (id: string, x: number, y: number, value: string, height = 3.5, rotation = 0): CadEntity => ({
  id,
  type: "TEXT",
  layer: "0",
  color: "#ffffff",
  position: { x, y },
  text: value,
  height,
  rotation,
  horizontalAlign: "left",
  verticalAlign: "baseline",
});
const block = (name: string, size: number): CadBlock => ({ name, basePoint: { x: 0, y: 0 }, entities: [line("b1", 0, 0, size, 0), line("b2", size, 0, size, size)] });
const insert = (id: string, target: CadBlock, x: number, y: number, extra: Partial<CadInsert> = {}): CadEntity => ({
  id,
  type: "INSERT",
  layer: "0",
  color: "#ffffff",
  block: target,
  position: { x, y },
  rotation: 0,
  scale: 1,
  ...extra,
});

/** 変わらない図形を n 個(ID の信用の割合を作るため) */
const fixed = (n: number): CadEntity[] => Array.from({ length: n }, (_, k) => line(`f${k}`, k * 100, 0, k * 100 + 50, 0));

describe("compareDrawings", () => {
  it("同じ図形なら差分なし(キーの並び・-0・false の有無は気にしない)", () => {
    const a = [line("e1", 0, 0, 10, 0), circle("e2", 5, 5, 3)];
    const b = [{ end: { y: -0, x: 10 }, start: { x: 0, y: 0 }, color: "#ffffff", layer: "0", type: "LINE", id: "e1" } as CadEntity, { ...circle("e2", 5, 5, 3), mirrored: false } as unknown as CadEntity];
    const diff = compareDrawings(a, b);
    expect(diff.items).toEqual([]);
    expect(diff.unchanged).toBe(2);
    expect(diff.matchedById).toBe(true);
  });

  it("追加と削除", () => {
    const diff = compareDrawings([...fixed(5), circle("c1", 0, 0, 7)], [...fixed(5), line("n1", 0, 0, 1, 1)]);
    expect(diff.items.map((item) => [item.kinds, item.currentId, item.other?.id ?? null])).toEqual([
      [["added"], "n1", null],
      [["deleted"], null, "c1"],
    ]);
    expect(diff.counts.added).toBe(1);
    expect(diff.counts.deleted).toBe(1);
    expect(diff.unchanged).toBe(5);
  });

  it("同じ ID の図形の、移動・回転・大きさ(線は、中点・向き・長さ)", () => {
    const base = fixed(5);
    const diff = compareDrawings([...base, line("m", 0, 0, 10, 0), line("r", 0, 0, 10, 0), line("s", 0, 0, 10, 0)], [...base, line("m", 5, 5, 15, 5), line("r", 5, -5, 5, 5), line("s", -5, 0, 15, 0)]);
    const byId = new Map(diff.items.map((item) => [item.currentId, item]));
    expect(byId.get("m")?.kinds).toEqual(["moved"]);
    expect(byId.get("m")?.details).toEqual(["移動 X+5 Y+5"]);
    expect(byId.get("r")?.kinds).toEqual(["rotated"]);
    expect(byId.get("r")?.details).toEqual(["回転 +90°"]);
    expect(byId.get("s")?.kinds).toEqual(["resized"]);
    expect(byId.get("s")?.details).toEqual(["大きさ ×2"]);
  });

  it("円・文字・折れ線の変化と、形の変更・レイヤー・色", () => {
    const base = fixed(5);
    const poly = (id: string, points: [number, number][], closed = false): CadEntity => ({ id, type: "LWPOLYLINE", layer: "0", color: "#ffffff", vertices: points.map(([x, y]) => ({ x, y })), closed });
    const diff = compareDrawings(
      [...base, circle("c", 0, 0, 5), text("t", 0, 0, "A"), poly("p", [[0, 0], [10, 0], [10, 10]]), poly("q", [[0, 0], [10, 0], [10, 10]]), line("l", 0, 0, 1, 0)],
      [...base, circle("c", 0, 0, 8), text("t", 1, 0, "B", 5, Math.PI / 2), poly("p", [[0, 0], [20, 0], [20, 20]]), poly("q", [[0, 0], [10, 0], [12, 10]]), line("l", 0, 0, 1, 0, { layer: "寸法", color: "#ff0000" })],
    );
    const byId = new Map(diff.items.map((item) => [item.currentId, item]));
    expect(byId.get("c")?.details).toEqual(["半径 5→8"]);
    expect(byId.get("t")?.kinds).toEqual(["moved", "rotated", "resized", "other"]);
    expect(byId.get("t")?.details).toEqual(["移動 X+1 Y0", "回転 +90°", "文字の高さ 3.5→5", "文字「A」→「B」"]);
    expect(byId.get("p")?.kinds).toEqual(["moved", "resized"]);
    expect(byId.get("q")?.details).toEqual(["形の変更"]);
    expect(byId.get("l")?.details).toEqual(["レイヤー「0」→「寸法」", "色 #ffffff→#ff0000"]);
  });

  it("ブロックの参照: 属性・倍率・ブロックの差し替え・定義の変更", () => {
    const base = fixed(5);
    const pump = block("PUMP", 10);
    const pumpChanged = block("PUMP", 12);
    const valve = block("VALVE", 10);
    const diff = compareDrawings(
      [...base, insert("a", pump, 0, 0, { attributes: { TAG: "P-1" } }), insert("b", pump, 0, 0), insert("c", pump, 0, 0)],
      [...base, insert("a", pump, 0, 0, { attributes: { TAG: "P-2" }, scale: 2 }), insert("b", valve, 0, 0), insert("c", pumpChanged, 0, 0)],
    );
    const byId = new Map(diff.items.map((item) => [item.currentId, item]));
    expect(byId.get("a")?.kinds).toEqual(["resized", "attribute"]);
    expect(byId.get("a")?.details).toEqual(["倍率 1→2", "属性 TAG「P-1」→「P-2」"]);
    expect(byId.get("b")?.details).toEqual(["ブロック「PUMP」→「VALVE」"]);
    expect(byId.get("c")?.details).toEqual(["ブロック「PUMP」の定義の変更"]);
    expect(diff.counts.block).toBe(2);
  });

  it("ID がずれた図面(DXF の途中に図形が増えた)では、ID を使わず、形で組む", () => {
    // 相手: e0..e5。今: 先頭に 1 つ増えて、ID が 1 つずつずれた。e3 にあった円は、動いた
    const other = [...Array.from({ length: 5 }, (_, k) => line(`e${k}`, k * 100, 0, k * 100 + 50, 0)), circle("e5", 0, 0, 37)];
    const current = [line("e0", 900, 900, 950, 950), ...Array.from({ length: 5 }, (_, k) => line(`e${k + 1}`, k * 100, 0, k * 100 + 50, 0)), circle("e6", 500, 0, 37)];
    const diff = compareDrawings(other, current);
    expect(diff.matchedById).toBe(false);
    expect(diff.items.map((item) => [item.kinds, item.currentId, item.other?.id ?? null])).toEqual([
      [["added"], "e0", null],
      [["moved"], "e6", "e5"],
    ]);
  });

  it("同じ形が多いときは、すべてが同じだけ動いたなら組み、迷う場合は追加と削除にする", () => {
    const holes = (dx: number, prefix: string) => [0, 50, 100].map((x, k) => circle(`${prefix}${k}`, x + dx, 0, 4));
    const moved = compareDrawings(holes(0, "a"), holes(30, "b"));
    expect(moved.items.map((item) => item.kinds)).toEqual([["moved"], ["moved"], ["moved"]]);
    // 1 つだけ違う動き: 迷うので、組まない
    const mixed = compareDrawings(holes(0, "a"), [circle("b0", 30, 0, 4), circle("b1", 80, 0, 4), circle("b2", 500, 0, 4)]);
    expect(mixed.counts.added).toBe(3);
    expect(mixed.counts.deleted).toBe(3);
  });

  it("ID で組んでも違いが丸めの範囲なら、変更なし", () => {
    const diff = compareDrawings([...fixed(5), line("x", 0, 0, 10, 0)], [...fixed(5), line("x", 0, 0, 10 + 1e-9, 0)]);
    expect(diff.items).toEqual([]);
    expect(diff.unchanged).toBe(6);
  });

  it("元の記録との対応(sourceRecord)は比べない。付いているかどうかだけ違う同じ図形は、変更なし", () => {
    const identity = [1, 0, 0, 1, 0, 0] as const;
    const moved = [1, 0, 0, 1, 5, 0] as const;
    // 取り込んだ図形を動かした(今の図面)と、それを書き出して読み直した図面(印は無く、ID も違う)
    const current = [line("p1", 5, 0, 15, 0, { sourceRecord: { id: "p1", matrix: moved } } as Partial<CadEntity>), circle("p2", 0, 0, 3)];
    const other = [line("q1", 5, 0, 15, 0), { ...circle("q2", 0, 0, 3), sourceRecord: { id: "q2", matrix: identity } } as CadEntity];
    const diff = compareDrawings(other, current);
    expect(diff.items).toEqual([]);
    expect(diff.unchanged).toBe(2);
  });

  it("個別には調べていない項目の違いも、見落とさずに「その他の変更」にする", () => {
    const base = fixed(5);
    const before = [...base, circle("c1", 0, 0, 3), circle("c2", 0, 0, 4)];
    const after = [...base, { ...circle("c1", 0, 0, 3), lineTypeScale: 2 } as CadEntity, { ...circle("c2", 0, 0, 4), note: "x" } as unknown as CadEntity];
    const diff = compareDrawings(before, after);
    expect(diff.items.map((item) => [item.currentId, item.kinds, item.details])).toEqual([
      ["c1", ["other"], ["線種尺度"]],
      ["c2", ["other"], ["項目の変更(note)"]],
    ]);
  });

  it("同じ ID の「まったく同じ図形」が少ない(偶然の一致かもしれない)ときは、ID を信用しない", () => {
    // 同じ ID で変わらないのは 1 個だけ。ほかの同じ ID の図形は、形も違う別の図形
    const before = [line("k", 0, 0, 1, 0), circle("a", 0, 0, 3), text("b", 0, 0, "X")];
    const after = [line("k", 0, 0, 1, 0), line("a", 50, 50, 80, 90), circle("b", 9, 9, 1)];
    const diff = compareDrawings(before, after);
    expect(diff.matchedById).toBe(false);
    expect(diff.counts.added).toBe(2);
    expect(diff.counts.deleted).toBe(2);
    expect(diff.counts.other).toBe(0);
  });

  it("まったく同じ図形が大量に重なっていても、すぐに比べ終わる", () => {
    const point = (id: string): CadEntity => ({ id, type: "POINT", layer: "0", color: "#ffffff", position: { x: 1, y: 1 } });
    const n = 60000;
    const before = Array.from({ length: n }, (_, k) => point(`a${k}`));
    const after = Array.from({ length: n }, (_, k) => point(`b${k}`));
    const started = performance.now();
    const diff = compareDrawings(before, after);
    expect(diff.unchanged).toBe(n);
    expect(diff.items).toEqual([]);
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
