// 取り込んだ図形と元の DXF の印を、元データから作る(Phase 21)
import { describe, expect, it } from "vitest";
import type { DxfSource } from "../dxf/source";
import { recordsOfEntities, sourceFingerprint } from "./sourceFingerprint";

/** 図形 i が、解析器の図形 parserIndex[i] から来て、解析器の図形 p が記録 recordOf[p] にある元データ */
const sourceOf = (parserIndex: number[], recordOf: number[] | null): DxfSource =>
  ({
    bytes: new Uint8Array(0),
    index: {},
    recordOfParserEntity: recordOf === null ? null : Int32Array.from(recordOf),
    origin: { parserIndex: Int32Array.from(parserIndex), nested: new Uint8Array(parserIndex.length) },
    classification: null,
  }) as unknown as DxfSource;

describe("records of the imported figures", () => {
  it("follows figure → parser entity → record; unknown ones are -1", () => {
    expect([...recordsOfEntities(4, sourceOf([2, 0, -1, 9], [10, 11, 12]))!]).toEqual([12, 10, -1, -1]);
  });

  it("is null without a source or without the record table", () => {
    expect(recordsOfEntities(2, null)).toBeNull();
    expect(recordsOfEntities(2, sourceOf([0, 1], null))).toBeNull();
  });

  it("the fingerprint differs when the same figures come from other records", () => {
    const entities = [{ id: "e0", type: "LINE" as const }, { id: "e1", type: "LINE" as const }];
    const bytes = new Uint8Array([1, 2]);
    expect(sourceFingerprint(entities, sourceOf([0, 1], [5, 6]), bytes)).not.toBe(sourceFingerprint(entities, sourceOf([1, 0], [5, 6]), bytes));
    expect(sourceFingerprint(entities, sourceOf([0, 1], [5, 6]), bytes)).toBe(sourceFingerprint(entities, sourceOf([0, 1], [5, 6]), bytes));
  });
});
