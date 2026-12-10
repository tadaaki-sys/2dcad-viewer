// DXF の書き出しでの外部参照(Phase 23a)。書き出す形への直し(バインド・外部参照・非表示)と、書き出した DXF の読み直し。
import { describe, expect, it } from "vitest";
import { createDocument } from "../../../core/model/document";
import type { CadDocument } from "../../../core/model/document";
import { documentFromCadModel } from "../../../core/model/convert";
import { defaultDimensionStyleTable } from "../../../core/dimension/dimensionStyle";
import { defaultTextStyleTable } from "../../../core/text/textStyle";
import type { ProjectContent } from "../../../core/project/projectFormat";
import { factoryLayoutDxf, smallDxf } from "../../../regression/fixtures";
import type { CadEntity, CadInsert, CadReference } from "../../../types/cad";
import { referenceFromDxfBytes } from "../../reference/loadReference";
import { convertDxfBytes, parserEntityRefsOf } from "../convertDxfBytes";
import { buildDxfSource } from "../source";
import { sourceFingerprint } from "../../project/sourceFingerprint";
import { boundLayerName, defaultXrefMode, prepareXrefsForExport, xrefExportWarnings } from "./dxfXrefs";
import { exportDxf } from "./exportDxf";

const bytesOf = (text: string) => new TextEncoder().encode(text);
const reread = (bytes: Uint8Array) => convertDxfBytes(bytes.slice().buffer as ArrayBuffer, { fromDwg: false }).model;
const textOf = (bytes: Uint8Array) => new TextDecoder("utf-8").decode(bytes);

function reference(name: string, dxf: string, fromDwg = false): CadReference {
  const loaded = referenceFromDxfBytes(bytesOf(dxf), `${name}.${fromDwg ? "dwg" : "dxf"}`, false, name);
  return { ...loaded, fromDwg };
}

function placement(id: string, ref: CadReference, x: number, y: number, extra: Partial<CadInsert> = {}): CadEntity {
  return { id, type: "INSERT", layer: "0", color: "#ffffff", block: ref.block, position: { x, y }, rotation: 0, scale: 2, xref: { hidden: false, locked: false }, ...extra } as CadEntity;
}

function drawing(references: CadReference[], entities: CadEntity[], groups: CadDocument["groups"] = []): CadDocument {
  return createDocument({ layers: [{ name: "0", color: "#ffffff", visible: true }], entities, references, groups });
}

function contentOf(document: CadDocument): ProjectContent {
  return { document, styles: { text: defaultTextStyleTable(), dimension: defaultDimensionStyleTable() }, source: null, savedAt: "" };
}

describe("prepareXrefsForExport", () => {
  it("a drawing without references is returned as it is", () => {
    const document = drawing([], []);
    expect(prepareXrefsForExport(document, {}).document).toBe(document);
  });

  it("defaults: DWG references are written as external references, DXF references are bound", () => {
    expect(defaultXrefMode({ fromDwg: true })).toBe("external");
    expect(defaultXrefMode({ fromDwg: false })).toBe("bind");
  });

  it("bind: the placement becomes a block reference; the contents move to the layers name$0$layer; hidden placements and their group members are removed", () => {
    const ref = reference("plan", factoryLayoutDxf());
    const document = drawing([ref], [placement("x1", ref, 10, 20), placement("x2", ref, 0, 0, { xref: { hidden: true, locked: false } }), { id: "l1", type: "LINE", layer: "0", color: "#ffffff", start: { x: 0, y: 0 }, end: { x: 1, y: 1 } } as CadEntity], [
      { name: "G", ids: ["x2", "l1"] },
      { name: "H", ids: ["x2"] },
    ]);
    const prepared = prepareXrefsForExport(document, {});
    const out = prepared.document;
    expect(out.entities.map((e) => e.id)).toEqual(["x1", "l1"]);
    const insert = out.entities[0] as CadInsert;
    expect(insert.xref).toBeUndefined();
    expect(out.blocks.map((block) => block.name)).toEqual(["plan"]);
    expect(insert.block).toBe(out.blocks[0]);
    // 中身は、表示と同じく、色・線種・線の太さを図形自身のものにする(参照したファイルの線種は、図面の線種の表に無いことがあるため)
    expect(ref.block.entities.some((e) => (e.byLayer ?? 0) !== 0)).toBe(true);
    expect(insert.block.entities.every((e) => e.byLayer === undefined)).toBe(true);
    const usedLayers = new Set(ref.block.entities.map((e) => e.layer));
    expect(new Set(insert.block.entities.map((e) => e.layer))).toEqual(new Set([...usedLayers].map((layer) => boundLayerName("plan", layer))));
    for (const layer of usedLayers) expect(out.layers.some((item) => item.name === boundLayerName("plan", layer))).toBe(true);
    expect(out.groups).toEqual([{ name: "G", ids: ["l1"] }]);
    expect(out.references).toEqual([]);
    expect(prepared.external.size).toBe(0);
    expect(prepared.notes.join("\n")).toContain("非表示にした外部参照 1 個");
    // 元の図面は変えない
    expect(document.entities).toHaveLength(3);
    expect(out.indexById.get("l1")).toBe(1);
  });

  it("external: the placement keeps the reference contents; the block is listed with the referenced file name", () => {
    const ref = reference("plan", smallDxf(), true);
    const prepared = prepareXrefsForExport(drawing([ref], [placement("x1", ref, 10, 20)]), {});
    expect(prepared.external.get(ref.block)).toBe("plan.dwg");
    expect((prepared.document.entities[0] as CadInsert).block).toBe(ref.block);
    expect(prepared.document.blocks).toEqual([]);
  });

  it("warnings follow the chosen way of writing (a DXF written as an external reference cannot be read by AutoCAD)", () => {
    const ref = reference("plan", smallDxf());
    const document = drawing([ref], [placement("x1", ref, 0, 0, { xref: { hidden: false, locked: true } })]);
    expect(xrefExportWarnings(document, { plan: "external" }).join("\n")).toContain("AutoCAD は、DXF を外部参照として読めません");
    const bound = xrefExportWarnings(document, {}).join("\n");
    expect(bound).toContain("ブロックとして書き込みます");
    expect(bound).toContain("ロック(1 個)");
  });
});

