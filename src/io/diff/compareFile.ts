// 図面差分(DIFF。Phase 33)の比べる相手のファイルを読み、図形の並びにする。ワーカーの中で動く(画面には依存しない)。
// プロジェクト(.cadproj)・DXF・DWG を、先頭の印で見分ける。図面を開くときと同じ手順で読む(DWG は DXF に変換する)。
import type { CadEntity } from "../../types/cad";
import { convertDxfBytes } from "../dxf/convertDxfBytes";
import { detectDwgVersion } from "../dxf/dwgFormat";
import { convertDwgToDxfBuffer } from "../dxf/dwgToDxf";
import { readProjectFile } from "../project/projectFile";
import { looksLikeZip } from "../project/projectPackage";

/** 比べる相手にできるファイルの大きさの上限(図面を開くときと同じ) */
export const MAX_COMPARE_FILE_BYTES = 512 * 1024 * 1024;

export type CompareFileKind = "project" | "dxf" | "dwg";

export type CompareFile = { entities: CadEntity[]; kind: CompareFileKind };

/** 比べる相手を読めない理由 */
export class CompareFileError extends Error {}

/** ファイルのバイト列から、比べる相手の図形を読む。読めなければ、理由の付いた Error */
export async function readCompareFile(buffer: ArrayBuffer): Promise<CompareFile> {
  if (buffer.byteLength > MAX_COMPARE_FILE_BYTES) {
    throw new CompareFileError(`ファイルが大きすぎます(${Math.round(buffer.byteLength / 1024 / 1024)}MB。${MAX_COMPARE_FILE_BYTES / 1024 / 1024}MBまで)`);
  }
  const bytes = new Uint8Array(buffer);
  if (looksLikeZip(bytes.subarray(0, 4))) {
    // 元の DXF は読み直さない(図形は、プロジェクトに保存したものを使う)
    const read = readProjectFile(bytes, { skipSource: true });
    return { entities: read.content.document.entities.slice(), kind: "project" };
  }
  const dwg = detectDwgVersion(buffer) !== null;
  const dxfBuffer = dwg ? await convertDwgToDxfBuffer(buffer) : buffer;
  const { model } = convertDxfBytes(dxfBuffer, { fromDwg: dwg });
  return { entities: model.entities.slice(), kind: dwg ? "dwg" : "dxf" };
}
