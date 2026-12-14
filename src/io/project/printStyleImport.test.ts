// ほかのプロジェクトから印刷スタイルだけを読む(Phase 25)
import { describe, expect, it } from "vitest";
import { defaultDimensionStyleTable } from "../../core/dimension/dimensionStyle";
import { createDocument } from "../../core/model";
import { serializeProject } from "../../core/project/projectFormat";
import { defaultTextStyleTable } from "../../core/text/textStyle";
import type { PrintStyle } from "../../types/cad";
import { readPrintStylesFromProject } from "./printStyleImport";
import { packProject } from "./projectPackage";

const style: PrintStyle = { name: "社内", colorMode: "grayscale", weights: { outline: 50, annotation: 18, center: 13 }, useObjectLineWeight: false, layers: [{ layer: "A", plot: false }, { layer: "B", lineWeight: 70, plot: true }] };

function projectBytes(): Uint8Array {
  const document = createDocument({ layers: [{ name: "0", color: "#ffffff", visible: true }, { name: "A", color: "#ffffff", visible: true }, { name: "B", color: "#ffffff", visible: true }], entities: [], printStyles: [style] });
  return packProject(serializeProject({ document, styles: { text: defaultTextStyleTable(), dimension: defaultDimensionStyleTable() }, source: null, savedAt: "" }), null);
}

describe("readPrintStylesFromProject", () => {
  it("reads the styles and drops rules for layers this drawing does not have", () => {
    const read = readPrintStylesFromProject(projectBytes(), new Set(["0", "B"]));
    expect(read.droppedLayerRules).toBe(1);
    expect(read.styles).toEqual([{ ...style, layers: [{ layer: "B", lineWeight: 70, plot: true }] }]);
  });
  it("refuses a file that is not a project", () => {
    expect(() => readPrintStylesFromProject(new Uint8Array([1, 2, 3]), new Set())).toThrow("ZIP");
  });
});
