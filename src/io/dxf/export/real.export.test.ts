// 実図面での DXF 書き出しのテスト(手元だけ。Phase 22)。CAD_REGRESSION_REAL=1 のとき、regression-local/manifest.json の図面で
//  - 何も変えずに書き出すと、元の DXF とバイトで同じ(同じ版のとき)
//  - 図形を動かす・色を変える・消す・複写する・新しく描くと、書き出せて、読み直しの確かめに通る(触っていない記録は1バイトも変わらない)
//  - 別の版(2000 ⇔ 2010)へ書き出せる
//  - 書き出しの時間の目安
// を確認する。図面の中身(名前・座標)は、ログに出さない。
import { describe, expect, it } from "vitest";
import { REAL_ENABLED, loadDrawing, readManifest } from "../../../regression/loadDrawing";
import { documentFromCadModel, } from "../../../core/model/convert";
import { createDocument } from "../../../core/model/document";
import { defaultDimensionStyleTable } from "../../../core/dimension/dimensionStyle";
import { defaultTextStyleTable } from "../../../core/text/textStyle";
import { transformEntityGeometry, translationMatrix } from "../../../core/geometry/transform";
import { buildDxfSource } from "../source";
import { parserEntityRefsOf } from "../convertDxfBytes";
import { sourceFingerprint } from "../../project/sourceFingerprint";
import { exportDxf } from "./exportDxf";
import { dxfVersionOf } from "./dxfExportPrecheck";
import type { ProjectContent } from "../../../core/project/projectFormat";
import type { CadEntity } from "../../../types/cad";

const manifest = REAL_ENABLED ? readManifest() : [];

describe.skipIf(!REAL_ENABLED || manifest.length === 0)("real drawings: DXF export (local only)", () => {
  for (const entry of manifest) {
    it(`${entry.name}`, async () => {
      const loaded = await loadDrawing(entry.path);
      const source = buildDxfSource(loaded.dxfBytes, parserEntityRefsOf(loaded.raw), loaded.origin);
      const content: ProjectContent = {
        document: documentFromCadModel(loaded.model),
        styles: { text: defaultTextStyleTable(), dimension: defaultDimensionStyleTable() },
        source: { fileName: "real.dxf", byteLength: loaded.dxfBytes.length, fingerprint: sourceFingerprint(loaded.model.entities, source, loaded.dxfBytes), fromDwg: loaded.isDwg },
        savedAt: "",
      };
      const sourceVersion = dxfVersionOf(loaded.dxfBytes);
      const sameVersion = sourceVersion === "AC1015" || sourceVersion === "AC1024" ? sourceVersion : null;
      const target = sameVersion ?? "AC1024";

      // 何も変えずに書き出す
      let started = performance.now();
      const unchanged = exportDxf({ content, sourceBytes: loaded.dxfBytes, version: target });
      const unchangedMs = performance.now() - started;
      expect(unchanged.mode).toBe("patch");
      if (sameVersion !== null) {
        expect(unchanged.bytes.length).toBe(loaded.dxfBytes.length);
        expect(unchanged.bytes.every((value, i) => value === loaded.dxfBytes[i])).toBe(true);
      }

      // 編集して書き出す(動かす・色を変える・消す・複写する・新しく描く)
      const editable = content.document.entities.filter((_, i) => loaded.origin.nested[i] === 0 && loaded.origin.parserIndex[i] >= 0);
      const pick = (type: string): CadEntity | undefined => editable.find((entity) => entity.type === type);
      const moveTarget = pick("LINE") ?? editable[0];
      const colorTarget = pick("CIRCLE") ?? pick("ARC") ?? editable[1];
      const deleteTarget = pick("TEXT") ?? editable[2];
      const copyTarget = pick("LWPOLYLINE") ?? pick("ARC") ?? editable[3];
      const matrix = translationMatrix(100, 50);
      const entities: CadEntity[] = [];
      for (const entity of content.document.entities) {
        if (entity === deleteTarget) continue;
        if (entity === moveTarget) entities.push({ ...transformEntityGeometry(entity, matrix), sourceRecord: { id: entity.id, matrix } } as CadEntity);
        else if (entity === colorTarget) entities.push({ ...entity, color: "#123456", byLayer: undefined } as CadEntity);
        else entities.push(entity);
      }
      if (copyTarget !== undefined) entities.push({ ...transformEntityGeometry(copyTarget, matrix), id: "n900", sourceRecord: { id: copyTarget.id, matrix } } as CadEntity);
      entities.push({ id: "n901", type: "LINE", layer: "0", color: "#ff0000", start: { x: 0, y: 0 }, end: { x: 1000, y: 1000 } });
      const d = content.document;
      const document = createDocument({ layers: d.layers, entities, lineTypes: d.lineTypes, ltScale: d.ltScale, groups: [{ name: "TESTGROUP", ids: ["n901"] }], blocks: d.blocks, pointStyle: d.pointStyle, importStats: d.importStats });
      started = performance.now();
      const edited = exportDxf({ content: { ...content, document }, sourceBytes: loaded.dxfBytes, version: target });
      const editedMs = performance.now() - started;
      expect(edited.mode).toBe("patch");
      expect(edited.counts.removed).toBe(deleteTarget === undefined ? 0 : 1);

      // 別の版へ
      const other = target === "AC1024" ? "AC1015" : "AC1024";
      started = performance.now();
      const converted = exportDxf({ content, sourceBytes: loaded.dxfBytes, version: other });
      const convertMs = performance.now() - started;
      expect(dxfVersionOf(converted.bytes)).toBe(other);

      console.warn(
        `[export] ${entry.name}: ${sourceVersion} ${(loaded.dxfBytes.length / 1024 / 1024).toFixed(1)}MB, unchanged ${unchangedMs.toFixed(0)}ms, ` +
          `edited ${editedMs.toFixed(0)}ms ${JSON.stringify(edited.counts)}, to ${other} ${convertMs.toFixed(0)}ms, notes ${edited.notes.length + converted.notes.length}`,
      );
    }, 300_000);
  }
});
