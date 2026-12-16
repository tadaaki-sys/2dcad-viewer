// パラメトリックなブロックの参照のグリップ(Phase 27c): 位置(回転・倍率・鏡像に従う)・ドラッグから値・範囲・仮表示
import { describe, expect, it } from "vitest";
import { effectiveBlock, parameterValues } from "../block/parametric";
import { createStandardConveyor } from "../block/standardConveyor";
import { entityPreviewShapes } from "../commands/entityPreview";
import { IDENTITY_MATRIX } from "../geometry/transform";
import type { CadInsert, Point2D } from "../../types/cad";
import { applyGrip, gripCountOf, gripsOf } from "./grips";
import { isParameterGripIndex, parameterGripIndex, parameterGripOf, parameterGripValue, parameterGripsOf, withParameterValue } from "./parameterGrips";

const CONVEYOR = createStandardConveyor();
const insert = (extra: Partial<CadInsert> = {}): CadInsert => ({ id: "n1", type: "INSERT", layer: "0", color: "#ffffff", block: CONVEYOR, position: { x: 0, y: 0 }, rotation: 0, scale: 1, ...extra });
const L = parameterGripIndex(0);
const W = parameterGripIndex(1);
const near = (a: Point2D, b: Point2D) => {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
};

describe("parameter grips of a parametric reference", () => {
  it("one grip per parameter besides the insertion point (kind parameter); a plain block has none; the count agrees", () => {
    const grips = gripsOf(insert());
    expect(grips.map((g) => [g.index, g.kind])).toEqual([
      [0, "move"],
      [L, "parameter"],
      [W, "parameter"],
    ]);
    expect(gripCountOf(insert())).toBe(3);
    const plain = insert({ block: { ...CONVEYOR, parametric: undefined } });
    expect(gripsOf(plain)).toHaveLength(1);
    expect(gripCountOf(plain)).toBe(1);
    expect(isParameterGripIndex(0)).toBe(false);
    expect(isParameterGripIndex(L)).toBe(true);
  });

  it("L's grip is at the end of the frame (+X); it follows L, rotation, scale and mirroring", () => {
    near(parameterGripOf(insert(), L)!.point, { x: 3000, y: parameterGripOf(insert(), L)!.point.y });
    const longer = insert({ parameters: { L: 5000 } });
    expect(parameterGripOf(longer, L)!.point.x).toBeCloseTo(5000, 6);
    // 90 度回すと、+X の端は +Y 側へ
    const turned = insert({ rotation: Math.PI / 2, position: { x: 100, y: 200 } });
    const at = parameterGripOf(turned, L)!.point;
    expect(at.x).toBeCloseTo(100 - (parameterGripOf(insert(), L)!.point.y), 6);
    expect(at.y).toBeCloseTo(200 + 3000, 6);
    // 倍率 2
    expect(parameterGripOf(insert({ scale: 2 }), L)!.point.x).toBeCloseTo(6000, 6);
  });

  it("dragging L's grip along the length sets L (value = now + move); the perpendicular move is ignored", () => {
    const grip = parameterGripOf(insert(), L)!.point;
    const found = parameterGripValue(insert(), L, { x: grip.x + 1200, y: grip.y + 777 });
    expect(found).toMatchObject({ ok: true, value: 4200, clamped: false });
    // 回した参照でも、参照の向きで決まる
    const turned = insert({ rotation: Math.PI / 2 });
    const g = parameterGripOf(turned, L)!.point;
    expect(parameterGripValue(turned, L, { x: g.x, y: g.y - 500 })).toMatchObject({ ok: true, value: 2500 });
    // 倍率 2 は、定義の座標に戻して数える(図面で 2000 動かすと、定義で 1000)
    const doubled = insert({ scale: 2 });
    const g2 = parameterGripOf(doubled, L)!.point;
    expect(parameterGripValue(doubled, L, { x: g2.x + 2000, y: g2.y })).toMatchObject({ ok: true, value: 4000 });
  });

  it("W (both sides) changes by twice the move; the value stops at the range and the clamp is reported", () => {
    const grip = parameterGripOf(insert(), W)!.point;
    expect(parameterGripValue(insert(), W, { x: grip.x, y: grip.y + 100 })).toMatchObject({ ok: true, value: 800 });
    const over = parameterGripValue(insert(), L, { x: parameterGripOf(insert(), L)!.point.x + 1_000_000, y: 0 });
    expect(over).toMatchObject({ ok: true, clamped: true });
    expect((over as { value: number }).value).toBe(CONVEYOR.parametric!.parameters[0].max);
  });

  it("refuses when the value does not change (at the limit or on the grip), and a reference that can not be mapped back", () => {
    const grip = parameterGripOf(insert(), L)!.point;
    expect(parameterGripValue(insert(), L, grip)).toMatchObject({ ok: false });
    const atMax = insert({ parameters: { L: CONVEYOR.parametric!.parameters[0].max } });
    const g = parameterGripOf(atMax, L)!.point;
    expect(parameterGripValue(atMax, L, { x: g.x + 10, y: g.y })).toMatchObject({ ok: false, error: expect.stringContaining("範囲の端") });
    expect(parameterGripValue(insert({ scale: 0 }), L, { x: 1, y: 1 })).toMatchObject({ ok: false });
    expect(parameterGripValue(insert(), 1005, grip)).toMatchObject({ ok: false });
    expect(parameterGripValue(insert(), L, { x: Number.NaN, y: 0 })).toMatchObject({ ok: false });
  });

  it("applyGrip gives the stretched reference (for the preview); the drawn size stores no parameters", () => {
    const grip = parameterGripOf(insert(), L)!.point;
    const edit = applyGrip(insert(), L, { x: grip.x + 2000, y: grip.y });
    expect(edit.ok).toBe(true);
    const entity = (edit as { entity: CadInsert }).entity;
    expect(entity.parameters).toEqual({ L: 5000 });
    expect(entity.position).toEqual({ x: 0, y: 0 });
    expect(effectiveBlock(entity)).not.toBe(CONVEYOR);
    expect(entityPreviewShapes(entity, IDENTITY_MATRIX).length).toBeGreaterThan(0);
    // 作図した長さに戻すと、parameters を持たない(W は、元のまま)
    const back = withParameterValue(entity, "L", 3000);
    expect(back.parameters).toBeUndefined();
    expect(parameterValues(back)).toEqual({ L: 3000, W: 600 });
    // 挿入点のグリップは、いままでどおり参照ごと動かす
    expect((applyGrip(insert(), 0, { x: 10, y: 20 }) as { entity: CadInsert }).entity.position).toEqual({ x: 10, y: 20 });
  });

  it("an external reference and a reference with an empty definition have no parameter grips", () => {
    expect(parameterGripsOf(insert({ block: { ...CONVEYOR, entities: [] } }))).toEqual([]);
    expect(parameterGripsOf(insert({ xref: { path: "x.dxf" } as unknown as CadInsert["xref"] }))).toEqual([]);
  });

  it("keeps the dragged value inside a range whose ends are not 3-decimal numbers (a file from outside)", () => {
    const parameter = CONVEYOR.parametric!.parameters[0];
    const odd = { ...CONVEYOR, parametric: { ...CONVEYOR.parametric!, parameters: [{ ...parameter, min: 1000.0004, max: 4000.0006 }, CONVEYOR.parametric!.parameters[1]] } };
    const target = insert({ block: odd });
    const grip = parameterGripOf(target, L)!.point;
    expect(parameterGripValue(target, L, { x: grip.x + 99999, y: grip.y })).toMatchObject({ ok: true, value: 4000, clamped: true });
    expect(parameterGripValue(target, L, { x: grip.x - 99999, y: grip.y })).toMatchObject({ ok: true, value: 1000.001, clamped: true });
  });

  it("the extent is remembered for the same stretched definition (the same object comes back)", () => {
    const a = parameterGripsOf(insert());
    const b = parameterGripsOf(insert());
    expect(b.map((g) => g.point)).toEqual(a.map((g) => g.point));
  });
});
