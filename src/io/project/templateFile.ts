// テンプレートファイル(.cadtmpl。Phase 28c)を作る・読む。形はプロジェクトファイル(Phase 21)と同じ。
// 作る: 図形・案件情報などを外した中身(core/template の templateContentOf)を、プロジェクトの保存と同じ検査・読み戻しの確かめつきで作る。
// 読む: プロジェクトの読み込みと同じ検査・版の移行を通し、図形などが入っていても外して、テンプレートの中身にする(取り込みで、顧客の図形が混ざらない)。
import type { ProjectContent } from "../../core/project/projectFormat";
import { MAX_TEMPLATE_BYTES, templateContentOf, templateSizeProblem } from "../../core/template/templateRules";
import { buildProjectFile, ProjectReadError, ProjectSaveError, readProjectFile } from "./projectFile";

/** テンプレートファイルのバイト列を作る(登録・書き出し)。作れなければ ProjectSaveError(何も保存しない) */
export function buildTemplateFile(content: ProjectContent): Uint8Array {
  const template = templateContentOf(content);
  const { bytes } = buildProjectFile(template, null);
  if (bytes.byteLength > MAX_TEMPLATE_BYTES) {
    throw new ProjectSaveError(`テンプレートが大きすぎます(${(bytes.byteLength / 1024 / 1024).toFixed(1)}MB。上限 ${MAX_TEMPLATE_BYTES / 1024 / 1024}MB)。ブロックの数を減らしてください`);
  }
  return bytes;
}

/** 読んだテンプレート。migratedFrom = 古い版から移行したとき、その版 */
export type ReadTemplateFile = { content: ProjectContent; migratedFrom: number | null; droppedEntities: number };

/** テンプレートファイルを読む(作成・取り込み)。読めなければ ProjectReadError */
export function readTemplateFile(bytes: Uint8Array): ReadTemplateFile {
  const tooLarge = templateSizeProblem(bytes.byteLength);
  if (tooLarge !== null) throw new ProjectReadError(tooLarge);
  const read = readProjectFile(bytes, { skipSource: true });
  return { content: templateContentOf(read.content), migratedFrom: read.migratedFrom, droppedEntities: read.content.document.entities.length };
}
