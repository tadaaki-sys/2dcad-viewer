// DXF を書き出すワーカー(Phase 22)との、やりとりの形
import type { ProjectContent } from "../../../core/project/projectFormat";
import type { DxfExportMode, DxfExportResult } from "./exportDxf";
import type { DxfExportVersion } from "./dxfTemplate";
import type { XrefExportChoices } from "./dxfXrefs";

/** 書き出しの依頼。id は、返事との対応づけ。xrefModes = 外部参照(Phase 23)ごとの書き方 */
export type DxfExportWorkerRequest = {
  type: "export";
  id: number;
  content: ProjectContent;
  sourceBytes: Uint8Array | null;
  version: DxfExportVersion;
  expectedMode?: DxfExportMode;
  xrefModes?: XrefExportChoices;
};

/** 書き出した(bytes)か、書き出せなかった(message = 理由。verification = 読み直しの確かめで違いが見つかった) */
export type DxfExportWorkerResponse =
  | { type: "exported"; id: number; bytes: Uint8Array; mode: DxfExportMode; notes: string[]; counts: DxfExportResult["counts"]; elapsedMs: number }
  | { type: "error"; id: number; message: string; verification: boolean };
