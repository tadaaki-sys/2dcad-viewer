// 外部参照の読み込みのワーカー(Phase 23)との、やり取りの型
import type { CadReference } from "../../types/cad";

export type ReferenceWorkerRequest = { type: "load"; id: number; file: File; name: string };

export type ReferenceWorkerResponse =
  | { type: "loaded"; id: number; reference: CadReference; elapsedMs: number }
  | { type: "error"; id: number; message: string };
