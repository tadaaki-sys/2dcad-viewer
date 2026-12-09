/// <reference lib="webworker" />
// プロジェクトファイルを作る(保存・自動バックアップ。Phase 21)。大きな図面では数秒かかるので、画面を止めないよう、ワーカーで作る。
// 作ったバイト列は、読み戻して確かめてから返す(buildProjectFile)。ファイルへの書き込みは、画面の側(File System Access API)。
import { buildProjectFile } from "./projectFile";
import type { ProjectWorkerRequest, ProjectWorkerResponse } from "./projectWorkerProtocol";

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (event: MessageEvent<ProjectWorkerRequest>) => {
  const request = event.data;
  const startedAt = performance.now();
  try {
    const built = buildProjectFile(request.content, request.source, request.options);
    const response: ProjectWorkerResponse = { type: "built", id: request.id, bytes: built.bytes, entityCount: built.entityCount, elapsedMs: performance.now() - startedAt };
    ctx.postMessage(response, [built.bytes.buffer as ArrayBuffer]);
  } catch (error) {
    const response: ProjectWorkerResponse = { type: "error", id: request.id, message: error instanceof Error ? error.message : String(error) };
    ctx.postMessage(response);
  }
};
