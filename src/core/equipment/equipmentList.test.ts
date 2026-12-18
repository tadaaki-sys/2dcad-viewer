// 設備一覧の設定の決まり(Phase 31)
import { describe, expect, it } from "vitest";
import { EMPTY_EQUIPMENT_LIST, equipmentListProblem, isValidColumnKey, MAX_COLUMN_LABEL_LENGTH, MAX_EQUIPMENT_COLUMNS, validateColumnLabel } from "./equipmentList";
import type { EquipmentListSettings } from "./equipmentList";

describe("equipment list settings", () => {
  it("column keys: the fixed columns, attribute:<tag> and parameter:<name>", () => {
    for (const key of ["no", "block", "layer", "x", "y", "rotation", "scale", "machine", "attribute:MODEL", "attribute:型式", "parameter:L"]) expect(isValidColumnKey(key), key).toBe(true);
    for (const key of ["", "zzz", "attribute:", "parameter: L", "attribute:a\nb", "quantity", 1, null]) expect(isValidColumnKey(key), String(key)).toBe(false);
  });

  it("labels: trimmed, empty means the default, no control characters, a length limit", () => {
    expect(validateColumnLabel(" 型式 ")).toEqual({ ok: true, value: "型式" });
    expect(validateColumnLabel("   ")).toEqual({ ok: true, value: undefined });
    expect(validateColumnLabel("a\tb").ok).toBe(false);
    expect(validateColumnLabel("x".repeat(MAX_COLUMN_LABEL_LENGTH)).ok).toBe(true);
    expect(validateColumnLabel("x".repeat(MAX_COLUMN_LABEL_LENGTH + 1)).ok).toBe(false);
  });

  it("the default settings are valid; broken settings are named", () => {
    expect(equipmentListProblem(EMPTY_EQUIPMENT_LIST)).toBeNull();
    const ok: EquipmentListSettings = { columns: [{ key: "no", visible: true, label: "番号" }], grouped: true, includeWithoutAttributes: true, sort: { key: "quantity", descending: false } };
    expect(equipmentListProblem(ok)).toBeNull();
    const broken = (patch: Record<string, unknown>) => equipmentListProblem({ ...ok, ...patch } as EquipmentListSettings);
    expect(broken({ columns: [{ key: "no", visible: true }, { key: "no", visible: true }] })).toContain("重なっています");
    expect(broken({ columns: [{ key: "no", visible: 1 }] })).toContain("表示");
    expect(broken({ columns: [{ key: "no", visible: true, label: "" }] })).toContain("見出し");
    expect(broken({ columns: Array.from({ length: MAX_EQUIPMENT_COLUMNS + 1 }, (_, i) => ({ key: `attribute:T${i}`, visible: true })) })).toContain("個まで");
    expect(broken({ grouped: "yes" })).toContain("まとめる");
    expect(broken({ includeWithoutAttributes: undefined })).toContain("属性の無い");
    expect(broken({ sort: { key: "no", descending: "down" } })).toContain("並べ替え");
    expect(broken({ sort: { key: "zzz", descending: false } })).toContain("並べ替え");
  });
});
