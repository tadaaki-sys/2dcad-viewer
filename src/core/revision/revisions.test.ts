// 改訂の決まり(Phase 32): 次の記号・確かめ
import { describe, expect, it } from "vitest";
import type { CadRevision } from "../../types/cad";
import { latestRevisionNumber, MAX_REVISIONS, nextRevisionNumber, revisionsProblem, validateRevisionField } from "./revisions";

const rev = (number: string): CadRevision => ({ number, date: "", description: "", designer: "" });

describe("revision rules (Phase 32)", () => {
  it("steps the latest number: A → B, Z → AA, AZ → BA, a → b, 1 → 2, 09 → 10, 01 → 02, Rev1 → Rev2, △1 → △2; starts at A", () => {
    expect(nextRevisionNumber([])).toBe("A");
    const cases: Array<[string, string]> = [["A", "B"], ["Z", "AA"], ["AZ", "BA"], ["ZZ", "AAA"], ["a", "b"], ["1", "2"], ["09", "10"], ["01", "02"], ["99", "100"], ["Rev1", "Rev2"], ["△1", "△2"], ["R-a", "R-b"]];
    for (const [from, to] of cases) expect(nextRevisionNumber([rev(from)]), from).toBe(to);
    // 進め方が分からない記号は、空(ユーザーが入れる)
    expect(nextRevisionNumber([rev("△")])).toBe("");
    // 大きな数でも、桁を失わない(文字のまま足す。Codex の指摘)。20 文字を超えるなら空
    expect(nextRevisionNumber([rev("9007199254740992")])).toBe("9007199254740993");
    expect(nextRevisionNumber([rev("99999999999999999999")])).toBe("");
    expect(nextRevisionNumber([rev("R9999999999999999999")])).toBe("");
    expect(nextRevisionNumber([rev("1999999999999999999")])).toBe("2000000000000000000");
    // 進めた記号がすでにあれば、さらに進める(大文字小文字は区別しない)
    expect(nextRevisionNumber([rev("b"), rev("A")])).toBe("C");
    expect(latestRevisionNumber([rev("A"), rev("B")])).toBe("B");
    expect(latestRevisionNumber([])).toBe("");
  });

  it("checks fields: the number is required; length limits; no control characters; trims", () => {
    expect(validateRevisionField("number", "  ")).toMatchObject({ ok: false });
    expect(validateRevisionField("number", " B ")).toEqual({ ok: true, value: "B" });
    expect(validateRevisionField("number", "x".repeat(21))).toMatchObject({ ok: false });
    expect(validateRevisionField("description", "")).toEqual({ ok: true, value: "" });
    expect(validateRevisionField("description", "x".repeat(201))).toMatchObject({ ok: false });
    expect(validateRevisionField("designer", "a\tb")).toMatchObject({ ok: false });
  });

  it("checks a table: numbers unique ignoring case; no outer spaces; a size limit", () => {
    expect(revisionsProblem([rev("A"), rev("B")])).toBeNull();
    expect(revisionsProblem([rev("A"), rev("a")])).toContain("重なります");
    expect(revisionsProblem([rev(" A")])).toContain("空白");
    expect(revisionsProblem([rev("")])).toContain("記号");
    expect(revisionsProblem([{ ...rev("A"), date: 1 as unknown as string }])).toContain("日付");
    expect(revisionsProblem(Array.from({ length: MAX_REVISIONS + 1 }, (_, i) => rev(String(i))))).toContain("多すぎます");
  });
});
