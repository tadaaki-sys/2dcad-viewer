// プロジェクトファイルを開く(Phase 21): 埋め込んだ元の DXF を読み直して、取り込んだ図形を元データと対応づけ直す
import { describe, expect, it } from "vitest";
import { addEntitiesChangeSet } from "../../core/history";
import { applyChangeSet } from "../../core/history/apply";
import { documentFromCadModel } from "../../core/model";
import { defaultDimensionStyleTable } from "../../core/dimension/dimensionStyle";
import { defaultTextStyleTable } from "../../core/text/textStyle";
import { sourceFingerprint } from "./sourceFingerprint";
import type { ProjectContent } from "../../core/project/projectFormat";
import { richContent } from "../../core/project/projectTestData";
import { factoryLayoutDxf } from "../../regression/fixtures";
import { openDxf } from "../dxf/testHelpers";
import { MAPPING_CHANGED_REASON, MAPPING_FAILED_REASON, openProjectBytes } from "./openProject";
import { buildProjectFile } from "./projectFile";

function importedContent(fingerprint?: string): { content: ProjectContent; bytes: Uint8Array; modelIds: string[] } {
  const opened = openDxf(factoryLayoutDxf());
  let document = documentFromCadModel(opened.model);
  // 取り込んだ図面に、新しく描いた図形を1つ足して保存する
  const applied = applyChangeSet(document, addEntitiesChangeSet(document, [{ id: "n0", type: "CIRCLE", layer: "0", color: "#ffffff", center: { x: 0, y: 0 }, radius: 1 }], "円"));
  if (!applied.ok) throw new Error(applied.error);
  document = applied.document;
  const content: ProjectContent = {
    document,
    styles: { text: defaultTextStyleTable(), dimension: defaultDimensionStyleTable() },
    source: { fileName: "factory.dxf", byteLength: opened.bytes.byteLength, fingerprint: fingerprint ?? sourceFingerprint(opened.model.entities, opened.source, opened.bytes), fromDwg: false },
    savedAt: "2026-12-08T09:00:00.000Z",
  };
  return { content, bytes: opened.bytes, modelIds: opened.model.entities.map((entity) => entity.id) };
}

describe("opening a project made from an imported drawing", () => {
  it("re-reads the embedded DXF and links the imported figures again (same ids, same classification as opening the DXF)", () => {
    const { content, bytes, modelIds } = importedContent();
    const opened = openProjectBytes(buildProjectFile(content, bytes).bytes);
    expect(opened.mappingIssue).toBeNull();
    expect(opened.importedIds).toEqual(modelIds);
    expect(opened.source).not.toBeNull();
    expect(opened.source?.classification).not.toBeNull();
    expect(opened.sourceBytes).toEqual(bytes);
    // 自分だけのバッファ(ワーカーから、コピーせずに渡せる)
    expect(opened.sourceBytes?.byteLength).toBe(opened.sourceBytes?.buffer.byteLength);
    expect(opened.content.document.entities.at(-1)?.id).toBe("n0");
    expect(opened.migratedFrom).toBeNull();
  });

  it("when the embedded DXF reads into different figures, the imported figures are not linked (read only); the DXF is still kept for saving again", () => {
    const { content, bytes } = importedContent("1:0000000000000000");
    const opened = openProjectBytes(buildProjectFile(content, bytes).bytes);
    expect(opened.mappingIssue).toBe(MAPPING_CHANGED_REASON);
    expect(opened.importedIds).toBeNull();
    expect(opened.source).toBeNull();
    expect(opened.sourceBytes).toEqual(bytes);
  });

  it("when the embedded DXF cannot be read, it opens anyway with the reason (the figures are in project.json)", () => {
    const garbage = new TextEncoder().encode("not a dxf");
    const { content } = importedContent();
    const opened = openProjectBytes(buildProjectFile({ ...content, source: { ...content.source!, byteLength: garbage.byteLength } }, garbage).bytes);
    expect([MAPPING_FAILED_REASON, MAPPING_CHANGED_REASON]).toContain(opened.mappingIssue);
    expect(opened.importedIds).toBeNull();
    expect(opened.content.document.entities.length).toBe(content.document.entities.length);
  });

  it("an automatic backup gets the DXF from outside the ZIP", () => {
    const { content, bytes, modelIds } = importedContent();
    const built = buildProjectFile(content, null, { embedSource: false });
    expect(openProjectBytes(built.bytes, { externalSource: bytes }).importedIds).toEqual(modelIds);
  });

  it("a DXF given as a view into a larger buffer is copied first (only its own bytes are read and handed on)", () => {
    const { content, bytes, modelIds } = importedContent();
    const built = buildProjectFile(content, null, { embedSource: false });
    const padded = new Uint8Array(bytes.byteLength + 8);
    padded.fill(0x41);
    padded.set(bytes, 4);
    const opened = openProjectBytes(built.bytes, { externalSource: padded.subarray(4, 4 + bytes.byteLength) });
    expect(opened.mappingIssue).toBeNull();
    expect(opened.importedIds).toEqual(modelIds);
    expect(opened.sourceBytes?.buffer.byteLength).toBe(bytes.byteLength);
  });
});

describe("opening a project that was not imported", () => {
  it("has no source and nothing to link", () => {
    const content = { ...richContent(), source: null };
    const opened = openProjectBytes(buildProjectFile(content, null).bytes);
    expect(opened).toMatchObject({ source: null, sourceBytes: null, importedIds: null, mappingIssue: null, migratedFrom: null });
    expect(opened.content.document.entities).toHaveLength(12);
  });
});
