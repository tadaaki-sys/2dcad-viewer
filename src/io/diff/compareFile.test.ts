import { describe, expect, it } from "vitest";
import { normalizeDimensionStyleTable } from "../../core/dimension/dimensionStyle";
import { compareDrawings } from "../../core/diff/drawingDiff";
import { createDocument } from "../../core/model";
import type { ProjectContent } from "../../core/project/projectFormat";
import { normalizeTextStyleTable } from "../../core/text/textStyle";
import type { CadEntity } from "../../types/cad";
import { buildProjectFile } from "../project/projectFile";
import { CompareFileError, readCompareFile } from "./compareFile";

const bufferOf = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer as ArrayBuffer;

const DXF = ["0", "SECTION", "2", "ENTITIES", "0", "LINE", "8", "0", "10", "0", "20", "0", "11", "10", "21", "0", "0", "CIRCLE", "8", "0", "10", "5", "20", "5", "40", "3", "0", "ENDSEC", "0", "EOF", ""].join("\n");

describe("readCompareFile", () => {
  it("DXF を読み、図形にする", async () => {
    const read = await readCompareFile(bufferOf(new TextEncoder().encode(DXF)));
    expect(read.kind).toBe("dxf");
    expect(read.entities.map((entity) => entity.type)).toEqual(["LINE", "CIRCLE"]);
  });

  it("プロジェクトを読み、保存した図形を使う(元の DXF は読まない)。同じ図面なら差分なし", async () => {
    const entities: CadEntity[] = [
      { id: "n1", type: "LINE", layer: "0", color: "#ffffff", start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
      { id: "n2", type: "CIRCLE", layer: "0", color: "#ffffff", center: { x: 5, y: 5 }, radius: 3 },
    ];
    const document = createDocument({ entities, layers: [{ name: "0", color: "#ffffff", visible: true }] });
    const content: ProjectContent = { document, styles: { text: normalizeTextStyleTable(undefined), dimension: normalizeDimensionStyleTable(undefined) }, source: null, savedAt: "" };
    const read = await readCompareFile(bufferOf(buildProjectFile(content, null).bytes));
    expect(read.kind).toBe("project");
    expect(read.entities.map((entity) => entity.id)).toEqual(["n1", "n2"]);
    const diff = compareDrawings(read.entities, document.entities);
    expect(diff.items).toEqual([]);
    expect(diff.unchanged).toBe(2);
  });

  it("壊れたプロジェクトは、理由の付いた Error", async () => {
    const broken = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
    await expect(readCompareFile(bufferOf(broken))).rejects.toThrow();
    expect(new CompareFileError("x")).toBeInstanceOf(Error);
  });
});
