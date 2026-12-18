// 設備一覧の設定の置き換え(Phase 31): 置き換えて戻せる。古い変更・正しくない設定・形の壊れた設定は、例外にせず断る
import { describe, expect, it } from "vitest";
import { createDocument } from "../model/document";
import { EMPTY_EQUIPMENT_LIST } from "../equipment/equipmentList";
import type { CadLayer, EquipmentListSettings } from "../../types/cad";
import { applyChangeSet } from "./apply";
import { invertChangeSet } from "./changeSet";
import type { ChangeSet } from "./changeSet";

const layers: CadLayer[] = [{ name: "0", color: "#ffffff", visible: true }];
const doc = () => createDocument({ layers, entities: [] });

describe("equipment list settings change", () => {
  it("replaces and inverts; refuses a stale before, bad settings and broken shapes", () => {
    const d = doc();
    expect(d.equipmentList).toBe(EMPTY_EQUIPMENT_LIST);
    const after: EquipmentListSettings = { ...EMPTY_EQUIPMENT_LIST, grouped: true, columns: [{ key: "attribute:MODEL", visible: true, label: "型式" }] };
    const change: ChangeSet = { label: "x", changes: [{ kind: "equipmentList", before: d.equipmentList, after }] };
    const result = applyChangeSet(d, change);
    expect(result.ok && result.document.equipmentList).toBe(after);
    if (!result.ok) return;
    expect(result.document.entities).toBe(d.entities);
    const back = applyChangeSet(result.document, invertChangeSet(change));
    expect(back.ok && back.document.equipmentList).toBe(d.equipmentList);
    expect(applyChangeSet(result.document, change).ok).toBe(false);
    const bad = (value: unknown) => applyChangeSet(d, { label: "x", changes: [{ kind: "equipmentList", before: d.equipmentList, after: value as EquipmentListSettings }] }).ok;
    expect(bad({ ...after, columns: [{ key: "zzz", visible: true }] })).toBe(false);
    expect(bad({ ...after, sort: { key: "no" } })).toBe(false);
    expect(bad(null)).toBe(false);
    expect(bad({ ...after, columns: [null] })).toBe(false);
    expect(bad({ ...after, columns: "no" })).toBe(false);
  });
});
