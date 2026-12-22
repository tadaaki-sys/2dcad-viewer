// 実図面の図面差分(Phase 33)の時間の目安(手元だけ)。CAD_REGRESSION_REAL=1 のとき、regression-local/manifest.json の図面で
//  - 同じ図面どうし(差分なし)
//  - 1/1000 の図形を動かし・消し・足した図面(ID で組む)
//  - 先頭に図形が 1 つ増えて、ID がすべてずれた図面(形で組む)
// を比べ、件数と時間を確かめる。図面の中身(名前・座標)は、ログに出さない。
import { describe, expect, it } from "vitest";
import { REAL_ENABLED, loadDrawing, readManifest } from "../../regression/loadDrawing";
import { compareDrawings } from "../../core/diff/drawingDiff";
import { transformEntityGeometry, translationMatrix } from "../../core/geometry/transform";
import type { CadEntity } from "../../types/cad";

const manifest = REAL_ENABLED ? readManifest() : [];
const ms = (started: number) => Math.round(performance.now() - started);

describe.skipIf(!REAL_ENABLED || manifest.length === 0)("real drawings: drawing difference (local only)", () => {
  manifest.forEach((entry, n) => {
    it(`drawing #${n + 1}`, async () => {
      const { model } = await loadDrawing(entry.path);
      const base = model.entities;

      let started = performance.now();
      const same = compareDrawings(base, base.slice());
      const sameMs = ms(started);
      expect(same.items.length).toBe(0);
      expect(same.unchanged).toBe(base.length);

      // 1/1000 ずつ、動かす・消す・足す(動かすのは、ブロックの参照以外。足すのは、離れた所の線)
      const step = 1000;
      const edited: CadEntity[] = [];
      let moved = 0;
      let deleted = 0;
      base.forEach((entity, index) => {
        if (index % step === 1) {
          deleted++;
          return;
        }
        if (index % step === 2) {
          edited.push(transformEntityGeometry(entity, translationMatrix(1234.5, 0)));
          moved++;
          return;
        }
        edited.push(entity);
      });
      const added = Math.floor(base.length / step);
      for (let k = 0; k < added; k++) edited.push({ id: `n${k}`, type: "LINE", layer: "0", color: "#ffffff", start: { x: 1e7 + k, y: 1e7 }, end: { x: 1e7 + k, y: 1e7 + 1 } });
      started = performance.now();
      const changed = compareDrawings(base, edited);
      const changedMs = ms(started);
      expect(changed.matchedById).toBe(true);
      expect(changed.counts.added).toBe(added);
      expect(changed.counts.deleted).toBe(deleted);
      expect(changed.counts.moved).toBeLessThanOrEqual(moved);

      // 先頭に 1 つ増えて、ID が 1 つずつずれた(DXF の図形の ID は、ファイルの中の順番)
      const shifted: CadEntity[] = [{ id: "e0", type: "LINE", layer: "0", color: "#ffffff", start: { x: 1e7, y: 1e7 }, end: { x: 1e7 + 1, y: 1e7 } }, ...base.map((entity, index) => ({ ...entity, id: `e${index + 1}` }) as CadEntity)];
      started = performance.now();
      const byShape = compareDrawings(base, shifted);
      const shiftedMs = ms(started);
      expect(byShape.matchedById).toBe(false);
      expect(byShape.counts.added).toBe(1);
      expect(byShape.counts.deleted).toBe(0);

      console.log(
        `[diff] #${n + 1} entities=${base.length} same=${sameMs}ms edited=${changedMs}ms (added ${changed.counts.added} deleted ${changed.counts.deleted} moved ${changed.counts.moved} other ${changed.counts.other} unchanged ${changed.unchanged}) shifted=${shiftedMs}ms (items ${byShape.items.length})`,
      );
    }, 600_000);
  });
});
