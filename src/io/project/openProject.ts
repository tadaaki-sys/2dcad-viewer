// プロジェクトファイルを開く(Phase 21)。ワーカーの中で動く(画面には依存しない)。
// ファイルを読み(版の移行と中身の確かめを含む)、取り込んだ図面なら、埋め込んだ元の DXF を、取り込んだときと同じ手順で読み直す。
// 読み直した図形の並びの印が、保存したときの印と同じなら、取り込んだ図形を、元データ(記録の分類)と対応づけ直す
// (取り込んだ図形を、DXF から開いたときと同じように編集できる)。違えば、取り込んだ図形は編集できないものとして開く。
import { sourceFingerprint } from "./sourceFingerprint";
import type { ProjectContent } from "../../core/project/projectFormat";
import { convertDxfBytes, parserEntityRefsOf } from "../dxf/convertDxfBytes";
import { buildDxfSource } from "../dxf/source";
import type { DxfSource } from "../dxf/source";
import { readProjectFile } from "./projectFile";
import type { ReadProjectOptions } from "./projectFile";

export const MAPPING_CHANGED_REASON = "埋め込んだ元の DXF を読み直すと、保存したときと違う図形になりました(アプリの更新で、読み方が変わった可能性があります)";
export const MAPPING_FAILED_REASON = "埋め込んだ元の DXF を、読み直せませんでした";
export const SOURCE_INDEX_FAILED_REASON = "埋め込んだ元の DXF の、記録の索引を作れませんでした";

export type OpenedProject = {
  content: ProjectContent;
  source: DxfSource | null;
  sourceBytes: Uint8Array | null;
  importedIds: string[] | null;
  mappingIssue: string | null;
  migratedFrom: number | null;
  /** 知らせること(外部参照を読み直すと、保存したときと違う中身になった、など。Phase 23) */
  notes: string[];
};

/** バイト列が、自分だけの ArrayBuffer の全体か(ワーカーから、コピーせずに渡せるように) */
function ownBytes(bytes: Uint8Array): Uint8Array {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
}

/**
 * プロジェクトファイルを開く。開けなければ ProjectReadError(読み直しの失敗では、例外にせず、mappingIssue に理由を入れる)。
 * onSourceStage = 埋め込んだ DXF を読み直す段階(進み具合の表示のため)
 */
export function openProjectBytes(
  bytes: Uint8Array,
  options: ReadProjectOptions & { onSourceStage?: (stage: "parsing" | "converting", entityCount: number | null) => void } = {},
): OpenedProject {
  const read = readProjectFile(bytes, options);
  const opened: OpenedProject = { content: read.content, source: null, sourceBytes: null, importedIds: null, mappingIssue: null, migratedFrom: read.migratedFrom, notes: read.notes };
  const info = read.content.source;
  if (info === null || read.source === null) return opened;
  const sourceBytes = ownBytes(read.source);
  opened.sourceBytes = sourceBytes;
  try {
    options.onSourceStage?.("parsing", null);
    const converted = convertDxfBytes(sourceBytes.buffer as ArrayBuffer, { fromDwg: info.fromDwg, onParsed: (count) => options.onSourceStage?.("converting", count) });
    const source = buildDxfSource(sourceBytes, parserEntityRefsOf(converted.raw), converted.origin);
    // 保存したときと、同じ図形が・同じ記録から・同じ元の DXF からできたか
    if (sourceFingerprint(converted.model.entities, source, sourceBytes) !== info.fingerprint) {
      opened.mappingIssue = MAPPING_CHANGED_REASON;
      return opened;
    }
    if (source === null || source.recordOfParserEntity === null || source.classification === null) {
      opened.mappingIssue = SOURCE_INDEX_FAILED_REASON;
      opened.source = source;
      return opened;
    }
    opened.source = source;
    opened.importedIds = converted.model.entities.map((entity) => entity.id);
  } catch (error) {
    console.warn("[openProject] 埋め込んだ元の DXF を読み直せませんでした", error);
    opened.mappingIssue = MAPPING_FAILED_REASON;
  }
  return opened;
}
