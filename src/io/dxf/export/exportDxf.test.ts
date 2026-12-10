// DXF の書き出し(Phase 22)。新しい図面の書き出し・取り込んだ図面の書き換え(要件 #79〜#81)・版の変換・読み直しの確かめ。
// 図面は、テスト用の架空の図面(projectTestData の richContent)。実図面は real.export.test.ts(手元だけ)
import { describe, expect, it } from "vitest";
import { richContent } from "../../../core/project/projectTestData";
import { createDocument } from "../../../core/model/document";
import { documentFromCadModel } from "../../../core/model/convert";
import { reflectionMatrix, rotationMatrix, transformEntityGeometry, translationMatrix } from "../../../core/geometry/transform";
import { defaultDimensionStyleTable } from "../../../core/dimension/dimensionStyle";
import { defaultTextStyleTable } from "../../../core/text/textStyle";
import type { ProjectContent } from "../../../core/project/projectFormat";
import type { Affine2D, CadEntity } from "../../../types/cad";
import { convertDxfBytes, parserEntityRefsOf } from "../convertDxfBytes";
import { indexDxf } from "../rawIndex";
import { buildDxfSource } from "../source";
import { sourceFingerprint } from "../../project/sourceFingerprint";
import { dxfVersionOf } from "./dxfExportPrecheck";
import { headerValue, scanDxfStructure } from "./dxfStructure";
import { convertDxfVersion, DxfExportVerificationError, exportDxf, stripNewerColorGroups, verifyExport } from "./exportDxf";

/** 新しく描いた図面(テスト用の図面から、取り込みの印を外したもの。破線の線種は、名前・尺度・模様がそろったもの) */
function drawnContent(): ProjectContent {
  const content = richContent();
  const d = content.document;
  const entities = d.entities.map((e): CadEntity => (e.id === "e0" ? ({ ...e, lineDash: { key: "DASHED@4", name: "DASHED", pattern: [50.8, 25.4] } } as CadEntity) : e));
  const document = {
    ...createDocument({ layers: d.layers, entities, lineTypes: d.lineTypes.slice(13), ltScale: d.ltScale, groups: d.groups, blocks: d.blocks, pointStyle: d.pointStyle, importStats: d.importStats }),
    nextNewId: 5,
  };
  return { ...content, document, source: null };
}

/** DXF を、アプリと同じ手順で取り込む */
function importBytes(bytes: Uint8Array): ProjectContent {
  const converted = convertDxfBytes(bytes.slice().buffer as ArrayBuffer, { fromDwg: false });
  const source = buildDxfSource(bytes, parserEntityRefsOf(converted.raw), converted.origin);
  const fingerprint = sourceFingerprint(converted.model.entities, source, bytes);
  return {
    document: documentFromCadModel(converted.model),
    styles: { text: defaultTextStyleTable(), dimension: defaultDimensionStyleTable() },
    source: { fileName: "a.dxf", byteLength: bytes.length, fingerprint, fromDwg: false },
    savedAt: "",
  };
}

/** 取り込んだ図形を、変換で動かす(アプリの移動・回転・鏡像と同じく、元の記録への変換を覚える) */
const transformed = (entity: CadEntity, matrix: Affine2D): CadEntity => ({ ...transformEntityGeometry(entity, matrix), sourceRecord: { id: entity.id, matrix } }) as CadEntity;

const reread = (bytes: Uint8Array) => convertDxfBytes(bytes.slice().buffer as ArrayBuffer, { fromDwg: false }).model;
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((value, i) => value === b[i]);
const textOf = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);
/** 版の文字コードで読む(2010 版は UTF-8、2000 版は Shift_JIS) */
const decodeAs = (bytes: Uint8Array, version: "AC1024" | "AC1015") => new TextDecoder(version === "AC1024" ? "utf-8" : "shift-jis").decode(bytes);

