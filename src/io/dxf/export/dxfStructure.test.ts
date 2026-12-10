// DXF の構造の読み取り(Phase 22)。新しい図面のひな形で、セクション・表・ヘッダーの値・ハンドルの最大を確かめる
import { describe, expect, it } from "vitest";
import { DEFAULT_DIMENSION_STYLE, dimensionValuesOf } from "../../../core/dimension/dimensionStyle";
import { indexDxf } from "../rawIndex";
import { findSection, findTable, headerValue, scanDxfStructure } from "./dxfStructure";
import { templateDxfBytes } from "./dxfTemplate";

describe("scanDxfStructure (new drawing template)", () => {
  for (const version of ["AC1024", "AC1015"] as const) {
    it(`${version}: sections, tables and header values`, () => {
      const bytes = templateDxfBytes(version, dimensionValuesOf(DEFAULT_DIMENSION_STYLE), "romans.shx");
      expect(indexDxf(bytes).malformed).toBeNull();
      const structure = scanDxfStructure(bytes);
      expect(structure.eol).toBe("\r\n");
      expect(structure.sections.map((s) => s.name)).toEqual(expect.arrayContaining(["HEADER", "TABLES", "BLOCKS", "ENTITIES", "OBJECTS"]));
      for (const name of ["VPORT", "LTYPE", "LAYER", "STYLE", "VIEW", "UCS", "APPID", "DIMSTYLE", "BLOCK_RECORD"]) expect(findTable(structure, name)).toBeDefined();
      expect(headerValue(bytes, structure, "$ACADVER")).toBe(version);
      if (version === "AC1015") expect(headerValue(bytes, structure, "$DWGCODEPAGE")).toBe("ANSI_932");
      // $HANDSEED の値は、ハンドルとして数えない(数えると、何も変えない書き出しでも、ハンドルの始まりが変わる)
      const seed = parseInt(headerValue(bytes, structure, "$HANDSEED") ?? "0", 16);
      expect(structure.maxHandle).toBeGreaterThan(0);
      expect(structure.maxHandle).toBeLessThan(seed);
      expect(structure.eof).not.toBeNull();
      expect(findSection(structure, "ENTITIES")).toBeDefined();
    });
  }
});
