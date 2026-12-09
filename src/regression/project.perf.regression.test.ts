// プロジェクトファイルの保存と読み込み(Phase 21)を、手元の実図面で確かめ、時間を測る(要件 #87)。
// CAD_REGRESSION_REAL=1 のときだけ動く。結果は regression-local/perf/<名前>.project.json (git管理外)。
// 時間は失敗にしない(PCの状態でぶれるため)。失敗にするのは、正しさだけ:
//   取り込んだ図面を、元の DXF ごと保存できること(保存の形にそろえても、図形を落とさず、中身が変わらないこと)。
//   読み戻すと、同じ中身になること。もう一度保存しても、同じバイト列になること。
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { documentFromCadModel } from "../core/model";
import { defaultDimensionStyleTable } from "../core/dimension/dimensionStyle";
import { defaultTextStyleTable } from "../core/text/textStyle";
import { projectToJson } from "../core/project/projectFormat";
import { parserEntityRefsOf } from "../io/dxf/convertDxfBytes";
import { buildDxfSource } from "../io/dxf/source";
import { openProjectBytes } from "../io/project/openProject";
import { sourceFingerprint } from "../io/project/sourceFingerprint";
import type { ProjectContent } from "../core/project/projectFormat";
import { buildProjectFile, documentSkeletonDifference, readProjectFile } from "../io/project/projectFile";
import { REAL_ENABLED, REGRESSION_DIR, loadDrawing, readManifest } from "./loadDrawing";

const manifest = REAL_ENABLED ? readManifest() : [];

const time = <T>(fn: () => T): { value: T; ms: number } => {
  const started = performance.now();
  const value = fn();
  return { value, ms: performance.now() - started };
};
const round = (n: number) => Math.round(n * 100) / 100;

/** バイト列が同じか(大きな配列を toEqual で比べると、メモリが足りなくなるため) */
function sameBytes(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** 項目の順によらない文字列(比べるため) */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v) => {
    if (v === null || typeof v !== "object" || Array.isArray(v)) return v;
    return Object.fromEntries(Object.keys(v).sort().map((key) => [key, (v as Record<string, unknown>)[key]]));
  });
}

/** 2つの project.json の、最初に違う図形(なければ、図形以外の違い。同じなら null)。お客様の名前が入りうる中身は出さず、ID と種類だけ */
function firstDifference(a: Record<string, any>, b: Record<string, any>): string | null {
  const entitiesA: Array<Record<string, unknown>> = a.model.entities;
  const entitiesB: Array<Record<string, unknown>> = b.model.entities;
  for (let i = 0; i < Math.max(entitiesA.length, entitiesB.length); i++) {
    if (canonical(entitiesA[i]) !== canonical(entitiesB[i])) {
      const keys = new Set([...Object.keys(entitiesA[i] ?? {}), ...Object.keys(entitiesB[i] ?? {})]);
      const changed = [...keys].filter((key) => canonical(entitiesA[i]?.[key]) !== canonical(entitiesB[i]?.[key]));
      return `図形 ${String(entitiesA[i]?.id)} (${String(entitiesA[i]?.type)}) の項目 ${changed.join(", ")}`;
    }
  }
  for (const key of Object.keys(a.model)) {
    if (key !== "entities" && canonical(a.model[key]) !== canonical(b.model[key])) return `model.${key}`;
  }
  return null;
}

describe.skipIf(!REAL_ENABLED || manifest.length === 0)("project save / load on real drawings (record only; correctness asserted)", () => {
  for (const entry of manifest) {
    it(`${entry.name}: save with the original DXF, read back, save again`, async () => {
      const { model, raw, origin, dxfBytes, isDwg } = await loadDrawing(entry.path);
      const document = documentFromCadModel(model);
      const content: ProjectContent = {
        document,
        styles: { text: defaultTextStyleTable(), dimension: defaultDimensionStyleTable() },
        source: { fileName: `${entry.name}.dxf`, byteLength: dxfBytes.byteLength, fingerprint: sourceFingerprint(model.entities, buildDxfSource(dxfBytes, parserEntityRefsOf(raw), origin), dxfBytes), fromDwg: isDwg },
        savedAt: "2026-12-08T09:00:00.000Z",
      };

      const save = time(() => buildProjectFile(content, dxfBytes));
      const load = time(() => readProjectFile(save.value.bytes));
      const back = load.value;

      // 図形を落とさず、並びも変わらない
      expect(documentSkeletonDifference(document, back.content.document)).toBeNull();
      expect(sameBytes(back.source, dxfBytes)).toBe(true);
      // 中身(項目の順は問わない)が、保存前と同じ
      expect(firstDifference(projectToJson(content), projectToJson(back.content))).toBeNull();
      // もう一度保存しても、同じバイト列(読み込みで変わらない)
      const again = time(() => buildProjectFile(back.content, back.source));
      expect(sameBytes(again.value.bytes, save.value.bytes)).toBe(true);

      // 開くときの手順で、埋め込んだ DXF を読み直すと、同じ図形が同じ記録からできる(取り込んだ図形を、元データと対応づけ直せる)
      const reopen = time(() => openProjectBytes(save.value.bytes));
      expect(reopen.value.mappingIssue).toBeNull();
      expect(reopen.value.importedIds).toHaveLength(model.entities.length);

      const result = {
        entities: document.entities.length,
        blocks: document.blocks.length,
        sourceBytes: dxfBytes.byteLength,
        projectBytes: save.value.bytes.byteLength,
        saveMs: round(save.ms),
        loadMs: round(load.ms),
        resaveMs: round(again.ms),
        openWithReparseMs: round(reopen.ms),
      };
      fs.mkdirSync(path.join(REGRESSION_DIR, "perf"), { recursive: true });
      fs.writeFileSync(path.join(REGRESSION_DIR, "perf", `${entry.name}.project.json`), JSON.stringify(result, null, 2) + "\n", "utf8");
    }, 600_000);
  }
});
