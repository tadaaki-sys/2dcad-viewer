// テンプレートの規則(Phase 28c): 名前の決まり・登録する中身(図形・案件情報などを外す)
import { describe, expect, it } from "vitest";
import { DocumentSession } from "../../app/document/documentSession";
import { builtinTemplateContent } from "../../app/document/builtinTemplates";
import { setProjectInfo, setSheetInfo } from "../../app/document/titleBlocks";
import { richContent } from "../project/projectTestData";
import { BUILTIN_TEMPLATES, isTemplateFileName, MAX_TEMPLATE_BYTES, MAX_TEMPLATE_NAME_LENGTH, templateSizeProblem, templateContentOf, templateFileName, templateNameFromFile, validateTemplateName } from "./templateRules";

describe("validateTemplateName", () => {
  it("trims and accepts an ordinary name", () => {
    expect(validateTemplateName("  自社標準 A3  ", [])).toEqual({ ok: true, value: "自社標準 A3" });
  });

  it("refuses an empty name, a too-long name, control characters and forbidden characters", () => {
    expect(validateTemplateName("   ", [])).toMatchObject({ ok: false });
    expect(validateTemplateName("あ".repeat(MAX_TEMPLATE_NAME_LENGTH + 1), [])).toMatchObject({ ok: false });
    expect(validateTemplateName("a".repeat(MAX_TEMPLATE_NAME_LENGTH), [])).toMatchObject({ ok: true });
    expect(validateTemplateName("a\u0007b", [])).toMatchObject({ ok: false });
    for (const bad of ["a/b", "a\\b", "a:b", "a*b", "a?b", "a|b", 'a"b', "a<b", "a>b", "a=b", "a;b", "a`b"]) {
      expect(validateTemplateName(bad, []), bad).toMatchObject({ ok: false });
    }
  });

  it("refuses the built-in names and a name that exists (case-insensitive), unless it is the one being renamed", () => {
    for (const builtin of BUILTIN_TEMPLATES) expect(validateTemplateName(builtin.name, []), builtin.name).toMatchObject({ ok: false });
    expect(validateTemplateName("abc", ["ABC"])).toMatchObject({ ok: false });
    expect(validateTemplateName("abc", ["ABC"], "ABC")).toEqual({ ok: true, value: "abc" });
    expect(validateTemplateName("abc", ["ABC", "xyz"], "xyz")).toMatchObject({ ok: false });
  });
});

describe("file names", () => {
  it("adds and removes the .cadtmpl extension (case-insensitive)", () => {
    expect(templateFileName("標準")).toBe("標準.cadtmpl");
    expect(isTemplateFileName("A.CADTMPL")).toBe(true);
    expect(isTemplateFileName("A.cadproj")).toBe(false);
    expect(templateNameFromFile("標準.cadtmpl")).toBe("標準");
    expect(templateNameFromFile("案件.cadproj")).toBe("案件.cadproj");
  });
});

describe("templateSizeProblem", () => {
  it("accepts up to the limit and refuses over it (the file is not read into memory)", () => {
    expect(templateSizeProblem(0)).toBeNull();
    expect(templateSizeProblem(MAX_TEMPLATE_BYTES)).toBeNull();
    expect(templateSizeProblem(MAX_TEMPLATE_BYTES + 1)).toContain("大きすぎ");
  });
});

describe("templateContentOf", () => {
  it("drops the values of title block attributes that are filled from the project information, and keeps the others", () => {
    const content = builtinTemplateContent("conveyor3view");
    const layout = content.document.layouts[0];
    const withValues = { ...layout, titleBlock: { ...layout.titleBlock!, attributes: { CUSTOMER: "テスト顧客", 顧客: "テスト顧客", COMPANY: "自社名" } } };
    const source = { ...content, document: { ...content.document, layouts: [withValues] } };
    const kept = templateContentOf(source).document.layouts[0].titleBlock?.attributes;
    expect(kept).toEqual({ COMPANY: "自社名" });
    const onlyLinked = { ...layout, titleBlock: { ...layout.titleBlock!, attributes: { DESIGNER: "山田" } } };
    const none = templateContentOf({ ...content, document: { ...content.document, layouts: [onlyLinked] } }).document.layouts[0].titleBlock;
    expect(none).toBeDefined();
    expect(none?.attributes).toBeUndefined();
  });

  it("drops entities, groups, machines, references, the source and the project information, and keeps the rest", () => {
    const content = builtinTemplateContent("conveyor3view");
    const session = new DocumentSession(content.document);
    expect(setProjectInfo(session, { customer: "テスト顧客", projectName: "案件X", pdfNamePattern: "{案件名}_{図番}" }).ok).toBe(true);
    const layoutName = session.document.layouts[0].name;
    expect(setSheetInfo(session, layoutName, "drawingNumber", "A-001").ok).toBe(true);
    const full = { ...content, document: session.document, source: { fileName: "客先.dxf", byteLength: 1, fingerprint: "1:abcd", fromDwg: false } };
    expect(full.document.entities.length).toBeGreaterThan(0);
    expect(full.document.machines.length).toBe(1);
    expect(full.document.groups.length).toBeGreaterThan(0);

    const template = templateContentOf(full);
    const document = template.document;
    expect(document.entities).toEqual([]);
    expect(document.groups).toEqual([]);
    expect(document.machines).toEqual([]);
    expect(document.references).toEqual([]);
    expect(template.source).toBeNull();
    expect(document.projectInfo.customer).toBe("");
    expect(document.projectInfo.projectName).toBe("");
    expect(document.projectInfo.pdfNamePattern).toBe("{案件名}_{図番}");
    expect(document.layouts).toHaveLength(1);
    expect(document.layouts[0].sheetInfo).toBeUndefined();
    expect(document.layouts[0].frame).toBeDefined();
    expect(document.layouts[0].titleBlock).toBeDefined();
    expect(document.layouts[0].viewports).toHaveLength(1);
    expect(document.blocks.map((block) => block.name)).toEqual(full.document.blocks.map((block) => block.name));
    expect(document.layers.map((layer) => layer.name)).toEqual(full.document.layers.map((layer) => layer.name));
    expect(template.styles).toBe(full.styles);
    // 元は変えない
    expect(full.document.entities.length).toBeGreaterThan(0);
    expect(full.document.projectInfo.customer).toBe("テスト顧客");
    expect(full.document.layouts[0].sheetInfo?.drawingNumber).toBe("A-001");
  });

  it("keeps the layers, line types, print styles and the point style of a rich drawing", () => {
    const rich = richContent();
    const template = templateContentOf(rich);
    expect(template.document.layers).toEqual(rich.document.layers);
    expect(template.document.lineTypes).toEqual(rich.document.lineTypes);
    expect(template.document.ltScale).toBe(rich.document.ltScale);
    expect(template.document.pointStyle).toEqual(rich.document.pointStyle);
    expect(template.document.blocks).toEqual(rich.document.blocks);
    expect(template.document.entities).toEqual([]);
    expect(template.document.groups).toEqual([]);
    expect(template.document.importStats).toBeNull();
  });
});
