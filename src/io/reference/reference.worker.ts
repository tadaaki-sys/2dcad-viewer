/// <reference lib="webworker" />
// 外部参照のファイルを読み込む(Phase 23)。大きな図面では数秒かかるので、ワーカーで行う。
import { MAX_REFERENCE_FILE_BYTES, ReferenceLoadError, referenceFromFileBytes } from "./loadReference";
import type { ReferenceWorkerRequest, ReferenceWorkerResponse } from "./referenceWorkerProtocol";

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (event: MessageEvent<ReferenceWorkerRequest>) => {
  const request = event.data;
  const startedAt = performance.now();
  try {
    // 大きすぎるファイルは、読み込む前に断る(全体をメモリに読んでから断らないように)
    if (request.file.size > MAX_REFERENCE_FILE_BYTES) {
      throw new ReferenceLoadError(`ファイルが大きすぎます(${Math.round(request.file.size / 1024 / 1024)}MB。${MAX_REFERENCE_FILE_BYTES / 1024 / 1024}MBまで)`);
    }
    const reference = await referenceFromFileBytes(await request.file.arrayBuffer(), request.file.name, request.name);
    const response: ReferenceWorkerResponse = { type: "loaded", id: request.id, reference, elapsedMs: performance.now() - startedAt };
    ctx.postMessage(response, [reference.bytes.buffer as ArrayBuffer]);
  } catch (error) {
    console.error("[reference worker] failed", error);
    const response: ReferenceWorkerResponse = { type: "error", id: request.id, message: error instanceof Error ? error.message : String(error) };
    ctx.postMessage(response);
  }
};
