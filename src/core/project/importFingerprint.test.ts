// 取り込んだ図形と元の DXF の印(Phase 21)
import { describe, expect, it } from "vitest";
import { importFingerprint } from "./importFingerprint";

const entities = [
  { id: "e0", type: "LINE" as const },
  { id: "e1", type: "CIRCLE" as const },
  { id: "e2", type: "ARC" as const },
];
const records = [4, 9, 12];
const bytes = new TextEncoder().encode("0\nSECTION\n");
const print = (list = entities, recs: number[] | null = records, data = bytes) => importFingerprint(list, recs, data);

describe("import fingerprint", () => {
  it("is the same for the same figures, records and bytes, and has the count first", () => {
    expect(print()).toBe(print(entities.map((entity) => ({ ...entity })), [...records], bytes.slice()));
    expect(print()).toMatch(/^3:[0-9a-f]{16}$/);
    expect(importFingerprint([], null, new Uint8Array(0))).toMatch(/^0:[0-9a-f]{16}$/);
  });

  it("changes when an id, a type or the order changes", () => {
    const base = print();
    expect(print([{ id: "e0", type: "LINE" }, { id: "e1", type: "ARC" }, { id: "e2", type: "ARC" }])).not.toBe(base);
    expect(print([{ id: "e0", type: "LINE" }, { id: "e9", type: "CIRCLE" }, { id: "e2", type: "ARC" }])).not.toBe(base);
    expect(print([entities[1], entities[0], entities[2]])).not.toBe(base);
    expect(print(entities.slice(0, 2), records.slice(0, 2))).not.toBe(base);
    // 区切りがあるので、ID と種類の境目がずれても同じにならない
    expect(importFingerprint([{ id: "e1L", type: "INE" as never }], [1], bytes)).not.toBe(importFingerprint([{ id: "e1", type: "LINE" }], [1], bytes));
  });

  it("changes when a figure comes from another record, or the records are unknown (the reading changed)", () => {
    expect(print(entities, [4, 12, 9])).not.toBe(print());
    expect(print(entities, null)).not.toBe(print());
  });

  it("changes when the original DXF has other bytes, even of the same size", () => {
    const other = bytes.slice();
    other[3] ^= 1;
    expect(print(entities, records, other)).not.toBe(print());
    expect(print(entities, records, new Uint8Array(0))).not.toBe(print(entities, records, new Uint8Array([0])));
  });
});
