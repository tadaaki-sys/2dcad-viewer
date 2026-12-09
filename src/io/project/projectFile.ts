// プロジェクトファイル(Phase 21)を作る・読む。画面にも保存先にも依存しない(ワーカーの中でも動く)。
//
// 作る(保存。要件 #75 の「Validate」): 図面を、読み込みの検査を通した形にそろえてから JSON にし、ZIP にまとめる。
// まとめたバイト列を、読み込みと同じ処理で読み戻し、同じ JSON になること(と、元の DXF が同じであること)を確かめる。
// 食い違えば、ファイルに書かない(ProjectSaveError)。
// 読む: ZIP を解き、版を確かめて移行し(要件 #78)、中身を確かめる。どこかで失敗すれば、ProjectReadError(元のファイルは変えない)。
import { JsonFormatError } from "../../core/model/entityJson";
import type { CadDocument } from "../../core/model/document";
import { parseProject, projectToJson, serializeProject } from "../../core/project/projectFormat";
import type { ProjectContent } from "../../core/project/projectFormat";
import { migrateProject } from "../../core/project/projectMigration";
import type { ProjectMigration } from "../../core/project/projectMigration";
import { packProject, ProjectPackageError, unpackProject } from "./projectPackage";

/** 保存できない理由(ファイルには、まだ何も書いていない) */
export class ProjectSaveError extends Error {}
/** 開けない理由 */
export class ProjectReadError extends Error {}

/** 作ったプロジェクトファイル */
export type BuiltProjectFile = { bytes: Uint8Array; entityCount: number };

/**
 * 2つの図面の骨組み(図形の ID と種類の並び・レイヤー名・ブロック名と中身の数・グループ)が同じか。
 * 違えば、最初の違いを返す(同じなら null)。保存の形にそろえる処理が、図形を落としたり並べ替えたりしていないことを確かめる
 */
export function documentSkeletonDifference(a: CadDocument, b: CadDocument): string | null {
  if (a.entities.length !== b.entities.length) return `図形の数が違います(${a.entities.length} → ${b.entities.length})`;
  for (let i = 0; i < a.entities.length; i++) {
    if (a.entities[i].id !== b.entities[i].id || a.entities[i].type !== b.entities[i].type) return `図形 ${a.entities[i].id} が、同じ位置にありません`;
  }
  if (a.layers.length !== b.layers.length || a.layers.some((layer, i) => layer.name !== b.layers[i].name)) return "レイヤーの並びが違います";
  if (a.blocks.length !== b.blocks.length || a.blocks.some((block, i) => block.name !== b.blocks[i].name || block.entities.length !== b.blocks[i].entities.length)) return "ブロックの並びが違います";
  if (a.groups.length !== b.groups.length || a.groups.some((group, i) => group.name !== b.groups[i].name || group.ids.length !== b.groups[i].ids.length)) return "グループが違います";
  return null;
}

function sameBytes(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * 保存の形にそろえる(読み込みの検査を通す。色の小文字・属性のタグの大文字など、読み込みと同じ形になる)。
 * 図面が、読み込みの検査を通らない(保存しても開けない)ときは、ProjectSaveError
 */
export function normalizeProjectContent(content: ProjectContent): ProjectContent {
  let normalized: ProjectContent;
  try {
    normalized = parseProject(projectToJson(content));
  } catch (error) {
    if (error instanceof JsonFormatError) throw new ProjectSaveError(`図面を、保存できる形にできません(${error.message})`);
    throw error;
  }
  const difference = documentSkeletonDifference(content.document, normalized.document);
  if (difference !== null) throw new ProjectSaveError(`保存の形にすると、図面が変わってしまいます(${difference})`);
  return { ...normalized, savedAt: content.savedAt };
}

/**
 * 作るときの指定。verify(既定 true) = 読み戻して確かめる。
 * embedSource(既定 true) = 元の DXF を ZIP に入れる。false は自動バックアップ用(元の DXF は、別に1回だけ保存する。source は使わないので null でよい)
 */
export type BuildProjectOptions = { verify?: boolean; embedSource?: boolean };

/**
 * プロジェクトファイルのバイト列を作る。verify(既定は true)なら、作ったバイト列を読み戻して、同じ内容になることを確かめる。
 * source = 取り込んだ元の DXF(DXF・DWG から開いた図面だけ。content.source と一緒に渡す)
 */
export function buildProjectFile(content: ProjectContent, source: Uint8Array | null, options: BuildProjectOptions = {}): BuiltProjectFile {
  const embedSource = options.embedSource !== false;
  if (embedSource) {
    if ((content.source === null) !== (source === null)) throw new ProjectSaveError("元の DXF の情報と、中身が合いません");
    if (content.source !== null && source !== null && content.source.byteLength !== source.byteLength) throw new ProjectSaveError("元の DXF の大きさが、情報と合いません");
  }
  const normalized = normalizeProjectContent(content);
  const text = serializeProject(normalized);
  const bytes = packProject(text, embedSource ? source : null);
  if (options.verify !== false) {
    let readBack: ReadProjectFile;
    try {
      readBack = readProjectFile(bytes, { skipSource: !embedSource });
    } catch (error) {
      throw new ProjectSaveError(`保存する内容を読み戻せませんでした(${error instanceof Error ? error.message : String(error)})`);
    }
    if (serializeProject(readBack.content) !== text) throw new ProjectSaveError("保存する内容を読み戻すと、元と違う内容になりました");
    if (embedSource && !sameBytes(readBack.source, source)) throw new ProjectSaveError("保存する元の DXF を読み戻すと、元と違う内容になりました");
  }
  return { bytes, entityCount: normalized.document.entities.length };
}

/** 読んだプロジェクトファイル。migratedFrom = 古い版から移行したとき、その版(移行しなければ null) */
export type ReadProjectFile = { content: ProjectContent; source: Uint8Array | null; migratedFrom: number | null };

/**
 * 読むときの指定。migrations = 古い版からの移行(テスト用に差し替えられる)。
 * externalSource = ZIP の外に保存した元の DXF(自動バックアップ。ZIP の中に source.dxf があれば、そちらを使う)。
 * skipSource = 元の DXF を読まない(自動バックアップを作るときの確かめ。source は null になる)
 */
export type ReadProjectOptions = { migrations?: Readonly<Record<number, ProjectMigration>>; externalSource?: Uint8Array | null; skipSource?: boolean };

/** プロジェクトファイルを読む(ZIP を解く → 版の確かめと移行 → 中身の確かめ)。開けなければ ProjectReadError */
export function readProjectFile(bytes: Uint8Array, options: ReadProjectOptions = {}): ReadProjectFile {
  try {
    const unpacked = unpackProject(bytes);
    let json: unknown;
    try {
      json = JSON.parse(unpacked.projectJson);
    } catch {
      throw new ProjectReadError("project.json が、JSON として読めません");
    }
    const migration = migrateProject(json, options.migrations);
    const content = parseProject(migration.raw);
    let source: Uint8Array | null = null;
    if (content.source !== null && options.skipSource !== true) {
      source = unpacked.source ?? options.externalSource ?? null;
      if (source === null) throw new ProjectReadError("取り込んだ元の DXF(source.dxf)がありません");
      if (source.byteLength !== content.source.byteLength) throw new ProjectReadError("取り込んだ元の DXF(source.dxf)の大きさが、記録と違います");
    }
    return { content, source, migratedFrom: migration.migrated ? migration.from : null };
  } catch (error) {
    if (error instanceof ProjectReadError) throw error;
    if (error instanceof JsonFormatError || error instanceof ProjectPackageError) throw new ProjectReadError(error.message);
    throw error;
  }
}
