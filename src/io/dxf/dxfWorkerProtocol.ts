import type { CadModel } from "../../types/cad";
import type { ProjectContent } from "../../core/project/projectFormat";
import type { DxfSource } from "./source";

export type DxfLoadingStage = "reading" | "projectReading" | "dwgConverting" | "parsing" | "converting" | "preparing";

/**
 * parse = ファイルを開く(DXF・DWG・プロジェクトファイル。中身の先頭の印で見分ける)。
 * openProject = バイト列のプロジェクトを開く(自動バックアップからの復元。Phase 21)。externalSource = ZIP の外に保存した元の DXF
 */
export type DxfWorkerRequest =
  | { type: "parse"; file: File }
  | { type: "openProject"; bytes: Uint8Array; externalSource: Uint8Array | null };

export type DxfWorkerProgressMessage = {
  type: "progress";
  stage: DxfLoadingStage;
  entityCount: number | null;
};

export type DxfWorkerSuccessMessage = {
  type: "success";
  cadModel: CadModel;
  elapsedMs: number;
};

/**
 * 元のバイト列と記録の索引など。図面の表示を遅らせないよう、successの後に別のメッセージで送る。
 * 索引を作れなかった場合はnull(表示には影響せず、編集だけが無効になる)。
 * sourceBytes = 元の DXF(DWG なら変換後)。索引を作れなくても送る(プロジェクトに埋め込むため。Phase 21)。
 * fingerprint = 取り込んだ図形の並びの印。fromDwg = DWG から変換したか
 */
export type DxfWorkerSourceMessage = {
  type: "source";
  source: DxfSource | null;
  sourceBytes: Uint8Array;
  fingerprint: string;
  fromDwg: boolean;
};

/**
 * プロジェクトファイルを開いた(Phase 21)。
 * source = 埋め込んだ DXF から作り直した元データ(対応づけに失敗したら null)。sourceBytes = 埋め込んだ DXF(取り込んでいない図面は null)。
 * importedIds = 取り込んだ図形の ID の並び(元データの分類の添字の順。対応づけに失敗したら null = 取り込んだ図形は編集できない)。
 * mappingIssue = 対応づけに失敗した理由(画面に伝える)。migratedFrom = 古い版から移行したとき、その版。
 * originalBytes = 移行したときだけ、移行前のファイルのバイト列(バックアップに残すため)
 */
export type DxfWorkerProjectMessage = {
  type: "project";
  content: ProjectContent;
  source: DxfSource | null;
  sourceBytes: Uint8Array | null;
  importedIds: string[] | null;
  mappingIssue: string | null;
  migratedFrom: number | null;
  /** 知らせること(Phase 23: 外部参照を読み直すと、保存したときと違う中身になった、など) */
  notes: string[];
  originalBytes: Uint8Array | null;
  elapsedMs: number;
};

export type DxfWorkerErrorMessage = {
  type: "error";
  message: string;
};

export type DxfWorkerResponse = DxfWorkerProgressMessage | DxfWorkerSuccessMessage | DxfWorkerSourceMessage | DxfWorkerProjectMessage | DxfWorkerErrorMessage;
