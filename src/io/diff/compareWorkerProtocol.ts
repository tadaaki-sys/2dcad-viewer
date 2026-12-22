// 図面差分(DIFF。Phase 33)のワーカーとの、やり取りの型。
// ワーカーが、比べる相手のファイルを読み、今の図面の図形(写し)と比べる(大きな図面では数秒かかるので、画面を止めないように)。
// file = null なら、前に読んだ相手と比べ直す(相手は、clear まで、ワーカーが持っておく)
import type { DrawingDiff } from "../../core/diff/drawingDiff";
import type { CadEntity } from "../../types/cad";
import type { CompareFileKind } from "./compareFile";

export type CompareWorkerRequest =
  | { type: "compare"; id: number; file: File | null; current: readonly CadEntity[] }
  | { type: "clear" };

export type CompareWorkerResponse =
  | { type: "compared"; id: number; diff: DrawingDiff; kind: CompareFileKind; loadMs: number; compareMs: number }
  | { type: "error"; id: number; message: string };
