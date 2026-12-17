// 機械 500 台(上限。MAX_MACHINES)の性能(Phase 29)。合成データなので、実図面なしで動く。
// 測る: 500 台を置く・1 台の L の変更・表示の切り替え・整列・投影線・保存・読み込み・Undo の全巻き戻し。
// 時間は console.warn に残し(docs/release/performance.md の基準値の元)、上限は余裕を持たせた目安(遅くなったことを見つけるため)。
import { describe, expect, it } from "vitest";
import { createEditability } from "../app/document/editability";
import { DocumentSession } from "../app/document/documentSession";
import { placeMachine } from "../app/document/machine";
import { alignMachine, machineInfos, projectionGuides, setMachineViewsVisible } from "../app/document/machineViews";
import { setInsertParameters } from "../app/document/parametric";
import { MAX_MACHINES } from "../core/machine/machineRules";
import { createDocument } from "../core/model";
import { normalizeDimensionStyleTable } from "../core/dimension/dimensionStyle";
import { normalizeTextStyleTable } from "../core/text/textStyle";
import { buildProjectFile, readProjectFile } from "../io/project/projectFile";
import type { CadLayer } from "../types/cad";

const LAYERS: CadLayer[] = [{ name: "0", color: "#ffffff", visible: true }];
const STYLE = { layer: "0", color: "#ffffff" };

function time<T>(label: string, run: () => T, record: Record<string, number>): T {
  const started = performance.now();
  const result = run();
  record[label] = Math.round(performance.now() - started);
  return result;
}

describe("500 machines (the upper limit)", () => {
  it("place, edit, show/hide, align, guides, save, read, undo: all finish in a reasonable time and stay consistent", () => {
    const ms: Record<string, number> = {};
    const session = new DocumentSession(createDocument({ layers: LAYERS, entities: [] }), 5_000);
    const editability = createEditability(null);

    time("place 500", () => {
      for (let i = 0; i < MAX_MACHINES; i++) {
        const result = placeMachine(session, { position: { x: (i % 25) * 8000, y: Math.floor(i / 25) * 6000 }, length: 3000 + (i % 7) * 100, width: 600, gap: 600 }, STYLE);
        if (!result.ok) throw new Error(`machine ${i + 1}: ${result.message}`);
      }
    }, ms);
    expect(session.document.machines).toHaveLength(MAX_MACHINES);
    expect(session.document.entities).toHaveLength(MAX_MACHINES * 3);
    // 上限を超える 1 台は、断る
    expect(placeMachine(session, { position: { x: 0, y: 0 }, length: 3000, width: 600, gap: 600 }, STYLE).ok).toBe(false);
    expect(session.document.machines).toHaveLength(MAX_MACHINES);

    const target = session.document.machines[MAX_MACHINES - 1];
    time("change L of one machine", () => {
      const result = setInsertParameters(session, editability, target.views.front!, { L: 4500 });
      expect(result.ok, result.message).toBe(true);
    }, ms);
    time("hide side views of one machine", () => {
      expect(setMachineViewsVisible(session, editability, target.name, { side: false }).ok).toBe(true);
    }, ms);
    time("align one machine", () => {
      expect(alignMachine(session, editability, target.name, "rule").ok).toBe(true);
    }, ms);
    time("machine list", () => expect(machineInfos(session.document)).toHaveLength(MAX_MACHINES), ms);
    time("projection guides", () => expect(projectionGuides(session.document).length).toBeGreaterThan(0), ms);

    const content = { document: session.document, styles: { text: normalizeTextStyleTable(undefined), dimension: normalizeDimensionStyleTable(undefined) }, source: null, savedAt: "x" };
    const built = time("save to file", () => buildProjectFile(content, null), ms);
    const read = time("read from file", () => readProjectFile(built.bytes), ms);
    expect(read.content.document.machines).toEqual(session.document.machines);
    expect(read.content.document.entities).toHaveLength(MAX_MACHINES * 3);

    time("undo everything", () => {
      let guard = 0;
      while (session.canUndo && guard++ < 10_000) session.undo();
    }, ms);
    expect(session.document.machines).toHaveLength(0);
    expect(session.document.entities).toHaveLength(0);

    console.warn(`[perf] 500 machines: ${JSON.stringify(ms)} (file ${(built.bytes.length / 1024).toFixed(0)}KB)`);
    // 目安の上限(普通のパソコンで、実測の 10 倍以上の余裕)
    expect(ms["place 500"]).toBeLessThan(60_000);
    for (const key of ["change L of one machine", "hide side views of one machine", "align one machine", "machine list", "projection guides"]) expect(ms[key], key).toBeLessThan(5_000);
    expect(ms["save to file"]).toBeLessThan(10_000);
    expect(ms["read from file"]).toBeLessThan(10_000);
    expect(ms["undo everything"]).toBeLessThan(60_000);
  }, 300_000);
});
