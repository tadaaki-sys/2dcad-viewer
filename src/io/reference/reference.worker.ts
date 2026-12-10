/// <reference lib="webworker" />
// 外部参照のファイルを読み込む(Phase 23)。大きな図面では数秒かかるので、ワーカーで行う。
import { referenceFromFileBytes } from "./loadReference";
import type { ReferenceWorkerRequest, ReferenceWorkerResponse } from "./referenceWorkerProtocol";

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (event: MessageEvent<ReferenceWorkerRequest>) => {
  const request = event.data;
  const startedAt = performance.now();
  try {
    const reference = await referenceFromFileBytes(await request.file.arrayBuffer(), request.file.name, request.name);
    const response: ReferenceWorkerResponse = { type: "loaded", id: request.id, reference, elapsedMs: performance.now() - startedAt };
    ctx.postMessage(response, [reference.bytes.buffer as ArrayBuffer]);
  } catch (error) {
    console.error("[reference worker] failed", error);
    const response: ReferenceWorkerResponse = { type: "error", id: request.id, message: error instanceof Error ? error.message : String(error) };
    ctx.postMessage(response);
  }
};
