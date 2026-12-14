// 案件情報の置き換えと、レイアウトの図枠・表題欄の確かめ(Phase 26): 古い変更・正しくない値・無いブロックを指す表題欄を断る
import { describe, expect, it } from "vitest";
import { createDocument } from "../model/document";
import { EMPTY_PROJECT_INFO } from "../project/projectInfo";
import type { CadBlock, CadLayer, CadLayout } from "../../types/cad";
import { applyChangeSet } from "./apply";
import { invertChangeSet } from "./changeSet";
import type { ChangeSet } from "./changeSet";

const layers: CadLayer[] = [{ name: "0", color: "#ffffff", visible: true }];
const block: CadBlock = { name: "TB", basePoint: { x: 0, y: 0 }, entities: [{ id: "1", type: "LINE", layer: "0", color: "#ffffff", start: { x: 0, y: 0 }, end: { x: 1, y: 0 } }] };
const layout: CadLayout = { name: "L", paper: "A3", orientation: "landscape", viewports: [] };
const doc = () => createDocument({ layers, entities: [], blocks: [block], layouts: [layout] });

describe("project information change", () => {
  it("replaces and inverts; refuses a stale before and a bad value", () => {
    const d = doc();
    const after = { ...EMPTY_PROJECT_INFO, customer: "A" };
    const change: ChangeSet = { label: "x", changes: [{ kind: "projectInfo", before: d.projectInfo, after }] };
    const result = applyChangeSet(d, change);
    expect(result.ok && result.document.projectInfo.customer).toBe("A");
    if (!result.ok) return;
    expect(result.document.entities).toBe(d.entities);
    const back = applyChangeSet(result.document, invertChangeSet(change));
    expect(back.ok && back.document.projectInfo).toBe(d.projectInfo);
    expect(applyChangeSet(result.document, change).ok).toBe(false);
    expect(applyChangeSet(d, { label: "x", changes: [{ kind: "projectInfo", before: d.projectInfo, after: { ...after, note: "a\nb" } }] }).ok).toBe(false);
    expect(applyChangeSet(d, { label: "x", changes: [{ kind: "projectInfo", before: d.projectInfo, after: { ...after, pdfNamePattern: "{x}" } }] }).ok).toBe(false);
  });
});

describe("layout frame and title block", () => {
  const replace = (after: CadLayout): ChangeSet => ({ label: "x", changes: [{ kind: "layoutReplace", before: layout, after, index: 0 }] });
  it("a title block must point at a block in the drawing; position, scale and values are checked", () => {
    const d = doc();
    expect(applyChangeSet(d, replace({ ...layout, frame: { binding: true }, titleBlock: { block: "tb", position: { x: 410, y: 10 }, scale: 1 } })).ok).toBe(true);
    expect(applyChangeSet(d, replace({ ...layout, titleBlock: { block: "無い", position: { x: 0, y: 0 }, scale: 1 } })).ok).toBe(false);
    expect(applyChangeSet(d, replace({ ...layout, titleBlock: { block: "TB", position: { x: Number.NaN, y: 0 }, scale: 1 } })).ok).toBe(false);
    expect(applyChangeSet(d, replace({ ...layout, titleBlock: { block: "TB", position: { x: 0, y: 0 }, scale: 0 } })).ok).toBe(false);
    expect(applyChangeSet(d, replace({ ...layout, titleBlock: { block: "TB", position: { x: 0, y: 0 }, scale: 1, attributes: { A: "a\nb" } } })).ok).toBe(false);
    expect(applyChangeSet(d, replace({ ...layout, sheetInfo: { drawingName: "" } })).ok).toBe(false);
    expect(applyChangeSet(d, replace({ ...layout, frame: { binding: "yes" as unknown as boolean } })).ok).toBe(false);
    // 形の壊れた変更でも、例外にせず断る(Codex の指摘)
    expect(applyChangeSet(d, replace({ ...layout, frame: null as unknown as { binding: boolean } })).ok).toBe(false);
    expect(applyChangeSet(d, replace({ ...layout, titleBlock: { block: "TB", position: null as unknown as { x: number; y: number }, scale: 1 } })).ok).toBe(false);
    expect(applyChangeSet(d, replace({ ...layout, titleBlock: null as unknown as CadLayout["titleBlock"] })).ok).toBe(false);
  });
  it("removing the block while a layout uses it is refused", () => {
    const used = applyChangeSet(doc(), replace({ ...layout, titleBlock: { block: "TB", position: { x: 0, y: 0 }, scale: 1 } }));
    if (!used.ok) throw new Error(used.error);
    expect(applyChangeSet(used.document, { label: "x", changes: [{ kind: "blockRemove", block, index: 0 }] }).ok).toBe(false);
  });
});
