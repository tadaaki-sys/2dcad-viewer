// テンプレートファイル(Phase 28c): 作る・読む・壊れたファイル・大きさの上限
import { describe, expect, it } from "vitest";
import { DocumentSession } from "../../app/document/documentSession";
import { builtinTemplateContent } from "../../app/document/builtinTemplates";
import { setProjectInfo } from "../../app/document/titleBlocks";
import { richContent } from "../../core/project/projectTestData";
import { MAX_TEMPLATE_BYTES } from "../../core/template/templateRules";
import { buildProjectFile, ProjectReadError } from "./projectFile";
import { buildTemplateFile, readTemplateFile } from "./templateFile";

describe("buildTemplateFile / readTemplateFile", () => {
  it("round trips a template: the layers, layouts and styles come back; there are no entities", () => {
    const content = builtinTemplateContent("factory");
    const read = readTemplateFile(buildTemplateFile(content));
    expect(read.droppedEntities).toBe(0);
    expect(read.migratedFrom).toBeNull();
    expect(read.content.document.layers).toEqual(content.document.layers);
    expect(read.content.document.layouts).toEqual(content.document.layouts);
    expect(read.content.document.blocks.map((block) => block.name)).toEqual(content.document.blocks.map((block) => block.name));
    expect(read.content.styles).toEqual(content.styles);
    expect(read.content.source).toBeNull();
  });

  it("registering a drawing leaves no entity, group, machine or customer information in the file", () => {
    const content = builtinTemplateContent("conveyor3view");
    const session = new DocumentSession(content.document);
    expect(setProjectInfo(session, { customer: "テスト顧客", designer: "山田" }).ok).toBe(true);
    const bytes = buildTemplateFile({ ...content, document: session.document });
    const read = readTemplateFile(bytes);
    expect(read.droppedEntities).toBe(0);
    expect(read.content.document.entities).toEqual([]);
    expect(read.content.document.machines).toEqual([]);
    expect(read.content.document.projectInfo.customer).toBe("");
    expect(read.content.document.projectInfo.designer).toBe("");
    // ファイルの中にも、顧客の文字は残らない(ZIP は圧縮されるので、読み戻した JSON で確かめる)
    expect(JSON.stringify(read.content.document.layouts)).not.toContain("テスト顧客");
  });

  it("reading a full project (a .cadproj) drops its entities and reports how many", () => {
    const rich = richContent();
    const bytes = buildProjectFile({ ...rich, source: null }, null).bytes;
    const read = readTemplateFile(bytes);
    expect(read.droppedEntities).toBe(rich.document.entities.length);
    expect(read.content.document.entities).toEqual([]);
    expect(read.content.document.groups).toEqual([]);
    expect(read.content.document.layers).toEqual(rich.document.layers);
  });

  it("refuses bytes that are not a project file, an empty file and a file over the size limit", () => {
    expect(() => readTemplateFile(new Uint8Array([1, 2, 3, 4]))).toThrow(ProjectReadError);
    expect(() => readTemplateFile(new Uint8Array(0))).toThrow(ProjectReadError);
    expect(() => readTemplateFile(new Uint8Array(MAX_TEMPLATE_BYTES + 1))).toThrow(/大きすぎ/);
  });

  it("a damaged file is refused and nothing is returned", () => {
    const bytes = buildTemplateFile(builtinTemplateContent("blank")).slice();
    for (let i = 0; i < bytes.length; i += 7) bytes[i] ^= 0xff;
    expect(() => readTemplateFile(bytes)).toThrow(ProjectReadError);
  });
});
