// パラメトリックなブロック(Phase 27): 伸縮線による自動のきまり・例外のきまり・基準点・覚えておく定義・確かめ
import { describe, expect, it } from "vitest";
import type { CadBlock, CadBlockParameter, CadEntity, CadInsert } from "../../types/cad";
import { computeAllEntityBounds, unionOfEntityBounds } from "../spatial/entityBounds";

const unionOf = (entities: readonly CadEntity[]) => unionOfEntityBounds(computeAllEntityBounds(entities))!;
import { expandInsert, insertNamedPoints } from "./blockGeometry";
import { effectiveBlock, insertParametersProblem, parameterValues, parametricProblem, prunedParametric, stretchedEntities } from "./parametric";
import { createStandardConveyor, STANDARD_CONVEYOR_LENGTH, STANDARD_CONVEYOR_WIDTH } from "./standardConveyor";

const L: CadBlockParameter = { name: "L", kind: "stretch", axis: "x", mode: "end", base: 1000, origin: 0, split: 500, min: 100, max: 10000 };
const W: CadBlockParameter = { name: "W", kind: "stretch", axis: "y", mode: "both", base: 200, origin: 0, split: 0, min: 50, max: 2000 };

const frame: CadEntity = { id: "f", type: "LWPOLYLINE", layer: "0", color: "#fff", vertices: [{ x: 0, y: -100 }, { x: 1000, y: -100 }, { x: 1000, y: 100 }, { x: 0, y: 100 }], closed: true };
const motor: CadEntity = { id: "m", type: "CIRCLE", layer: "0", color: "#fff", center: { x: 900, y: 150 }, radius: 40 };
const tail: CadEntity = { id: "t", type: "CIRCLE", layer: "0", color: "#fff", center: { x: 50, y: 0 }, radius: 30 };
const leg: CadEntity = { id: "g", type: "LWPOLYLINE", layer: "0", color: "#fff", vertices: [{ x: 480, y: -120 }, { x: 520, y: -120 }, { x: 520, y: -80 }, { x: 480, y: -80 }], closed: true };
const sensor: CadEntity = { id: "s", type: "CIRCLE", layer: "0", color: "#fff", center: { x: 300, y: -150 }, radius: 10 };

const block = (rules?: Record<string, { x?: "auto" | "start" | "end" | "proportional" | "fixed" }>): CadBlock => ({
  name: "C",
  basePoint: { x: 0, y: 0 },
  basePoints: [{ name: "HEAD", point: { x: 1000, y: 0 } }, { name: "TAIL", point: { x: 0, y: 0 } }],
  entities: [frame, motor, tail, leg, sensor],
  parametric: { parameters: [L, W], ...(rules === undefined ? {} : { rules }) },
});
const insertOf = (b: CadBlock, parameters?: Record<string, number>): CadInsert => ({ id: "i", type: "INSERT", layer: "0", color: "#fff", block: b, position: { x: 0, y: 0 }, rotation: 0, scale: 1, ...(parameters === undefined ? {} : { parameters }) });
const byId = (entities: readonly CadEntity[], id: string) => entities.find((entity) => entity.id === id)!;

describe("自動のきまり(伸縮線)", () => {
  it("L を伸ばすと、またぐ枠は伸び、先の円は動き、手前の円は動かない。円の大きさは変わらない", () => {
    const out = stretchedEntities(block(), { L: 1500, W: 200 });
    expect((byId(out, "f") as { vertices: unknown }).vertices).toEqual([{ x: 0, y: -100 }, { x: 1500, y: -100 }, { x: 1500, y: 100 }, { x: 0, y: 100 }]);
    expect(byId(out, "m")).toMatchObject({ center: { x: 1400, y: 150 }, radius: 40 });
    expect(byId(out, "t")).toBe(tail);
  });
  it("縮めても同じ(脚は伸縮線をまたぐので、伸縮線の先の頂点だけ動く)", () => {
    const out = stretchedEntities(block(), { L: 600, W: 200 });
    expect(byId(out, "m")).toMatchObject({ center: { x: 500, y: 150 } });
    expect((byId(out, "g") as { vertices: Array<{ x: number }> }).vertices.map((v) => v.x)).toEqual([480, 120, 120, 480]);
  });
  it("W(両側)を伸ばすと、中心線の両側が半分ずつ外へ動く", () => {
    const out = stretchedEntities(block(), { L: 1000, W: 400 });
    expect((byId(out, "f") as { vertices: Array<{ y: number }> }).vertices.map((v) => v.y)).toEqual([-200, -200, 200, 200]);
    expect(byId(out, "m")).toMatchObject({ center: { x: 900, y: 250 } });
    // 中心線の上の円は動かない
    expect(byId(out, "t")).toBe(tail);
  });
  it("値が作図した長さなら、中身そのもの(同じ配列)", () => {
    const b = block();
    expect(stretchedEntities(b, { L: 1000, W: 200 })).toBe(b.entities);
    expect(effectiveBlock(insertOf(b, { L: 1000 }))).toBe(b);
    expect(effectiveBlock(insertOf(b))).toBe(b);
  });
});

