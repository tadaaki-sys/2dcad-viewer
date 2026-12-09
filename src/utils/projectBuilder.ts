// プロジェクトファイルを、ワーカーで作る(Phase 21)。保存と自動バックアップが使う。ワーカーは1つを使い回し、依頼は順に処理する。
import type { ProjectContent } from "../core/project/projectFormat";
import type { BuildProjectOptions } from "../io/project/projectFile";
import type { ProjectWorkerRequest, ProjectWorkerResponse } from "../io/project/projectWorkerProtocol";

export type BuiltProject = { bytes: Uint8Array; entityCount: number; elapsedMs: number };

type Pending = { resolve: (built: BuiltProject) => void; reject: (error: Error) => void };

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function failAll(message: string) {
  for (const entry of pending.values()) entry.reject(new Error(message));
  pending.clear();
}

function getWorker(): Worker {
  if (worker !== null) return worker;
  const created = new Worker(new URL("../io/project/project.worker.ts", import.meta.url), { type: "module" });
  created.onmessage = (event: MessageEvent<ProjectWorkerResponse>) => {
    const response = event.data;
    const entry = pending.get(response.id);
    if (entry === undefined) return;
    pending.delete(response.id);
    if (response.type === "built") entry.resolve({ bytes: response.bytes, entityCount: response.entityCount, elapsedMs: response.elapsedMs });
    else entry.reject(new Error(response.message));
  };
  created.onerror = (event) => {
    // ワーカーが落ちた(メモリ不足など)。待っている依頼を、すべて失敗にして、次の依頼では作り直す
    event.preventDefault();
    created.terminate();
    if (worker === created) worker = null;
    failAll(`保存の処理が止まりました${event.message ? `(${event.message})` : ""}。図面が大きすぎる可能性があります`);
  };
  worker = created;
  return created;
}

/**
 * プロジェクトファイルのバイト列を作る(読み戻して確かめたもの)。作れなければ、理由の付いた Error。
 * 図面(content)と元の DXF(source)は、ワーカーへコピーして渡す(画面の側の図面は、そのまま使える)
 */
export function buildProjectInWorker(content: ProjectContent, source: Uint8Array | null, options: BuildProjectOptions = {}): Promise<BuiltProject> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    const request: ProjectWorkerRequest = { type: "build", id, content, source, options };
    try {
      getWorker().postMessage(request);
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
