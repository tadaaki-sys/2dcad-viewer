// 印刷スタイルの表の変更(Phase 25): 適用・反転・断るもの。図形に触れない変更では、図形の表を作り直さない
import { describe, expect, it } from "vitest";
import { MAX_PRINT_STYLES } from "../print/printStyle";
import type { CadLayer, PrintStyle } from "../../types/cad";
import { createDocument } from "../model/document";
import type { CadDocument } from "../model/document";
import { applyChangeSet, applyChangeSetSequentially } from "./apply";
import { invertChangeSet } from "./changeSet";
import type { ChangeSet } from "./changeSet";
import { makeLine } from "./testHelpers";

const layers: CadLayer[] = [{ name: "0", color: "#ffffff", visible: true }];
const style = (name: string, extra: Partial<PrintStyle> = {}): PrintStyle => ({ name, colorMode: "monochrome", weights: { outline: 35, annotation: 18, center: 18 }, useObjectLineWeight: true, layers: [], ...extra });
const doc = (printStyles: PrintStyle[] = []): CadDocument => createDocument({ layers, entities: [makeLine("a", 0)], printStyles });
const ok = (document: CadDocument, changeSet: ChangeSet): CadDocument => {
  const result = applyChangeSet(document, changeSet);
  if (!result.ok) throw new Error(result.error);
  return result.document;
};

describe("print style changes", () => {
  it("adds, replaces and removes a style; the inverse restores it; entities are untouched", () => {
    const d = doc();
    const add: ChangeSet = { label: "a", changes: [{ kind: "printStyleAdd", style: style("S"), index: 0 }] };
    const added = ok(d, add);
    expect(added.printStyles.map((s) => s.name)).toEqual(["S"]);
    expect(added.entities).toBe(d.entities);
    const replace: ChangeSet = { label: "r", changes: [{ kind: "printStyleReplace", before: added.printStyles[0], after: style("T", { colorMode: "color" }), index: 0 }] };
    const replaced = ok(added, replace);
    expect(replaced.printStyles).toEqual([style("T", { colorMode: "color" })]);
    expect(ok(replaced, invertChangeSet(replace)).printStyles).toEqual(added.printStyles);
    expect(ok(added, invertChangeSet(add)).printStyles).toEqual([]);
    expect(ok(added, { label: "x", changes: [{ kind: "printStyleRemove", style: added.printStyles[0], index: 0 }] }).printStyles).toEqual([]);
  });

  it("refuses a duplicate name (case ignored), a built-in name, a stale before, a bad weight, a bad index and too many styles", () => {
    const d = doc([style("S")]);
    const okay = (changes: ChangeSet["changes"]) => applyChangeSet(d, { label: "x", changes }).ok;
    expect(okay([{ kind: "printStyleAdd", style: style("s"), index: 1 }])).toBe(false);
    expect(okay([{ kind: "printStyleAdd", style: style("カラー"), index: 1 }])).toBe(false);
    expect(okay([{ kind: "printStyleAdd", style: style("U", { weights: { outline: 33, annotation: 18, center: 18 } }), index: 1 }])).toBe(false);
    expect(okay([{ kind: "printStyleAdd", style: style("U"), index: 5 }])).toBe(false);
    expect(okay([{ kind: "printStyleRemove", style: style("S"), index: 0 }])).toBe(false);
    expect(okay([{ kind: "printStyleReplace", before: style("S"), after: style("S2"), index: 0 }])).toBe(false);
    // 自分の名前の大文字小文字だけを変えるのは、よい
    expect(okay([{ kind: "printStyleReplace", before: d.printStyles[0], after: style("s"), index: 0 }])).toBe(true);
    expect(okay([{ kind: "printStyleAdd", style: style("U"), index: 1 }])).toBe(true);
    const full = doc(Array.from({ length: MAX_PRINT_STYLES }, (_, i) => style(`S${i}`)));
    expect(applyChangeSet(full, { label: "x", changes: [{ kind: "printStyleAdd", style: style("X"), index: MAX_PRINT_STYLES }] }).ok).toBe(false);
  });

  it("names follow the same rules as the screen and the file (no spaces around, length, control characters)", () => {
    const d = doc();
    const okay = (name: string) => applyChangeSet(d, { label: "x", changes: [{ kind: "printStyleAdd", style: style(name), index: 0 }] }).ok;
    expect(okay(" S")).toBe(false);
    expect(okay("カラー ")).toBe(false);
    expect(okay("x".repeat(65))).toBe(false);
    expect(okay("a\tb")).toBe(false);
    expect(okay("x".repeat(64))).toBe(true);
  });

  it("a layer rule must point at a layer, and a layout's style must exist (otherwise the saved file could not be opened)", () => {
    const d = createDocument({
      layers: [...layers, { name: "A", color: "#ffffff", visible: true }],
      entities: [makeLine("a", 0)],
      printStyles: [style("S", { layers: [{ layer: "A", plot: false }] })],
      layouts: [{ name: "L", paper: "A3", orientation: "landscape", viewports: [], printStyle: "S" }],
    });
    const okay = (changes: ChangeSet["changes"]) => applyChangeSet(d, { label: "x", changes }).ok;
    expect(okay([{ kind: "printStyleAdd", style: style("T", { layers: [{ layer: "無い", plot: false }] }), index: 1 }])).toBe(false);
    // レイヤーだけを消すと、スタイルが無いレイヤーを指す
    expect(okay([{ kind: "layerRemove", layer: d.layers[1], index: 1 }])).toBe(false);
    expect(okay([{ kind: "layerRemove", layer: d.layers[1], index: 1 }, { kind: "printStyleReplace", before: d.printStyles[0], after: style("S"), index: 0 }])).toBe(true);
    // スタイルだけを消すと、レイアウトが無いスタイルを指す
    expect(okay([{ kind: "printStyleRemove", style: d.printStyles[0], index: 0 }])).toBe(false);
    expect(okay([{ kind: "printStyleRemove", style: d.printStyles[0], index: 0 }, { kind: "layoutReplace", before: d.layouts[0], after: { ...d.layouts[0], printStyle: undefined }, index: 0 }])).toBe(true);
    // 内蔵のスタイルは、表に無くてもよい
    expect(okay([{ kind: "layoutReplace", before: d.layouts[0], after: { ...d.layouts[0], printStyle: "カラー" }, index: 0 }])).toBe(true);
  });

  it("the sequential path applies them too", () => {
    const d = doc();
    const result = applyChangeSetSequentially(d, { label: "a", changes: [{ kind: "printStyleAdd", style: style("S"), index: 0 }] });
    expect(result.ok && result.document.printStyles.map((s) => s.name)).toEqual(["S"]);
  });
});