describe("exportDxf: new drawings", () => {
  for (const version of ["AC1024", "AC1015"] as const) {
    it(`${version}: writes every figure, block, dimension block, group and layer, and reads back the same`, () => {
      const content = drawnContent();
      const result = exportDxf({ content, sourceBytes: null, version });
      expect(result.mode).toBe("new");
      expect(dxfVersionOf(result.bytes)).toBe(version);
      expect(indexDxf(result.bytes).malformed).toBeNull();
      const model = reread(result.bytes);
      expect(model.layers.map((layer) => layer.name)).toEqual(expect.arrayContaining(content.document.layers.map((layer) => layer.name)));
      const text = decodeAs(result.bytes, version);
      for (const block of content.document.blocks) expect(text).toContain(`\r\n${block.name}\r\n`);
      // 寸法の図形は、*D ブロックを持つ
      expect(text).toMatch(/\r\n\*D\d+\r\n/);
      // グループは OBJECTS の ACAD_GROUP に入る
      expect(text).toContain("ACAD_GROUP");
      for (const group of content.document.groups) if (!group.name.startsWith("*")) expect(text).toContain(`\r\n${group.name}\r\n`);
      if (version === "AC1015") expect(headerValue(result.bytes, scanDxfStructure(result.bytes), "$DWGCODEPAGE")).toBe("ANSI_932");
    });
  }

  it("writing the same drawing twice gives the same bytes", () => {
    const a = exportDxf({ content: drawnContent(), sourceBytes: null, version: "AC1024" });
    const b = exportDxf({ content: drawnContent(), sourceBytes: null, version: "AC1024" });
    expect(same(a.bytes, b.bytes)).toBe(true);
  });
});

describe("exportDxf: imported drawings (patch)", () => {
  for (const version of ["AC1024", "AC1015"] as const) {
    it(`${version}: #80 unchanged export is byte-identical to the original`, () => {
      const original = exportDxf({ content: drawnContent(), sourceBytes: null, version }).bytes;
      const result = exportDxf({ content: importBytes(original), sourceBytes: original, version });
      expect(result.mode).toBe("patch");
      expect(same(result.bytes, original)).toBe(true);
      expect(result.counts.removed + result.counts.added + result.counts.copied + result.counts.patched + result.counts.transformed + result.counts.regenerated).toBe(0);
    });

    it(`${version}: #79/#81 move, recolor, delete, mirror, rotate, reshape, copy and new text; untouched records keep their bytes`, () => {
      const original = exportDxf({ content: drawnContent(), sourceBytes: null, version }).bytes;
      const content = importBytes(original);
      const entities = content.document.entities;
      const byType = (type: string) => entities.find((entity) => entity.type === type)!;
      const line = byType("LINE");
      const circle = byType("CIRCLE");
      const arc = byType("ARC");
      const point = byType("POINT");
      const ellipse = byType("ELLIPSE");
      const text = byType("TEXT");
      const polyline = byType("LWPOLYLINE");
      const edited: CadEntity[] = [];
      for (const entity of entities) {
        if (entity === arc) continue;
        if (entity === line) edited.push(transformed(entity, translationMatrix(5, 7)));
        else if (entity === circle) edited.push({ ...entity, color: "#123456", byLayer: undefined } as CadEntity);
        else if (entity === ellipse) edited.push(transformed(entity, reflectionMatrix({ x: 0, y: 0 }, { x: 1, y: 1 })!));
        else if (entity === text) edited.push(transformed(entity, rotationMatrix({ x: 0, y: 0 }, 0.3)));
        else if (entity === polyline)
          edited.push({ ...entity, vertices: [{ x: 0, y: 0 }, { x: 9, y: 9 }], sourceRecord: { id: entity.id, matrix: [1, 0, 0, 1, 0, 0], reshaped: true } } as CadEntity);
        else edited.push(entity);
      }
      // 複写(元の図形の記録を写して、新しいハンドルで書く)を先頭に、新しい文字を最後に
      edited.unshift({ ...transformed(point, translationMatrix(1, 1)), id: "n100" } as CadEntity);
      edited.push({ id: "n101", type: "TEXT", layer: "0", color: "#ff8000", position: { x: 3, y: 3 }, text: "新しい文字", height: 2, rotation: 0, horizontalAlign: "left", verticalAlign: "baseline" } as CadEntity);
      const d = content.document;
      const document = createDocument({
        layers: [...d.layers, { name: "NEW", color: "#00ffff", visible: true }],
        entities: edited,
        lineTypes: d.lineTypes,
        ltScale: d.ltScale,
        groups: [{ name: "G1", ids: [edited[1].id, "n101"] }],
        blocks: d.blocks,
        pointStyle: d.pointStyle,
        importStats: d.importStats,
      });
      // 書き出しの中で、読み直して形・属性・数・触らない記録のバイトを確かめる(違えば例外)
      const result = exportDxf({ content: { ...content, document }, sourceBytes: original, version });
      expect(result.mode).toBe("patch");
      expect(result.counts.removed).toBe(1);
      expect(result.counts.copied).toBe(1);
      expect(result.counts.added).toBe(1);
      expect(result.counts.kept).toBeGreaterThan(0);
      // 色だけ = 属性の書き換え、移動・鏡像・回転 = 元の記録への変換、形を変えた折れ線 = 作り直し
      expect(result.counts.patched).toBe(1);
      expect(result.counts.transformed).toBe(3);
      expect(result.counts.regenerated).toBe(1);
      const model = reread(result.bytes);
      expect(model.layers.map((layer) => layer.name)).toContain("NEW");
      expect(textOf(result.bytes)).toContain("\r\nG1\r\n");
      if (version === "AC1015") expect(result.notes.join("\n")).toContain("近い色");
    });

    it(`${version}: converts to the other version (warned in the dialog)`, () => {
      const original = exportDxf({ content: drawnContent(), sourceBytes: null, version }).bytes;
      const other = version === "AC1024" ? "AC1015" : "AC1024";
      const result = exportDxf({ content: importBytes(original), sourceBytes: original, version: other });
      expect(result.mode).toBe("patch");
      expect(result.sourceVersion).toBe(version);
      expect(dxfVersionOf(result.bytes)).toBe(other);
    });
  }

  it("rebuilds old-version sources and sources that no longer match, with a note", () => {
    const original = exportDxf({ content: drawnContent(), sourceBytes: null, version: "AC1024" }).bytes;
    const content = importBytes(original);
    const old = new TextEncoder().encode(textOf(original).replace("AC1024", "AC1009"));
    const rebuilt = exportDxf({ content, sourceBytes: old, version: "AC1024" });
    expect(rebuilt.mode).toBe("rebuild");
    expect(rebuilt.notes.join("\n")).toContain("2000 より古い");
    const mismatch = exportDxf({ content: { ...content, source: { ...content.source!, fingerprint: "0:00000000" } }, sourceBytes: original, version: "AC1024" });
    expect(mismatch.mode).toBe("rebuild");
    expect(mismatch.notes.join("\n")).toContain("違う図形");
    const missing = exportDxf({ content, sourceBytes: null, version: "AC1024" });
    expect(missing.mode).toBe("rebuild");
  });
});

