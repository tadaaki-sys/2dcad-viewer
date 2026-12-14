// ファイル名の候補(Phase 25): 使えない文字・Windows の予約名・末尾のピリオド
import { describe, expect, it } from "vitest";
import { pdfFileNameFor } from "./projectFileAccess";

describe("pdfFileNameFor", () => {
  it("図面名_用紙名.pdf。用紙が複数なら 図面名.pdf", () => {
    expect(pdfFileNameFor("工場.dwg", "1階")).toBe("工場_1階.pdf");
    expect(pdfFileNameFor("工場.cadproj", null)).toBe("工場.pdf");
    expect(pdfFileNameFor("a/b:c.dxf", "x*y")).toBe("a_b_c_x_y.pdf");
  });
  it("Windows で使えない名前・末尾のピリオドと空白を避ける", () => {
    expect(pdfFileNameFor("CON.dxf", null)).toBe("_CON.pdf");
    expect(pdfFileNameFor("nul", null)).toBe("_nul.pdf");
    expect(pdfFileNameFor("図面..", null)).toBe("図面.pdf");
    expect(pdfFileNameFor("...", null)).toBe("図面.pdf");
    expect(pdfFileNameFor("console", null)).toBe("console.pdf");
  });
});