describe("W(両側)で縮める(Codex の指摘: 動かした点を、もう一度判定しない)", () => {
  const thin: CadEntity = { id: "k", type: "LWPOLYLINE", layer: "0", color: "#fff", vertices: [{ x: 0, y: -100 }, { x: 10, y: -100 }, { x: 10, y: 100 }, { x: 0, y: 100 }], closed: true };
  const line: CadEntity = { id: "ln", type: "LINE", layer: "0", color: "#fff", start: { x: 0, y: 100 }, end: { x: 50, y: 100 } };
  const b: CadBlock = { name: "T", basePoint: { x: 0, y: 0 }, entities: [thin, line], parametric: { parameters: [W] } };
  it("中心線をまたぐ図形も、元の位置で 1 回だけ判定して、対称に縮む", () => {
    const out = stretchedEntities(b, { W: 100 });
    // delta = -100 → 先は -50、手前は +50。y=100 → 50、y=-100 → -50(1 回ずつ)
    expect((byId(out, "k") as { vertices: Array<{ y: number }> }).vertices.map((v) => v.y)).toEqual([-50, -50, 50, 50]);
    expect(byId(out, "ln")).toMatchObject({ start: { y: 50 }, end: { y: 50 } });
  });
  it("さらに強く縮めても、中心線を越えて戻らない(W = 50)", () => {
    const out = stretchedEntities(b, { W: 50 });
    expect((byId(out, "k") as { vertices: Array<{ y: number }> }).vertices.map((v) => v.y)).toEqual([-25, -25, 25, 25]);
  });
  it("伸縮線のごく近くの点も、円と同じく、伸縮線の先なら動く(窓の端の許容は使わない)", () => {
    const near: CadEntity = { id: "nr", type: "LINE", layer: "0", color: "#fff", start: { x: 5e-10, y: 0 }, end: { x: 600, y: 0 } };
    const out = stretchedEntities({ name: "N", basePoint: { x: 0, y: 0 }, entities: [near], parametric: { parameters: [{ ...L, split: 0 }] } }, { L: 1100 });
    expect(byId(out, "nr")).toMatchObject({ start: { x: 100 + 5e-10 }, end: { x: 700 } });
  });
  it("遠い座標(1e9 より外)の点も、伸縮線の先なら動く", () => {
    const far: CadEntity = { id: "fr", type: "LINE", layer: "0", color: "#fff", start: { x: 0, y: 5e9 }, end: { x: 2e9, y: 5e9 } };
    const out = stretchedEntities({ name: "F", basePoint: { x: 0, y: 0 }, entities: [far], parametric: { parameters: [L] } }, { L: 1100 });
    expect(byId(out, "fr")).toMatchObject({ start: { x: 0 }, end: { x: 2e9 + 100 } });
  });
});

describe("例外のきまり", () => {
  it("比例: 脚を、始まりからの距離の比で置き直す(大きさは変えない)", () => {
    const out = stretchedEntities(block({ g: { x: "proportional" } }), { L: 2000, W: 200 });
    const bounds = computeAllEntityBounds([byId(out, "g")]);
    expect([bounds[0], bounds[2]]).toEqual([980, 1020]);
  });
  it("終端と一緒: 伸縮線の手前でも、差だけ動く。始端と一緒・動かさない: 動かない", () => {
    const end = stretchedEntities(block({ s: { x: "end" } }), { L: 1300, W: 200 });
    expect(byId(end, "s")).toMatchObject({ center: { x: 600, y: -150 } });
    const start = stretchedEntities(block({ m: { x: "start" } }), { L: 1300, W: 200 });
    expect(byId(start, "m")).toBe(motor);
    const fixed = stretchedEntities(block({ m: { x: "fixed" } }), { L: 1300, W: 200 });
    expect(byId(fixed, "m")).toBe(motor);
  });
});

