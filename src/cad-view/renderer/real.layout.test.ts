// 実図面のレイアウト(Phase 24)の描画の時間の目安(手元だけ)。CAD_REGRESSION_REAL=1 のとき、regression-local/manifest.json の図面で
//  - A3 横の既定のレイアウト(ビューポート1つ)と、4つのビューポート(全体・中央の拡大 3 つ)を描く時間
//  - 索引(空間の格子)は、モデルのタブと同じものを使う(作り直さない)
// を確認する。図面の中身(名前・座標)は、ログに出さない。
import { beforeAll, describe, expect, it } from "vitest";
import { createDefaultLayout, fitScale, viewportFromCorners } from "../../core/layout/layoutRules";
import { spatialIndexFor } from "../../core/spatial/SpatialIndex";
import { Camera } from "../../core/view/Camera";
import { REAL_ENABLED, loadDrawing, readManifest } from "../../regression/loadDrawing";
import { installRecordingPath2D, RecordingContext } from "../../regression/recordingContext";
import type { CadLayout, CadViewport } from "../../types/cad";
import { renderLayout } from "./layoutRender";

class ClipContext extends RecordingContext {
  clip() {}
}

const manifest = REAL_ENABLED ? readManifest() : [];
const ms = (started: number) => Math.round(performance.now() - started);

describe.skipIf(!REAL_ENABLED || manifest.length === 0)("real drawings in layouts (local only)", () => {
  beforeAll(() => installRecordingPath2D());
  manifest.forEach((entry) => {
    it(`${entry.name}`, async () => {
      const { model } = await loadDrawing(entry.path);
      const bounds = model.bounds;
      expect(bounds).not.toBeNull();
      if (bounds === null) return;
      let started = performance.now();
      const index = spatialIndexFor(model);
      const indexMs = ms(started);
      expect(spatialIndexFor(model)).toBe(index);

      const paperCamera = new Camera();
      paperCamera.fit({ min: { x: 0, y: 0 }, max: { x: 420, y: 297 } }, 1000, 700);
      const visible = new Set(model.layers.filter((layer) => layer.visible).map((layer) => layer.name));
      const draw = (layout: CadLayout) => {
        const ctx = new ClipContext();
        const begin = performance.now();
        renderLayout({ ctx: ctx as unknown as CanvasRenderingContext2D, width: 1000, height: 700, layout, paperCamera, model, spatialIndex: index, visibleLayerNames: visible, selectedViewportId: null, activeViewportId: null });
        return { ms: ms(begin), strokes: ctx.strokes.length };
      };

      const single = createDefaultLayout("L", "A3", "landscape", bounds);
      const one = draw(single);
      // 4つ: 左に全体、右に、中央付近を拡大した 3 つ
      const cx = (bounds.min.x + bounds.max.x) / 2;
      const cy = (bounds.min.y + bounds.max.y) / 2;
      const span = Math.max(bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y) / 10;
      const detail = (id: string, top: number, dx: number): CadViewport => {
        const viewport = viewportFromCorners(id, { x: 230, y: top }, { x: 410, y: top + 85 }, bounds)!;
        return { ...viewport, viewCenter: { x: cx + dx * span, y: cy }, scale: fitScale(span, span, 180, 85) };
      };
      const four: CadLayout = {
        name: "4",
        paper: "A3",
        orientation: "landscape",
        viewports: [viewportFromCorners("1", { x: 10, y: 10 }, { x: 220, y: 287 }, bounds)!, detail("2", 202, -1), detail("3", 106, 0), detail("4", 10, 1)],
      };
      const many = draw(four);
      // 2回目(図形の見た目の計算などが済んだあと)
      const again = draw(four);
      started = performance.now();
      console.log(
        `[real.layout] ${entry.name}: entities=${model.entities.length} index=${indexMs}ms ` +
          `one viewport=${one.ms}ms (${one.strokes} strokes) four viewports=${many.ms}ms (${many.strokes} strokes) again=${again.ms}ms`,
      );
      expect(one.strokes).toBeGreaterThan(0);
      expect(many.strokes).toBeGreaterThan(0);
    }, 300_000);
  });
});
