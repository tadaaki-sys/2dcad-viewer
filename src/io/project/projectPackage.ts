// プロジェクトファイル(Phase 21)の入れ物: ZIP。中に project.json(図面など)と、source.dxf(取り込んだ元の DXF。DXF・DWG から開いた図面だけ)を入れる。
// 外部参照(Phase 23)の中身の DXF は、references/<番号>.dxf に入れる。
// 解凍ソフトで、中身を見られる。ZIP の読み書きは fflate(MIT)。画面には依存しない(ワーカーの中でも動く)。
import { unzipSync, zipSync } from "fflate";
import type { Unzipped, Zippable } from "fflate";
import { MAX_REFERENCES, REFERENCE_ENTRY_PATTERN } from "../../core/project/projectFormat";

/** 図面などの JSON の項目名 */
export const PROJECT_ENTRY = "project.json";
/** 取り込んだ元の DXF の項目名 */
export const SOURCE_ENTRY = "source.dxf";
/** 1つの項目の、解凍したあとの大きさの上限(壊れた・悪意のあるファイルで、メモリを使い果たさないように) */
export const MAX_ENTRY_BYTES = 1024 * 1024 * 1024;
/** 解凍する項目の合計の大きさの上限(外部参照の項目が多いファイルで、メモリを使い果たさないように。Phase 23) */
export const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;

/** 読み込みを断る理由 */
export class ProjectPackageError extends Error {}

/** ZIP の先頭の印(PK\x03\x04)で始まるか。DXF・DWG と、プロジェクトファイルの見分けに使う */
export function looksLikeZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/**
 * 圧縮の強さ。実図面(19万図形・元の DXF 64MB)で測ると、6 は 1 の約2倍の時間がかかり、小さくなるのは 2 割ほど(19MB → 16MB)。
 * 保存の待ち時間を優先して 1 にする(Phase 21 の測定)
 */
export const ZIP_LEVEL = 1;

/**
 * ZIP にまとめる。project.json を先に入れる。日時は固定する(同じ内容なら、同じバイト列になる。保存の確かめと、テストのため)。
 */
export function packProject(projectJson: string, source: Uint8Array | null, references: ReadonlyArray<{ entry: string; bytes: Uint8Array }> = []): Uint8Array {
  const mtime = new Date(1980, 0, 1);
  const files: Zippable = { [PROJECT_ENTRY]: [new TextEncoder().encode(projectJson), { level: ZIP_LEVEL, mtime }] };
  if (source !== null) files[SOURCE_ENTRY] = [source, { level: ZIP_LEVEL, mtime }];
  for (const { entry, bytes } of references) {
    if (!REFERENCE_ENTRY_PATTERN.test(entry) || files[entry] !== undefined) throw new ProjectPackageError(`外部参照の項目名が正しくありません: ${entry}`);
    files[entry] = [bytes, { level: ZIP_LEVEL, mtime }];
  }
  return zipSync(files);
}

/** 解いた ZIP の中身。references = 外部参照の中身の DXF(項目名 → バイト列) */
export type UnpackedProject = { projectJson: string; source: Uint8Array | null; references: ReadonlyMap<string, Uint8Array> };

/** CRC-32(ZIP・PNG と同じ多項式 0xEDB88320)の表 */
const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32(ZIP の項目の誤り検出に使う) */
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * ZIP の目録(中央ディレクトリ)に書かれた、項目ごとの CRC-32(名前 → 値)を読む。
 * fflate は、解いた中身の CRC を確かめない(圧縮データの 1 ビットが変わっても、解凍でき、JSON として読めれば、別の内容として開いてしまう)ので、自分で確かめる。
 * ZIP64(うちの保存は使わない)のときだけ null(確かめない)。目録が壊れている・曖昧(終端の記録が見つからない・範囲外・同じ名前の項目が 2 つ)なら、ProjectPackageError
 * (fflate が解凍できた ZIP で、目録が読めないのは、壊れているとき。確かめずに通すと、破損を見逃す)
 */
