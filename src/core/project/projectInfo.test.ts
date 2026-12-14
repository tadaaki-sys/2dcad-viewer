// 案件情報の決まり(Phase 26): 値の確かめ・レイアウトの上書き・表題欄のタグ・PDF のファイル名の形
import { describe, expect, it } from "vitest";
import { EMPTY_PROJECT_INFO, infoValueForTag, isLinkedTag, pdfNameFromPattern, projectInfoProblem, sheetInfoProblem, sheetValues, todayText, validateInfoValue, validatePdfNamePattern } from "./projectInfo";

const info = { ...EMPTY_PROJECT_INFO, customer: "山田工業", projectName: "新工場", drawingName: "全体図", drawingNumber: "K-001", revision: "A" };

describe("values", () => {
  it("one line, trimmed, up to 200 characters", () => {
    expect(validateInfoValue("  x  ", "顧客")).toEqual({ ok: true, value: "x" });
    expect(validateInfoValue("a\tb", "顧客").ok).toBe(false);
    expect(validateInfoValue("a b", "顧客").ok).toBe(false);
    expect(validateInfoValue("x".repeat(201), "顧客").ok).toBe(false);
    expect(projectInfoProblem(info)).toBeNull();
    expect(projectInfoProblem({ ...info, note: " x" })).toContain("空白");
    expect(sheetInfoProblem({ drawingName: "a" })).toBeNull();
    expect(sheetInfoProblem({ customer: "a" })).toContain("上書きできない");
    expect(sheetInfoProblem({ drawingName: "" })).toContain("空の上書き");
  });
  it("a layout's override wins for per-sheet fields only", () => {
    const values = sheetValues(info, { sheetInfo: { drawingName: "詳細図" } });
    expect(values).toMatchObject({ drawingName: "詳細図", drawingNumber: "K-001", customer: "山田工業" });
    expect(sheetValues(info, null).drawingName).toBe("全体図");
  });
  it("tags (English or Japanese, any case) map to fields; scale, sheet and paper are automatic", () => {
    const auto = { scale: "1:50", sheet: "工場", paper: "A3 横" };
    const values = sheetValues(info, null);
    expect(infoValueForTag("dwgno", values, auto)).toBe("K-001");
    expect(infoValueForTag("図番", values, auto)).toBe("K-001");
    expect(infoValueForTag("TITLE", values, auto)).toBe("全体図");
    expect(infoValueForTag("SCALE", values, auto)).toBe("1:50");
    expect(infoValueForTag("レイアウト名", values, auto)).toBe("工場");
    expect(infoValueForTag("CHECKER", values, auto)).toBeUndefined();
    expect(isLinkedTag("rev")).toBe(true);
    expect(isLinkedTag("CHECKER")).toBe(false);
  });
});

describe("PDF file name", () => {
  it("fills the pattern; empty fields and their separators are dropped; all empty gives an empty name", () => {
    const values = sheetValues(info, null);
    expect(pdfNameFromPattern("{図番}_{図面名}", values, "工場")).toBe("K-001_全体図");
    expect(pdfNameFromPattern("{図番}_{図面名}_{改訂}", values, null)).toBe("K-001_全体図_A");
    expect(pdfNameFromPattern("{図番}_{設計者}_{図面名}", values, null)).toBe("K-001_全体図");
    expect(pdfNameFromPattern("{設計者}_{図番}", values, null)).toBe("K-001");
    expect(pdfNameFromPattern("{図番}_{レイアウト名}", values, "工場")).toBe("K-001_工場");
    expect(pdfNameFromPattern("{図番}_{レイアウト名}", values, null)).toBe("K-001");
    expect(pdfNameFromPattern("{図番}_{図面名}", sheetValues(EMPTY_PROJECT_INFO, null), "工場")).toBe("");
    expect(pdfNameFromPattern("図面_{設計者}", values, null)).toBe("");
    // 値の中の区切りは変えない(Codex の指摘)
    const inner = sheetValues({ ...info, drawingNumber: "A--01", drawingName: "平面 図" }, null);
    expect(pdfNameFromPattern("{図番}_{図面名}", inner, null)).toBe("A--01_平面 図");
    expect(pdfNameFromPattern("{図番}_{設計者}_{改訂}_{図面名}", { ...inner, revision: "" }, null)).toBe("A--01_平面 図");
    expect(pdfNameFromPattern("{設計者}-{図番}", inner, null)).toBe("A--01");
    expect(pdfNameFromPattern("図面 {図番}", values, null)).toBe("図面 K-001");
  });
  it("every field's own key works as a tag too", () => {
    const all = sheetValues({ customer: "c", projectName: "p", drawingName: "n", drawingNumber: "no", designer: "d", date: "t", revision: "r", note: "m", pdfNamePattern: "" }, null);
    for (const [key, value] of Object.entries(all)) expect(infoValueForTag(key, all, { scale: "", sheet: "", paper: "" })).toBe(value);
  });
  it("validates the pattern", () => {
    expect(validatePdfNamePattern("")).toEqual({ ok: true, value: "{図番}_{図面名}" });
    expect(validatePdfNamePattern(" {顧客}-{案件名} ")).toEqual({ ok: true, value: "{顧客}-{案件名}" });
    expect(validatePdfNamePattern("{社名}").ok).toBe(false);
    expect(validatePdfNamePattern("a\nb").ok).toBe(false);
    // 対になっていない・入れ子の波括弧(Codex の指摘)
    expect(validatePdfNamePattern("{図番").ok).toBe(false);
    expect(validatePdfNamePattern("図番}").ok).toBe(false);
    expect(validatePdfNamePattern("{{図番}}").ok).toBe(false);
  });
  it("today's date", () => {
    expect(todayText(new Date(2026, 0, 5))).toBe("2026/01/05");
  });
});
