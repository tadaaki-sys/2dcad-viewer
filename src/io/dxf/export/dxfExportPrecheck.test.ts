// DXF の書き出しの前の注意(Phase 22)
import { describe, expect, it } from "vitest";
import { dxfVersionOf, newerRecordTypes, precheckDxfExport } from "./dxfExportPrecheck";
import type { DxfExportPrecheckInput } from "./dxfExportPrecheck";

const dxf = (version: string | null) =>
  new TextEncoder().encode(["0", "SECTION", "2", "HEADER", ...(version === null ? [] : ["9", "$ACADVER", "1", version]), "0", "ENDSEC", "0", "EOF"].join("\r\n"));
const base: DxfExportPrecheckInput = { imported: true, sourceBytes: dxf("AC1024"), fromDwg: false, mapped: true, typeNames: [], groupCount: 0, unsupportedCount: 3, version: "AC1024" };

describe("precheckDxfExport", () => {
  it("reads the version mark", () => {
    expect(dxfVersionOf(dxf("AC1015"))).toBe("AC1015");
    expect(dxfVersionOf(dxf(null))).toBeNull();
  });

  it("a new drawing has no warnings; an imported drawing of the same version is patched without warnings", () => {
    expect(precheckDxfExport({ ...base, imported: false, sourceBytes: null })).toEqual({ mode: "new", sourceVersion: null, warnings: [] });
    expect(precheckDxfExport(base)).toEqual({ mode: "patch", sourceVersion: "AC1024", warnings: [] });
  });

  it("warns before changing the version, and about newer record types when going down", () => {
    const down = precheckDxfExport({ ...base, version: "AC1015", typeNames: ["LINE", "MLEADER", "MESH"] });
    expect(down.mode).toBe("patch");
    expect(down.warnings.join("\n")).toContain("違う版");
    expect(down.warnings.join("\n")).toContain("MLEADER、MESH");
    expect(newerRecordTypes(["MLEADER", "MESH"], 1024)).toEqual([]);
  });

  it("rebuilds (with a warning that names the lost count) for old versions, missing sources and unmapped drawings", () => {
    for (const input of [{ sourceBytes: dxf("AC1009") }, { sourceBytes: dxf(null) }, { mapped: false }]) {
      const check = precheckDxfExport({ ...base, ...input });
      expect(check.mode).toBe("rebuild");
      expect(check.warnings.join("\n")).toContain("表示できない図形 3 個");
    }
    expect(precheckDxfExport({ ...base, sourceBytes: null }).mode).toBe("rebuild");
  });

  it("warns for DWG-origin drawings, and that their groups cannot be written", () => {
    const check = precheckDxfExport({ ...base, fromDwg: true, groupCount: 2 });
    expect(check.warnings.join("\n")).toContain("DWG から変換");
    expect(check.warnings.join("\n")).toContain("グループ 2 個");
  });
});