export function readCentralDirectoryCrcs(bytes: Uint8Array): Map<string, number> | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // 終端の記録(0x06054b50)を、後ろから探す。コメント(最大 65535 バイト)の中の偽の印を拾わないよう、コメントの長さがファイルの末尾と合うものだけを採る
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50 && i + 22 + view.getUint16(i + 20, true) === bytes.length) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ProjectPackageError("ZIP の目録(終端の記録)が見つかりません");
  const count = view.getUint16(end + 10, true);
  const size = view.getUint32(end + 12, true);
  let at = view.getUint32(end + 16, true);
  if (count === 0xffff || size === 0xffffffff || at === 0xffffffff) return null;
  const crcs = new Map<string, number>();
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || view.getUint32(at, true) !== 0x02014b50) throw new ProjectPackageError("ZIP の目録が壊れています");
    const crc = view.getUint32(at + 16, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    if (at + 46 + nameLength + extraLength + commentLength > end) throw new ProjectPackageError("ZIP の目録が壊れています(項目が範囲を超えています)");
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (crcs.has(name)) throw new ProjectPackageError(`ZIP に同じ名前の項目が複数あります: ${name}`);
    crcs.set(name, crc);
    at += 46 + nameLength + extraLength + commentLength;
  }
  return crcs;
}

/** ZIP を解く。project.json が無い・大きすぎる・壊れていれば、ProjectPackageError。知らない項目は読まない */
export function unpackProject(bytes: Uint8Array): UnpackedProject {
  if (!looksLikeZip(bytes)) throw new ProjectPackageError("プロジェクトファイル(ZIP)ではありません");
  let files: Unzipped;
  // 解凍する前に(ZIP の目録の値で)、外部参照の項目の数と、解凍したあとの合計の大きさを確かめる
  let referenceEntries = 0;
  let totalBytes = 0;
  try {
    files = unzipSync(bytes, {
      filter: (file) => {
        const isReference = REFERENCE_ENTRY_PATTERN.test(file.name);
        if (file.name !== PROJECT_ENTRY && file.name !== SOURCE_ENTRY && !isReference) return false;
        if (file.originalSize > MAX_ENTRY_BYTES) throw new ProjectPackageError(`${file.name} が大きすぎます(${Math.round(file.originalSize / 1024 / 1024)}MB)`);
        if (isReference && ++referenceEntries > MAX_REFERENCES) throw new ProjectPackageError(`外部参照の項目が多すぎます(${MAX_REFERENCES} 個まで)`);
        totalBytes += file.originalSize;
        if (totalBytes > MAX_TOTAL_BYTES) throw new ProjectPackageError(`解凍したあとの大きさが大きすぎます(${MAX_TOTAL_BYTES / 1024 / 1024 / 1024}GB まで)`);
        return true;
      },
    });
  } catch (error) {
    if (error instanceof ProjectPackageError) throw error;
    throw new ProjectPackageError(`ZIP として読めません: ${error instanceof Error ? error.message : String(error)}`);
  }
  // 解いた中身が、目録の CRC-32 と合うこと(ディスクの異常・転送の失敗で、中身が変わっていないこと)
  const expected = readCentralDirectoryCrcs(bytes);
  if (expected !== null) {
    for (const name of Object.keys(files)) {
      const crc = expected.get(name);
      if (crc === undefined || crc32(files[name]) !== crc) throw new ProjectPackageError(`${name} の中身が壊れています(誤り検出符号が合いません)`);
    }
  }
  const project = files[PROJECT_ENTRY];
  if (project === undefined) throw new ProjectPackageError(`${PROJECT_ENTRY} がありません`);
  let projectJson: string;
  try {
    projectJson = new TextDecoder("utf-8", { fatal: true }).decode(project);
  } catch {
    throw new ProjectPackageError(`${PROJECT_ENTRY} が UTF-8 の文字ではありません`);
  }
  const references = new Map<string, Uint8Array>();
  for (const name of Object.keys(files)) if (REFERENCE_ENTRY_PATTERN.test(name)) references.set(name, files[name]);
  return { projectJson, source: files[SOURCE_ENTRY] ?? null, references };
}
