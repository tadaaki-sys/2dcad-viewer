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