describe("参照の形", () => {
  it("展開・名前付きの基準点は、参照の値で伸び縮みする(定義は変えない)", () => {
    const b = block();
    const insert = { ...insertOf(b, { L: 2000 }), position: { x: 10, y: 20 } };
    const children = expandInsert(insert);
    expect(byId(children, "i/m")).toMatchObject({ center: { x: 1910, y: 170 } });
    expect(insertNamedPoints(insert).find((p) => p.name === "HEAD")!.point).toEqual({ x: 2010, y: 20 });
    expect(b.entities[1]).toBe(motor);
  });
  it("同じ定義・同じ値では、同じ定義のオブジェクトを使う", () => {
    const b = block();
    expect(effectiveBlock(insertOf(b, { L: 1700 }))).toBe(effectiveBlock(insertOf(b, { L: 1700, W: 200 })));
    expect(effectiveBlock(insertOf(b, { L: 1700 }))).not.toBe(effectiveBlock(insertOf(b, { L: 1800 })));
  });
  it("値の一覧は、書いていないパラメータを作図した長さにする", () => {
    expect(parameterValues(insertOf(block(), { W: 300 }))).toEqual({ L: 1000, W: 300 });
  });
});

describe("確かめ", () => {
  const ids = new Set(["f", "m"]);
  it("正しい設定は通す", () => {
    expect(parametricProblem({ parameters: [L, W], rules: { m: { x: "end" } } }, ids)).toBeNull();
  });
  it("壊れた設定は断る", () => {
    expect(parametricProblem({ parameters: [] }, ids)).toMatch(/パラメータがありません/);
    expect(parametricProblem({ parameters: [L, { ...W, name: "l" }] }, ids)).toMatch(/名前/);
    expect(parametricProblem({ parameters: [L, { ...W, name: "L" }] }, ids)).toMatch(/重なります/);
    expect(parametricProblem({ parameters: [{ ...L, min: 2000 }] }, ids)).toMatch(/最小/);
    expect(parametricProblem({ parameters: [{ ...L, base: Number.NaN }] }, ids)).toMatch(/数が正しくありません/);
    expect(parametricProblem({ parameters: [{ ...L, axis: "z" }] }, ids)).toMatch(/方向/);
    expect(parametricProblem({ parameters: [L], rules: { zz: { x: "end" } } }, ids)).toMatch(/無い図形/);
    expect(parametricProblem({ parameters: [L], rules: { m: { x: "bogus" } } }, ids)).toMatch(/きまり/);
  });
  it("参照の値: 定義に無い名前・範囲の外・数でないものは断る", () => {
    const b = block();
    expect(insertParametersProblem(insertOf(b, { L: 2000 }))).toBeNull();
    expect(insertParametersProblem(insertOf(b, { X: 2000 }))).toMatch(/ありません/);
    expect(insertParametersProblem(insertOf(b, { L: 50 }))).toMatch(/100〜10000/);
    expect(insertParametersProblem(insertOf(b, { L: Number.POSITIVE_INFINITY }))).toMatch(/数で/);
    expect(insertParametersProblem(insertOf({ ...b, parametric: undefined }, { L: 2000 }))).toMatch(/パラメトリックではありません/);
  });
  it("消した図形のきまりは外す", () => {
    const p = { parameters: [L], rules: { m: { x: "end" as const }, f: { x: "fixed" as const } } };
    expect(prunedParametric(p, [frame, motor])).toBe(p);
    expect(prunedParametric(p, [frame])!.rules).toEqual({ f: { x: "fixed" } });
    expect(prunedParametric(p, [])!.rules).toBeUndefined();
  });
});

describe("標準コンベヤ", () => {
  const conveyor = createStandardConveyor();
  it("設定は正しい", () => {
    expect(parametricProblem(conveyor.parametric, new Set(conveyor.entities.map((e) => e.id)))).toBeNull();
  });
  it("L・W を変えると、外形がその寸法になる(フレームの範囲)", () => {
    const out = stretchedEntities(conveyor, { L: 5000, W: 800 });
    const frames = out.slice(0, 2);
    const bounds = unionOf(frames);
    expect([bounds.min.x, bounds.min.y, bounds.max.x, bounds.max.y]).toEqual([0, -400, 5000, 400]);
  });
  it("縮めても、外形がその寸法になる。モーターは頭端と一緒に動き、大きさは変わらない", () => {
    const out = stretchedEntities(conveyor, { L: 1500, W: STANDARD_CONVEYOR_WIDTH });
    expect(unionOf(out.slice(0, 2)).max.x).toBe(1500);
    const motorBefore = computeAllEntityBounds([conveyor.entities[5]]);
    const motorAfter = computeAllEntityBounds([out[5]]);
    expect(motorAfter[0] - motorBefore[0]).toBe(1500 - STANDARD_CONVEYOR_LENGTH);
    expect(motorAfter[2] - motorAfter[0]).toBe(motorBefore[2] - motorBefore[0]);
  });
});
