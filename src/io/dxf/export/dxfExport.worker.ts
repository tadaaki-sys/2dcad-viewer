/// <reference lib="webworker" />
// DXF を書き出す(Phase 22)。元の DXF の読み直し・書き込み・書いた DXF の読み直しの確かめは、大きな図面では数秒かかるので、ワーカーで行う。
// ファイルへの書き込みは、画面の側(File System Access API)。
import { DxfExportVerificationError, exportDxf } from "./exportDxf";
import type { DxfExportWorkerRequest, DxfExportWorkerResponse } from "./dxfExportWorkerProtocol";

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (event: MessageEvent<DxfExportWorkerRequest>) => {
  const request = event.data;
  const startedAt = performance.now();
  try {
    const result = exportDxf({ content: request.content, sourceBytes: request.sourceBytes, version: request.version, expectedMode: request.expectedMode, xrefModes: request.xrefModes });
    const response: DxfExportWorkerResponse = {
      type: "exported",
      id: request.id,
      bytes: result.bytes,
      mode: result.mode,
      notes: result.notes,
      counts: result.counts,
      elapsedMs: performance.now() - startedAt,
    };
    ctx.postMessage(response, [result.bytes.buffer as ArrayBuffer]);
  } catch (error) {
    console.error("[dxf export] failed", error);
    const response: DxfExportWorkerResponse = {
      type: "error",
      id: request.id,
      message: error instanceof Error ? error.message : String(error),
      verification: error instanceof DxfExportVerificationError,
    };
    ctx.postMessage(response);
  }
};
