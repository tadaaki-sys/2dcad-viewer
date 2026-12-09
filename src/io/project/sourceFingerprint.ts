// 取り込んだ図形と元の DXF の印(Phase 21)を、元データから作る。DXF・DWG を開いたとき(ワーカー)と、
// プロジェクトを開いて埋め込んだ DXF を読み直したときで、同じ作り方にする
import { importFingerprint } from "../../core/project/importFingerprint";
import type { CadEntity } from "../../types/cad";
import type { DxfSource } from "../dxf/source";

/** 図形ごとの元の記録の位置(元の DXF の中の記録。分からなければ -1)。元データ・対応表が無ければ null */
export function recordsOfEntities(entityCount: number, source: DxfSource | null): Int32Array | null {
  if (source === null || source.recordOfParserEntity === null) return null;
  const records = new Int32Array(entityCount);
  for (let i = 0; i < entityCount; i++) {
    const parserIndex = i < source.origin.parserIndex.length ? source.origin.parserIndex[i] : -1;
    records[i] = parserIndex >= 0 && parserIndex < source.recordOfParserEntity.length ? source.recordOfParserEntity[parserIndex] : -1;
  }
  return records;
}

/** 取り込んだ図形・元データ・元の DXF のバイト列の印 */
export function sourceFingerprint(entities: ReadonlyArray<Pick<CadEntity, "id" | "type">>, source: DxfSource | null, bytes: Uint8Array): string {
  return importFingerprint(entities, recordsOfEntities(entities.length, source), bytes);
}
