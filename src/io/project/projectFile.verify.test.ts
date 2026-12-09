// 保存の確かめ(Phase 21・要件 #75): まとめたバイト列を読み戻した結果が元と違えば、書かない。
// 正しく動く ZIP では起きないので、解く処理だけを差し替えて、読み戻しの食い違いを起こす
import { afterEach, describe, expect, it, vi } from "vitest";
import { richContent } from "../../core/project/projectTestData";
import type { ProjectContent } from "../../core/project/projectFormat";
import { buildProjectFile, normalizeProjectContent, ProjectSaveError } from "./projectFile";

const tamper = vi.hoisted(() => ({
  json: null as null | ((text: string) => string),
  source: null as null | ((source: Uint8Array | null) => Uint8Array | null),
  parsed: null as null | ((content: ProjectContent) => ProjectContent),
}));

vi.mock("../../core/project/projectFormat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../core/project/projectFormat")>();
  return {
    ...actual,
    parseProject: (raw: unknown) => {
      const content = actual.parseProject(raw);
      return tamper.parsed === null ? content : tamper.parsed(content);
    },
  };
});

vi.mock("./projectPackage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./projectPackage")>();
  return {
    ...actual,
    unpackProject: (bytes: Uint8Array) => {
      const unpacked = actual.unpackProject(bytes);
      return {
        projectJson: tamper.json === null ? unpacked.projectJson : tamper.json(unpacked.projectJson),
        source: tamper.source === null ? unpacked.source : tamper.source(unpacked.source),
      };
    },
  };
});

const SOURCE = new Uint8Array([0x30, 0x0a, 0x45, 0x4f]);

afterEach(() => {
  tamper.json = null;
  tamper.source = null;
  tamper.parsed = null;
});

describe("a save whose bytes do not read back to the same content is refused", () => {
  it("the untouched round trip passes (the stand-in unpacks normally)", () => {
    expect(() => buildProjectFile(richContent(), SOURCE)).not.toThrow();
  });

  it("project.json reads back as a different (still valid) drawing", () => {
    tamper.json = (text) => {
      const json = JSON.parse(text);
      json.model.ltScale = 3;
      return JSON.stringify(json);
    };
    expect(() => buildProjectFile(richContent(), SOURCE)).toThrow(ProjectSaveError);
    expect(() => buildProjectFile(richContent(), SOURCE)).toThrow("元と違う内容になりました");
  });

  it("the original DXF reads back with other bytes of the same size", () => {
    tamper.source = () => new Uint8Array([0x31, 0x0a, 0x45, 0x4f]);
    expect(() => buildProjectFile(richContent(), SOURCE)).toThrow(ProjectSaveError);
    expect(() => buildProjectFile(richContent(), SOURCE)).toThrow("元の DXF を読み戻すと");
  });

  it("an automatic backup (the DXF is kept outside) does not compare the DXF", () => {
    tamper.source = () => new Uint8Array([0x31, 0x0a, 0x45, 0x4f]);
    expect(() => buildProjectFile(richContent(), null, { embedSource: false })).not.toThrow();
  });
});

describe("normalizing for the save must not change the skeleton of the drawing", () => {
  it("a reading that would drop a figure is found, and nothing is saved", () => {
    tamper.parsed = (content) => ({ ...content, document: { ...content.document, entities: content.document.entities.slice(0, -1) } });
    expect(() => normalizeProjectContent(richContent())).toThrow(ProjectSaveError);
    expect(() => buildProjectFile(richContent(), new Uint8Array([0x30, 0x0a, 0x45, 0x4f]))).toThrow("図面が変わってしまいます");
  });
});