describe("exportDxf: Codex review fixes", () => {
  it("2010 → 2000 removes true color / transparency groups (420〜449) from tables, blocks and entities, and the result is verified", () => {
    const content = drawnContent();
    const entities = content.document.entities.map((entity, i): CadEntity => (i === 0 ? ({ ...entity, color: "#123456", byLayer: undefined } as CadEntity) : entity));
    const layers = content.document.layers.map((layer, i) => (i === 0 ? { ...layer, color: "#654321" } : layer));
    const drawn = { ...content, document: { ...content.document, entities, layers } };
    const original = exportDxf({ content: drawn, sourceBytes: null, version: "AC1024" }).bytes;
    expect(textOf(original)).toMatch(/\r\n420\r\n/);
    const result = exportDxf({ content: importBytes(original), sourceBytes: original, version: "AC1015" });
    expect(textOf(result.bytes)).not.toMatch(/\r\n4[234]\d\r\n/);
    expect(result.notes.join("\n")).toContain("true color");
  });

  it("2010 → 2000 accepts the color number that the original file chose for a true color (another program's nearest color)", () => {
    const content = drawnContent();
    const entities = content.document.entities.map((entity, i): CadEntity => (i === 0 ? ({ ...entity, color: "#123456", byLayer: undefined } as CadEntity) : entity));
    const original = exportDxf({ content: { ...content, document: { ...content.document, entities } }, sourceBytes: null, version: "AC1024" }).bytes;
    // 別のソフトが書いたように、true color(420)はそのままで、色番号(62)を 5 にする
    const match = /\r\n 62\r\n(\d+)\r\n420\r\n1193046\r\n/.exec(textOf(original));
    expect(match).not.toBeNull();
    const start = match!.index + "\r\n 62\r\n".length;
    const source = new Uint8Array([...original.subarray(0, start), ...new TextEncoder().encode("5"), ...original.subarray(start + match![1].length)]);
    const result = exportDxf({ content: importBytes(source), sourceBytes: source, version: "AC1015" });
    expect(reread(result.bytes).entities.some((entity) => entity.color.toLowerCase() === "#0000ff")).toBe(true);
  });

  it("stripNewerColorGroups keeps OBJECTS and the rest of the lines as they were", () => {
    const text = ["0", "SECTION", "2", "ENTITIES", "0", "LINE", "62", "5", "420", "1193046", "440", "33554432", "0", "ENDSEC", "0", "SECTION", "2", "OBJECTS", "0", "X", "420", "1", "0", "ENDSEC", "0", "EOF", ""].join("\r\n");
    const stripped = stripNewerColorGroups(text);
    expect(stripped.count).toBe(2);
    expect(stripped.text).toBe(["0", "SECTION", "2", "ENTITIES", "0", "LINE", "62", "5", "0", "ENDSEC", "0", "SECTION", "2", "OBJECTS", "0", "X", "420", "1", "0", "ENDSEC", "0", "EOF", ""].join("\r\n"));
  });

  it("refuses when the mode differs from the one shown in the dialog", () => {
    expect(() => exportDxf({ content: drawnContent(), sourceBytes: null, version: "AC1024", expectedMode: "patch" })).toThrow("書き出しの画面で示した書き方");
    expect(() => exportDxf({ content: drawnContent(), sourceBytes: null, version: "AC1024", expectedMode: "new" })).not.toThrow();
  });
});

