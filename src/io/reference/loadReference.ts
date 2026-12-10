// 外部参照(XREF。Phase 23)のファイルを読み込み、外部参照の定義にする。ワーカーの中で動く(画面には依存しない)。
// 図面を開くときと同じ手順(DWG は DXF に変換し、DXF を内部の図形にする)で読む。プロジェクトを開くときは、埋め込んだ DXF を、同じ手順で読み直す。
import { buildReference } from "../../core/reference/referenceRules";
import type { CadReference } from "../../types/cad";
import { convertDxfBytes } from "../dxf/convertDxfBytes";
import { detectDwgVersion } from "../dxf/dwgFormat";
import { convertDwgToDxfBuffer } from "../dxf/dwgToDxf";

/** 外部参照にできるファイルの大きさの上限(図面を開くときと同じ) */
export const MAX_REFERENCE_FILE_BYTES = 512 * 1024 * 1024;

/** 外部参照を読めない理由 */
export class ReferenceLoadError extends Error {}

/**
 * DXF のバイト列(DWG なら、変換したもの)から、外部参照の定義を作る。name は仮の名前(画面の側が、図面に合わせて付け直す)。
 * fromDwg = DWG から変換した DXF か(レイヤーのオフの印の読み方が変わる)
 */
export function referenceFromDxfBytes(dxfBytes: Uint8Array, fileName: string, fromDwg: boolean, name: string): CadReference {
  const own = dxfBytes.byteOffset === 0 && dxfBytes.byteLength === dxfBytes.buffer.byteLength ? dxfBytes : dxfBytes.slice();
  const { model } = convertDxfBytes(own.buffer as ArrayBuffer, { fromDwg });
  const built = buildReference({ fileName, fromDwg, bytes: own, entities: model.entities, layers: model.layers }, name);
  if (!built.ok) throw new ReferenceLoadError(built.error);
  return built.value;
}

/** 外部のファイル(DXF・DWG。先頭の印で見分ける)を読み込み、外部参照の定義にする */
export async function referenceFromFileBytes(buffer: ArrayBuffer, fileName: string, name: string): Promise<CadReference> {
  if (buffer.byteLength > MAX_REFERENCE_FILE_BYTES) {
    throw new ReferenceLoadError(`ファイルが大きすぎます(${Math.round(buffer.byteLength / 1024 / 1024)}MB。${MAX_REFERENCE_FILE_BYTES / 1024 / 1024}MBまで)`);
  }
  const head = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
  if (head.length >= 2 && head[0] === 0x50 && head[1] === 0x4b) throw new ReferenceLoadError("プロジェクトファイルは、外部参照にできません(DXF・DWG を選んでください)");
  const dwg = detectDwgVersion(buffer) !== null;
  const dxfBuffer = dwg ? await convertDwgToDxfBuffer(buffer) : buffer;
  return referenceFromDxfBytes(new Uint8Array(dxfBuffer), fileName, dwg, name);
}
