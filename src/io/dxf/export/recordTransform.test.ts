// 元の記録への、移動・回転・拡大縮小・鏡像(Phase 22)。形の値だけを書き換え、ほかの行は元のバイト列のまま残す
import { describe, expect, it } from "vitest";
import { reflectionMatrix, rotationMatrix, scaleMatrix, translationMatrix } from "../../../core/geometry/transform";
import type { Affine2D } from "../../../types/cad";
import { parseGroups, realOf } from "./dxfGroups";
import type { DxfGroup } from "./dxfGroups";
import { hasDefaultExtrusion, transformRecordGroups } from "./recordTransform";

const record = (...lines: Array<string | number>) => parseGroups(new TextEncoder().encode(lines.join("\n") + "\n"));
const value = (groups: readonly DxfGroup[] | null, code: number, nth = 0) => realOf(groups!.filter((g) => g.code === code)[nth]);
const mirrorY: Affine2D = reflectionMatrix({ x: 0, y: 0 }, { x: 0, y: 1 })!;

describe("transformRecordGroups", () => {
  it("LINE: moves both ends and keeps the other lines as they were", () => {
    const original = record(0, "LINE", 5, "2A", 8, "壁", 10, 1, 20, 2, 30, 0, 11, 3, 21, 4, 31, 0);
    const moved = transformRecordGroups(original, translationMatrix(10, 20));
    expect([value(moved, 10), value(moved, 20), value(moved, 11), value(moved, 21)]).toEqual([11, 22, 13, 24]);
    // 触らない行(ハンドル・レイヤー・Z)は、元のグループそのもの
    for (const code of [5, 8, 30, 31]) expect(moved!.find((g) => g.code === code)).toBe(original.find((g) => g.code === code));
  });

  it("CIRCLE: scaling changes the radius", () => {
    const scaled = transformRecordGroups(record(0, "CIRCLE", 10, 10, 20, 0, 40, 5), scaleMatrix({ x: 0, y: 0 }, 2));
    expect([value(scaled, 10), value(scaled, 40)]).toEqual([20, 10]);
  });

  it("ARC: a mirror swaps the start and end angles (stays counter-clockwise)", () => {
    const mirrored = transformRecordGroups(record(0, "ARC", 10, 10, 20, 0, 40, 5, 50, 0, 51, 90), mirrorY);
    expect(value(mirrored, 10)).toBeCloseTo(-10);
    expect(value(mirrored, 50)).toBeCloseTo(90);
    expect(value(mirrored, 51)).toBeCloseTo(180);
  });

  it("LWPOLYLINE: a mirror negates the bulges", () => {
    const mirrored = transformRecordGroups(record(0, "LWPOLYLINE", 90, 2, 10, 1, 20, 0, 42, 0.5, 10, 2, 20, 0), mirrorY);
    expect(value(mirrored, 10, 0)).toBeCloseTo(-1);
    expect(value(mirrored, 10, 1)).toBeCloseTo(-2);
    expect(value(mirrored, 42)).toBe(-0.5);
  });

  it("TEXT: a rotation adds the angle (50) after the text value when there was none", () => {
    const rotated = transformRecordGroups(record(0, "TEXT", 10, 0, 20, 0, 40, 2.5, 1, "A", 7, "Standard"), rotationMatrix({ x: 0, y: 0 }, Math.PI / 2));
    expect(rotated!.map((g) => g.code)).toEqual([0, 10, 20, 40, 1, 50, 7]);
    expect(value(rotated, 50)).toBeCloseTo(90);
    expect(value(rotated, 40)).toBe(2.5);
  });

  it("refuses records it cannot handle: other extrusion, non-similar matrix, unknown type", () => {
    const flipped = record(0, "CIRCLE", 10, 1, 20, 1, 40, 1, 210, 0, 220, 0, 230, -1);
    expect(hasDefaultExtrusion(flipped)).toBe(false);
    expect(transformRecordGroups(flipped, translationMatrix(1, 0))).toBeNull();
    expect(transformRecordGroups(record(0, "LINE", 10, 0, 20, 0, 11, 1, 21, 1), [2, 0, 0, 1, 0, 0])).toBeNull();
    expect(transformRecordGroups(record(0, "INSERT", 2, "B", 10, 0, 20, 0), translationMatrix(1, 0))).toBeNull();
    // X と Y が隣り合っていない(書き換えられない座標が残る)
    expect(transformRecordGroups(record(0, "LINE", 10, 0, 30, 0, 20, 0, 11, 1, 21, 1), translationMatrix(1, 0))).toBeNull();
    expect(transformRecordGroups(record(0, "LINE", 10, 0, 20, 0, 21, 1, 11, 1), translationMatrix(1, 0))).toBeNull();
    // Y だけ(X が無い)・X だけ(Y が無い)
    expect(transformRecordGroups(record(0, "LINE", 10, 0, 20, 0, 21, 1), translationMatrix(1, 0))).toBeNull();
    expect(transformRecordGroups(record(0, "LINE", 10, 0, 20, 0, 11, 1), translationMatrix(1, 0))).toBeNull();
    expect(transformRecordGroups(record(0, "POLYLINE", 70, 16, 0, "VERTEX", 10, 0, 20, 0, 0, "SEQEND"), translationMatrix(1, 0))).toBeNull();
  });
});
