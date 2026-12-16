// ユーザーテンプレートの保存先(Phase 28c): 保存先から読んだ値の検査
import { describe, expect, it } from "vitest";
import { MAX_TEMPLATE_BYTES, MAX_TEMPLATE_NAME_LENGTH } from "../core/template/templateRules";
import { parseTemplateRecord } from "./templateStorage";

const good = { name: "標準", savedAt: "2026-12-16T00:00:00.000Z", bytes: new Uint8Array([1, 2, 3]) };

describe("parseTemplateRecord", () => {
  it("accepts a well-formed record", () => {
    expect(parseTemplateRecord(good)).toEqual(good);
  });

  it("refuses anything that is not a record of the right shape", () => {
    for (const bad of [null, undefined, 1, "x", [], {}, { ...good, name: "" }, { ...good, name: 5 }, { ...good, name: "a".repeat(MAX_TEMPLATE_NAME_LENGTH + 1) }, { ...good, savedAt: 1 }, { ...good, bytes: "abc" }, { ...good, bytes: [1, 2] }, { ...good, bytes: new Uint8Array(0) }]) {
      expect(parseTemplateRecord(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it("refuses a name that registration would not accept (built-in name, forbidden character, surrounding spaces)", () => {
    for (const name of ["空白", "工場レイアウト", "a/b", " 前に空白", "後ろに空白 "]) {
      expect(parseTemplateRecord({ ...good, name }), name).toBeNull();
    }
  });

  it("refuses a record over the size limit", () => {
    expect(parseTemplateRecord({ ...good, bytes: new Uint8Array(MAX_TEMPLATE_BYTES + 1) })).toBeNull();
  });

  it("drops extra properties", () => {
    expect(parseTemplateRecord({ ...good, extra: 1 })).toEqual(good);
  });
});
