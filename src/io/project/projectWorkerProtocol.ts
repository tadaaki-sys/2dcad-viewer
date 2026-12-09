// プロジェクトファイルを作るワーカー(Phase 21)との、やりとりの形
import type { ProjectContent } from "../../core/project/projectFormat";
import type { BuildProjectOptions } from "./projectFile";

/** 作る依頼。id は、返事との対応づけ */
export type ProjectWorkerRequest = { type: "build"; id: number; content: ProjectContent; source: Uint8Array | null; options: BuildProjectOptions };

/** 作った(bytes)か、作れなかった(message = 理由) */
export type ProjectWorkerResponse =
  | { type: "built"; id: number; bytes: Uint8Array; entityCount: number; elapsedMs: number }
  | { type: "error"; id: number; message: string };
