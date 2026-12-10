// 外部参照のファイルの読み込み(Phase 23)を、ワーカーで行う。ワーカーは1つを使い回し、依頼は順に処理する。
import type { CadReference } from "../types/cad";
import type { ReferenceWorkerRequest, ReferenceWorkerResponse } from "../io/reference/referenceWorkerProtocol";

export type LoadedReference = { reference: CadReference; elapsedMs: number };

type Pending = { resolve: (result: LoadedReference) => void; reject: (error: Error) => void };

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function getWorker(): Worker {
  if (worker !== null) return worker;
  const created = new Worker(new URL("../io/reference/reference.worker.ts", import.meta.url), { type: "module" });
  created.onmessage = (event: MessageEvent<ReferenceWorkerResponse>) => {
    const response = event.data;
    const entry = pending.get(response.id);
    if (entry === undefined) return;
    pending.delete(response.id);
    if (response.type === "loaded") entry.resolve({ reference: response.reference, elapsedMs: response.elapsedMs });
    else entry.reject(new Error(response.message));
  };
  created.onerror = (event) => {
    // ワーカーが落ちた(メモリ不足など)。待っている依頼を、すべて失敗にして、次の依頼では作り直す
    event.preventDefault();
    created.terminate();
    if (worker === created) worker = null;
    for (const entry of pending.values()) entry.reject(new Error(`外部参照の読み込みの処理が止まりました${event.message ? `(${event.message})` : ""}。ファイルが大きすぎる可能性があります`));
    pending.clear();
  };
  worker = created;
  return created;
}

/** 外部参照のファイルを読み込み、外部参照の定義を作る(name は仮の名前)。読めなければ、理由の付いた Error */
export function loadReferenceInWorker(file: File, name: string): Promise<LoadedReference> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    const request: ReferenceWorkerRequest = { type: "load", id, file, name };
    try {
      getWorker().postMessage(request);
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