describe("verifyExport", () => {
  const prepare = () => {
    const content = drawnContent();
    const bytes = exportDxf({ content, sourceBytes: null, version: "AC1024" }).bytes;
    const entities = reread(bytes).entities;
    return { content, bytes, expected: entities.map((entity) => ({ entity, mode: "shape" as const, what: entity.type })) };
  };
  const verify = (params: Partial<Parameters<typeof verifyExport>[0]> & Pick<Parameters<typeof verifyExport>[0], "bytes" | "content" | "expected">) =>
    verifyExport({ fromDwg: false, keptRecords: [], checkKeptBytes: true, versionNumber: 1024, ...params });

  it("passes for what was written", () => {
    const { content, bytes, expected } = prepare();
    expect(() => verify({ content, bytes, expected })).not.toThrow();
  });

  it("refuses a different count, a moved figure, a changed kept record and a different layer", () => {
    const { content, bytes, expected } = prepare();
    expect(() => verify({ content, bytes, expected: expected.slice(1) })).toThrow(DxfExportVerificationError);
    // 最後の図形だけが多い(並びの比べでは見つからず、数で見つかる)
    expect(() => verify({ content, bytes, expected: expected.slice(0, -1) })).toThrow(/図形の数が違いました/);
    const moved = expected.map((item, i) => (i === 0 ? { ...item, entity: transformEntityGeometry(item.entity, translationMatrix(1, 0)) } : item));
    expect(() => verify({ content, bytes, expected: moved })).toThrow(/1 番目の図形/);
    expect(() => verify({ content, bytes, expected, keptRecords: [{ handle: 0x7fffffff, bytes: new Uint8Array([1]) }] })).toThrow(/元のまま残すはずの記録/);
    const layers = content.document.layers.map((layer, i) => (i === 0 ? { ...layer, color: "#010203" } : layer));
    expect(() => verify({ content: { ...content, document: { ...content.document, layers } }, bytes, expected })).toThrow(/レイヤー/);
  });

  it("refuses a group member that points at nothing (not visible to the re-read), unless the original already had it", () => {
    const { content, bytes, expected } = prepare();
    const text = textOf(bytes);
    const marker = "\r\n340\r\n";
    const member = text.indexOf(marker, text.indexOf("\r\n  0\r\nGROUP\r\n"));
    expect(member).toBeGreaterThan(0);
    const valueStart = member + marker.length;
    const valueEnd = text.indexOf("\r\n", valueStart);
    // 1 バイト = 1 文字で読んだので、文字の位置 = バイトの位置。バイト列のまま差し替える
    const broken = new Uint8Array([...bytes.subarray(0, valueStart), ...new TextEncoder().encode("FFFFF"), ...bytes.subarray(valueEnd)]);
    expect(() => verify({ content, bytes: broken, expected })).toThrow(/参照の先が見つかりませんでした/);
    expect(() => verify({ content, bytes: broken, expected, baseBytes: broken })).not.toThrow();
  });
});

describe("convertDxfVersion", () => {
  it("rewrites $ACADVER and adds $DWGCODEPAGE ANSI_932 for 2000", () => {
    const source = new TextEncoder().encode("  0\r\nSECTION\r\n  2\r\nHEADER\r\n  9\r\n$ACADVER\r\n  1\r\nAC1024\r\n  0\r\nENDSEC\r\n  0\r\nEOF\r\n");
    const converted = convertDxfVersion(source, "utf-8", "AC1015").bytes;
    expect(textOf(converted)).toBe("  0\r\nSECTION\r\n  2\r\nHEADER\r\n  9\r\n$ACADVER\r\n  1\r\nAC1015\r\n  9\r\n$DWGCODEPAGE\r\n  3\r\nANSI_932\r\n  0\r\nENDSEC\r\n  0\r\nEOF\r\n");
    expect(() => convertDxfVersion(new TextEncoder().encode("  0\r\nEOF\r\n"), "utf-8", "AC1015")).toThrow("$ACADVER");
  });
});
