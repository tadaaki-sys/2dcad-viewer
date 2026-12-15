// DXF の書き出しでの、パラメトリックなブロック(Phase 27): 寸法ごとのふつうのブロックへの直しと、書き出した DXF の読み直し
import { describe, expect, it } from "vitest";
import { createStandardConveyor } from "../../../core/block/standardConveyor";
import { expandInsert, flattenEntities } from "../../../core/block/blockGeometry";
import { defaultDimensionStyleTable } from "../../../core/dimension/dimensionStyle";
import { createDocument } from "../../../core/model/document";
import type { CadDocument } from "../../../core/model/document";
import type { ProjectContent } from "../../../core/project/projectFormat";
import { computeAllEntityBounds, unionOfEntityBounds } from "../../../core/spatial/entityBounds";
import { defaultTextStyleTable } from "../../../core/text/textStyle";
import type { CadBlock, CadEntity, CadInsert } from "../../../types/cad";
import { convertDxfBytes } from "../convertDxfBytes";
import { parametricExportWarnings, prepareParametricForExport } from "./dxfParametric";
import { exportDxf } from "./exportDxf";

const reread = (bytes: Uint8Array) => convertDxfBytes(bytes.slice().buffer as ArrayBuffer, { fromDwg: false }).model;

const insertOf = (id: string, block: CadBlock, x: number, parameters?: Record<string, number>): CadInsert => ({
  id,
  type: "INSERT",
  layer: "0",
  color: "#ffffff",
  block,
  position: { x, y: 0 },
  rotation: 0,
  scale: 1,
  ...(parameters === undefined ? {} : { parameters }),
});

function drawing(blocks: CadBlock[], entities: CadEntity[]): CadDocument {
  return createDocument({ layers: [{ name: "0", color: "#ffffff", visible: true }], entities, blocks });
}

const contentOf = (document: CadDocument): ProjectContent => ({ document, styles: { text: defaultTextStyleTable(), dimension: defaultDimensionStyleTable() }, source: null, savedAt: "" });

describe("prepareParametricForExport", () => {
  it("a drawing without parametric blocks is returned as it is", () => {
    const document = drawing([], []);
    expect(prepareParametricForExport(document).document).toBe(document);
    expect(parametricExportWarnings(document)).toEqual([]);
  });

  it("each size becomes one plain block named name$L…W…; the same size shares it; the drawn size uses the base block", () => {
    const conveyor = createStandardConveyor();
    const document = drawing([conveyor], [insertOf("a", conveyor, 0, { L: 5000, W: 800 }), insertOf("b", conveyor, 10000, { L: 5000, W: 800 }), insertOf("c", conveyor, 20000), insertOf("d", conveyor, 30000, { L: 1234.5 })]);
    const { document: out, notes } = prepareParametricForExport(document);
    expect(out.blocks.map((block) => block.name)).toEqual(["コンベヤ_標準", "コンベヤ_標準$L5000W800", "コンベヤ_標準$L1234_5W600"]);
    expect(out.blocks.every((block) => block.parametric === undefined)).toBe(true);
    const [a, b, c, d] = out.entities as CadInsert[];
    expect(a.block).toBe(b.block);
    expect(a.block.name).toBe("コンベヤ_標準$L5000W800");
    expect(c.block).toBe(out.blocks[0]);
    expect(d.block.name).toBe("コンベヤ_標準$L1234_5W600");
    expect(out.entities.every((entity) => (entity as CadInsert).parameters === undefined)).toBe(true);
    // 形は、図面の表示と同じ
    const shown = unionOfEntityBounds(computeAllEntityBounds(flattenEntities([document.entities[0]])));
    const written = unionOfEntityBounds(computeAllEntityBounds(flattenEntities([a])));
    expect(written).toEqual(shown);
    // 図面のデータは変えない
    expect((document.entities[0] as CadInsert).parameters).toEqual({ L: 5000, W: 800 });
    expect(document.blocks[0].parametric).toBeDefined();
    expect(notes.join("\n")).toContain("2 個");
    expect(parametricExportWarnings(document)[0]).toContain("4 個");
  });

  it("sizes that differ only below the name's precision still get separate blocks (the key is the exact values)", () => {
    const conveyor = createStandardConveyor();
    const document = drawing([conveyor], [insertOf("a", conveyor, 0, { L: 5000.0001 }), insertOf("b", conveyor, 10000, { L: 5000.0002 })]);
    const out = prepareParametricForExport(document).document;
    const [a, b] = out.entities as CadInsert[];
    expect(a.block).not.toBe(b.block);
    expect(new Set(out.blocks.map((block) => block.name.toUpperCase())).size).toBe(out.blocks.length);
  });

  it("a taken name gets a number; nested parametric references inside a block are converted too", () => {
    const conveyor = createStandardConveyor();
    const taken: CadBlock = { name: "コンベヤ_標準$L5000W600", basePoint: { x: 0, y: 0 }, entities: [] };
    const line: CadBlock = { name: "LINE2", basePoint: { x: 0, y: 0 }, entities: [insertOf("n1", conveyor, 0, { L: 5000 }), insertOf("n2", conveyor, 0, { L: 5000 })] };
    const document = drawing([conveyor, taken, line], [insertOf("p", line, 0)]);
    const out = prepareParametricForExport(document).document;
    const nested = out.blocks.find((block) => block.name === "LINE2")!;
    const [n1, n2] = nested.entities as CadInsert[];
    expect(n1.block.name).toBe("コンベヤ_標準$L5000W600_1");
    expect(n2.block).toBe(n1.block);
    expect((out.entities[0] as CadInsert).block).toBe(nested);
    expect(expandInsert(out.entities[0] as CadInsert)).toHaveLength(2);
  });
});

describe("exportDxf with a parametric block", () => {
  it("the written DXF reads back with the stretched shape (verification passes)", () => {
    const conveyor = createStandardConveyor();
    const document = drawing([conveyor], [insertOf("a", conveyor, 0, { L: 5000, W: 800 })]);
    const result = exportDxf({ content: contentOf(document), sourceBytes: null, version: "AC1024" });
    const model = reread(result.bytes);
    const bounds = unionOfEntityBounds(computeAllEntityBounds(model.entities))!;
    const frames = unionOfEntityBounds(computeAllEntityBounds(flattenEntities([document.entities[0]])))!;
    expect(bounds.max.x).toBeCloseTo(frames.max.x, 6);
    expect(bounds.min.y).toBeCloseTo(frames.min.y, 6);
    expect(result.notes.join("\n")).toContain("コンベヤ_標準$L5000W800");
  });
});
