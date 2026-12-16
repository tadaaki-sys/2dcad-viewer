// 内蔵のテンプレート(Phase 28c): 空白・コンベヤ 3 面図・工場レイアウト
import { describe, expect, it } from "vitest";
import { STANDARD_TITLE_BLOCK_NAME } from "../../core/layout/paperContent";
import { BUILTIN_TEMPLATES } from "../../core/template/templateRules";
import { buildProjectFile, readProjectFile } from "../../io/project/projectFile";
import { builtinTemplateContent, FACTORY_LAYERS } from "./builtinTemplates";
import { DocumentSession } from "./documentSession";

describe("builtinTemplateContent", () => {
  it("blank: only the layer 0, no layouts, no entities", () => {
    const { document, source } = builtinTemplateContent("blank");
    expect(document.layers).toEqual([{ name: "0", color: "#ffffff", visible: true }]);
    expect(document.entities).toEqual([]);
    expect(document.layouts).toEqual([]);
    expect(source).toBeNull();
  });

  it("conveyor3view: an A3 landscape layout with frame, title block and a viewport, and one machine of three views (L=3000, W=600)", () => {
    const { document } = builtinTemplateContent("conveyor3view");
    expect(document.layouts).toHaveLength(1);
    const layout = document.layouts[0];
    expect(layout.paper).toBe("A3");
    expect(layout.orientation).toBe("landscape");
    expect(layout.frame).toEqual({ binding: true });
    expect(layout.titleBlock?.block).toBe(STANDARD_TITLE_BLOCK_NAME);
    expect(layout.viewports).toHaveLength(1);
    expect(document.blocks.some((block) => block.name === STANDARD_TITLE_BLOCK_NAME)).toBe(true);
    expect(document.machines).toHaveLength(1);
    const machine = document.machines[0];
    expect(Object.keys(machine.views).sort()).toEqual(["front", "side", "top"]);
    const inserts = document.entities.filter((entity) => entity.type === "INSERT");
    expect(inserts).toHaveLength(3);
    expect(document.groups).toHaveLength(1);
  });

  it("factory: the factory layers after layer 0 and an A1 landscape layout, no entities", () => {
    const { document } = builtinTemplateContent("factory");
    expect(document.layers.map((layer) => layer.name)).toEqual(["0", ...FACTORY_LAYERS.map((layer) => layer.name)]);
    expect(document.layers.find((layer) => layer.name === "通り芯")?.lineType).toBe("CENTER");
    expect(document.entities).toEqual([]);
    expect(document.layouts).toHaveLength(1);
    expect(document.layouts[0].paper).toBe("A1");
    expect(document.layouts[0].frame).toBeDefined();
    expect(document.layouts[0].titleBlock).toBeDefined();
    expect(document.layouts[0].viewports).toHaveLength(1);
  });

  it("every built-in template is a valid project: it is written, read back and the same again", () => {
    for (const template of BUILTIN_TEMPLATES) {
      const content = builtinTemplateContent(template.id);
      const built = buildProjectFile(content, null);
      const read = readProjectFile(built.bytes);
      expect(read.content.document.layers.map((layer) => layer.name), template.id).toEqual(content.document.layers.map((layer) => layer.name));
      expect(read.content.document.entities.length, template.id).toBe(content.document.entities.length);
      expect(read.content.document.layouts.length, template.id).toBe(content.document.layouts.length);
      expect(read.content.document.machines.length, template.id).toBe(content.document.machines.length);
    }
  });

  it("makes a new document each time (nothing is shared between two drawings)", () => {
    const a = builtinTemplateContent("conveyor3view");
    const b = builtinTemplateContent("conveyor3view");
    expect(a.document).not.toBe(b.document);
    expect(a.document.entities[0]).not.toBe(b.document.entities[0]);
  });

  it("a session on the template starts with an empty history", () => {
    const session = new DocumentSession(builtinTemplateContent("conveyor3view").document);
    expect(session.state.canUndo).toBe(false);
    expect(session.state.canRedo).toBe(false);
  });
});