describe("exportDxf with external references", () => {
  for (const version of ["AC1024", "AC1015"] as const) {
    it(`${version} bind: the contents are written as a block and read back at the placed position (scale 2, moved by (10, 20))`, () => {
      const ref = reference("plan", smallDxf());
      const result = exportDxf({ content: contentOf(drawing([ref], [placement("x1", ref, 10, 20)])), sourceBytes: null, version });
      const model = reread(result.bytes);
      expect(model.entities).toHaveLength(1);
      expect(model.entities[0]).toMatchObject({ type: "LINE", layer: boundLayerName("plan", "0"), start: { x: 10, y: 20 }, end: { x: 210, y: 120 } });
      expect(model.layers.some((layer) => layer.name === boundLayerName("plan", "0"))).toBe(true);
      expect(result.notes.join("\n")).toContain("ブロックとして書き込みました");
    });
  }

  it("external: a block with the external reference flag (70 = 4) and the file name, with no contents; the INSERT points at it", () => {
    const ref = reference("plan", smallDxf(), true);
    const result = exportDxf({ content: contentOf(drawing([ref], [placement("x1", ref, 10, 20)])), sourceBytes: null, version: "AC1024", xrefModes: { plan: "external" } });
    const text = textOf(result.bytes).replace(/\r\n/g, "\n");
    expect(text).toMatch(/\n *0\nBLOCK\n(?:.*\n)*? *2\nplan\n *70\n *4\n(?:.*\n)*? *1\nplan\.dwg\n/);
    expect(text).toMatch(/\n *0\nINSERT\n(?:.*\n)*? *2\nplan\n/);
    // 読み直しても、中身は無い(参照するファイルは読まない)
    expect(reread(result.bytes).entities).toEqual([]);
    expect(result.notes.join("\n")).toContain("plan.dwg");
  });

  it("an imported drawing (patch): a placed reference is added as a new record and the rest is kept", () => {
    // 2010 版の DXF(見本図面を、いちど新しい図面として書き出したもの。見本の DXF は古い版で、書き換えにならないため)
    const base = exportDxf({ content: contentOf(documentFromCadModel(reread(bytesOf(factoryLayoutDxf())))), sourceBytes: null, version: "AC1024" }).bytes;
    const converted = convertDxfBytes(base.slice().buffer as ArrayBuffer, { fromDwg: false });
    const source = buildDxfSource(base, parserEntityRefsOf(converted.raw), converted.origin);
    const imported = documentFromCadModel(converted.model);
    const ref = reference("plan", smallDxf());
    const document = createDocument({ layers: imported.layers, entities: [...imported.entities, placement("x1", ref, 10, 20)], lineTypes: imported.lineTypes, ltScale: imported.ltScale, references: [ref], pointStyle: imported.pointStyle, importStats: imported.importStats });
    const content: ProjectContent = {
      ...contentOf(document),
      source: { fileName: "factory.dxf", byteLength: base.length, fingerprint: sourceFingerprint(converted.model.entities, source, base), fromDwg: false },
    };
    const result = exportDxf({ content, sourceBytes: base, version: "AC1024" });
    expect(result.mode).toBe("patch");
    expect(result.counts.added).toBe(1);
    const model = reread(result.bytes);
    expect(model.entities).toHaveLength(imported.entities.length + 1);
    expect(model.entities.at(-1)).toMatchObject({ type: "LINE", layer: boundLayerName("plan", "0") });
  });
});
