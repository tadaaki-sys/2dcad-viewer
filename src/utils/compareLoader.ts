// 図面差分(DIFF。Phase 33)を、ワーカーで行う。ワーカーは 1 つを使い回し、依頼は順に処理する。
import type { DrawingDiff } from "../core/diff/drawingDiff";
import type { CadEntity } from "../types/cad";
import type { CompareFileKind } from "../io/diff/compareFile";
import type { CompareWorkerRequest, CompareWorkerResponse } from "../io/diff/compareWorkerProtocol";

export type ComparedDrawing = { diff: DrawingDiff; kind: CompareFileKind; loadMs: number; compareMs: number };

type Pending = { resolve: (result: ComparedDrawing) => void; reject: (error: Error) => void };

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function getWorker(): Worker {
  if (worker !== null) return worker;
  const created = new Worker(new URL("../io/diff/compare.worker.ts", import.meta.url), { type: "module" });
  created.onmessage = (event: MessageEvent<CompareWorkerResponse>) => {
    const response = event.data;
    const entry = pending.get(response.id);
    if (entry === undefined) return;
    pending.delete(response.id);
    if (response.type === "compared") entry.resolve({ diff: response.diff, kind: response.kind, loadMs: response.loadMs, compareMs: response.compareMs });
    else entry.reject(new Error(response.message));
  };
  created.onerror = (event) => {
    // ワーカーが落ちた(メモリ不足など)。待っている依頼を、すべて失敗にして、次の依頼では作り直す(読んだ相手も無くなる)
    event.preventDefault();
    created.terminate();
    if (worker === created) worker = null;
    for (const entry of pending.values()) entry.reject(new Error(`図面差分の処理が止まりました${event.message ? `(${event.message})` : ""}。ファイルが大きすぎる可能性があります`));
    pending.clear();
  };
  worker = created;
  return created;
}

/**
 * 比べる相手のファイル(プロジェクト・DXF・DWG)を読み、今の図面の図形と比べる。file = null なら、前に読んだ相手と比べ直す。
 * 比べられなければ、理由の付いた Error
 */
export function compareInWorker(file: File | null, current: readonly CadEntity[]): Promise<ComparedDrawing> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    const request: CompareWorkerRequest = { type: "compare", id, file, current };
    try {
      getWorker().postMessage(request);
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

/** 読んだ比べる相手を、ワーカーから捨てる(差分のパネルを閉じたとき) */
export function clearCompareWorker(): void {
  const request: CompareWorkerRequest = { type: "clear" };
  worker?.postMessage(request);
}
