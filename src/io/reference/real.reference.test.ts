// 実図面を外部参照にしたときのテストと時間の目安(手元だけ。Phase 23a)。CAD_REGRESSION_REAL=1 のとき、regression-local/manifest.json の図面で
//  - 外部参照の定義を作れる(中身の数・時間)
//  - 置いた参照の中身を全部展開する時間(移動などで使う)、カーソルの近くだけ見るスナップの時間(1回目は範囲の計算を含む)
//  - プロジェクトファイルに保存して開き直せる(中身を読み直す。時間)
//  - DXF に書き出せる(取り込んで書く・外部参照として書く。読み直しの確かめに通る)
//  - 再読み込み(XRELOAD)・全体の取り込み(XBIND)・一部の取り込み(範囲は図面の中央の 1/10 四方)ができる(Phase 23b。時間)
// を確認する。図面の中身(名前・座標)は、ログに出さない。
import { describe, expect, it } from "vitest";
import { REAL_ENABLED, loadDrawing, readManifest } from "../../regression/loadDrawing";
import { createDocument } from "../../core/model/document";
import { defaultDimensionStyleTable } from "../../core/dimension/dimensionStyle";
import { defaultTextStyleTable } from "../../core/text/textStyle";
import { expandInsert } from "../../core/block/blockGeometry";
import { distanceFromEntity } from "../../core/selection/Selection";
import { flattenVisibleEntitiesNear } from "../../core/snap/insertLeaves";
import type { ProjectContent } from "../../core/project/projectFormat";
import type { CadEntity, CadInsert } from "../../types/cad";
import { buildProjectFile, readProjectFile } from "../project/projectFile";
import { exportDxf } from "../dxf/export/exportDxf";
import { referenceFromDxfBytes } from "./loadReference";
import { DocumentSession } from "../../app/document/documentSession";
import { bindReference, bindReferencePart, reloadReference } from "../../app/document/references";
import { computeAllEntityBounds } from "../../core/spatial/entityBounds";

const manifest = REAL_ENABLED ? readManifest() : [];
const ms = (started: number) => Math.round(performance.now() - started);

describe.skipIf(!REAL_ENABLED || manifest.length === 0)("real drawings as external references (local only)", () => {
  manifest.forEach((entry, n) => {
    it(`${entry.name}`, async () => {
      const loaded = await loadDrawing(entry.path);
      let started = performance.now();
      const reference = referenceFromDxfBytes(loaded.dxfBytes, `ref${n}.${loaded.isDwg ? "dwg" : "dxf"}`, loaded.isDwg, `REF${n}`);
      const buildMs = ms(started);
      expect(reference.block.entities.length).toBeGreaterThan(0);

      const placement = { id: "x1", type: "INSERT", layer: "0", color: "#ffffff", block: reference.block, position: { x: 0, y: 0 }, rotation: 0.3, scale: 1, xref: { hidden: false, locked: false } } as CadInsert & CadEntity;
      started = performance.now();
      const leaves = expandInsert(placement);
      const expandMs = ms(started);
      const visible = new Set(["0"]);
      const probe = leaves.find((leaf) => leaf.type === "LINE");
      const at = probe !== undefined && probe.type === "LINE" ? probe.start : { x: 0, y: 0 };
      const box = { minX: at.x - 10, minY: at.y - 10, maxX: at.x + 10, maxY: at.y + 10 };
      started = performance.now();
      const firstNear = flattenVisibleEntitiesNear([placement], visible, box).length;
      const snapFirstMs = ms(started);
      started = performance.now();
      flattenVisibleEntitiesNear([placement], visible, box);
      const snapNextMs = ms(started);
      started = performance.now();
      const distance = distanceFromEntity(placement, at);
      const pickMs = ms(started);
      expect(firstNear).toBeGreaterThan(0);
      expect(distance).toBeLessThan(1e-6);

      const document = createDocument({ layers: [{ name: "0", color: "#ffffff", visible: true }], entities: [placement], references: [reference] });
      const content: ProjectContent = { document, styles: { text: defaultTextStyleTable(), dimension: defaultDimensionStyleTable() }, source: null, savedAt: "" };
      started = performance.now();
      const built = buildProjectFile(content, null);
      const saveMs = ms(started);
      started = performance.now();
      const read = readProjectFile(built.bytes);
      const openMs = ms(started);
      expect(read.notes).toEqual([]);
      expect(read.content.document.references[0].block.entities.length).toBe(reference.block.entities.length);

      started = performance.now();
      const bound = exportDxf({ content, sourceBytes: null, version: "AC1024", xrefModes: { [reference.name]: "bind" } });
      const bindMs = ms(started);
      started = performance.now();
      const external = exportDxf({ content, sourceBytes: null, version: "AC1024", xrefModes: { [reference.name]: "external" } });
      const externalMs = ms(started);
      expect(external.bytes.length).toBeLessThan(bound.bytes.length);

      // 再読み込み(同じ図面を、別の印として読み直したもの)・一部の取り込み・全体の取り込み
      const session = new DocumentSession(document);
      // 中身は同じで、バイト列だけ違うもの(末尾に改行を1つ足す)。同じバイト列は「変更がありません」と断られる
      const revisedBytes = new Uint8Array(reference.bytes.byteLength + 1);
      revisedBytes.set(reference.bytes);
      revisedBytes[reference.bytes.byteLength] = 0x0a;
      const again = { ...reference, bytes: revisedBytes, fingerprint: `${reference.fingerprint}-rev`, block: { ...reference.block } };
      started = performance.now();
      const reloaded = reloadReference(session, reference.name, again);
      const reloadMs = ms(started);
      expect(reloaded.ok).toBe(true);
      const [minX, minY, maxX, maxY] = computeAllEntityBounds([placement]);
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const half = Math.max(maxX - minX, maxY - minY) / 20;
      started = performance.now();
      const part = bindReferencePart(session, { id: "x1", box: { min: { x: cx - half, y: cy - half }, max: { x: cx + half, y: cy + half } }, mode: "crossing" });
      const partMs = ms(started);
      const partCount = part.ids?.length ?? 0;
      started = performance.now();
      const whole = bindReference(session, reference.name);
      const wholeMs = ms(started);
      expect(whole.ok).toBe(true);
      expect(session.document.blocks[0].entities.length).toBe(reference.block.entities.length);

      console.log(
        `[xref ${n}] reload ${reloadMs}ms, part ${partMs}ms (${partCount} taken), whole bind ${wholeMs}ms`,
      );
      console.log(
        `[xref ${n}] leaves ${reference.block.entities.length} / DXF ${(loaded.dxfBytes.length / 1024 / 1024).toFixed(1)}MB: build ${buildMs}ms, expand ${expandMs}ms, snap ${snapFirstMs}ms → ${snapNextMs}ms, pick ${pickMs}ms, ` +
          `save ${saveMs}ms (${(built.bytes.length / 1024 / 1024).toFixed(1)}MB), open ${openMs}ms, DXF bind ${bindMs}ms, external ${externalMs}ms`,
      );
    }, 600_000);
  });
});
