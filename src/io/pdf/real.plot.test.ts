// 実図面での PDF の書き出し(Phase 25。手元だけ)。CAD_REGRESSION_REAL=1 のとき、regression-local/manifest.json の図面で
//  - モデルを A1 横・用紙に合わせて、モノクロ標準で書き出せること(時間・大きさの目安)
//  - 描いた図形の数が、表示する図形(非表示のレイヤーを除く)と合うこと
// を確認する。環境変数 PDF_DUMP_DIR があれば、作った PDF をそこへ書く(目で見て確かめるため。図面の中身なので、手元の外へ出さない)。
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { flattenVisibleEntities } from "../../core/block/blockGeometry";
import { REAL_ENABLED, loadDrawing, readManifest } from "../../regression/loadDrawing";
import { modelSheet, plotPdf } from "./plotDocument";

const manifest = REAL_ENABLED ? readManifest() : [];
const fontBytes = new Uint8Array(readFileSync(join(process.cwd(), "public/fonts/BIZUDGothic-Regular.ttf")));

describe.skipIf(!REAL_ENABLED || manifest.length === 0)("real drawings: PDF export (local only)", () => {
  manifest.forEach((entry, index) => {
    it(`drawing #${index + 1}`, async () => {
      const { model } = await loadDrawing(entry.path);
      const sheet = modelSheet(model.bounds, { paper: "A1", orientation: "landscape", scale: "fit", style: "モノクロ標準" }, []);
      const started = performance.now();
      const result = plotPdf({ title: `drawing-${index + 1}`, model, sheets: [sheet], fontBytes });
      const elapsedMs = performance.now() - started;
      const visible = new Set(model.layers.filter((layer) => layer.visible).map((layer) => layer.name));
      const expected = flattenVisibleEntities(model.entities, visible).filter((entity) => visible.has(entity.layer)).length;
      console.warn(
        `[pdf] #${index + 1}: entities ${model.entities.length} → drawn ${result.counts.entities} (visible leaves ${expected}), text lines ${result.counts.textLines}, ` +
          `missing glyphs ${result.counts.missingGlyphs}, glyphs ${result.embeddedGlyphs}, ${(result.bytes.length / 1024 / 1024).toFixed(2)}MB, ${elapsedMs.toFixed(0)}ms`,
      );
      if (process.env.PDF_DUMP_DIR) writeFileSync(join(process.env.PDF_DUMP_DIR, `real-${index + 1}.pdf`), result.bytes);
      expect(result.counts.entities).toBe(expected);
      // 検査するのは、PDF を作る時間(実測 約3秒)。図面の読み込み(DWG の変換。全体回帰では、ほかのテストと同時に同じ図面を変換するので遅い)は含めない。
      // テスト全体の制限時間(下)は、同じ図面を読み込むほかの実図面テストと同じ 600 秒(Phase 29 で 120 秒から直した)
      expect(elapsedMs).toBeLessThan(30_000);
    }, 600_000);
  });
});
