// DXF の書き出し(Phase 22)を、ワーカーで行う。ワーカーは1つを使い回し、依頼は順に処理する。
import type { ProjectContent } from "../core/project/projectFormat";
import type { DxfExportVersion } from "../io/dxf/export/dxfTemplate";
import type { DxfExportMode } from "../io/dxf/export/exportDxf";
import type { XrefExportChoices } from "../io/dxf/export/dxfXrefs";
import type { DxfExportWorkerRequest, DxfExportWorkerResponse } from "../io/dxf/export/dxfExportWorkerProtocol";

export type ExportedDxf = Extract<DxfExportWorkerResponse, { type: "exported" }>;

type Pending = { resolve: (result: ExportedDxf) => void; reject: (error: Error) => void };

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function failAll(message: string) {
  for (const entry of pending.values()) entry.reject(new Error(message));
  pending.clear();
}

function getWorker(): Worker {
  if (worker !== null) return worker;
  const created = new Worker(new URL("../io/dxf/export/dxfExport.worker.ts", import.meta.url), { type: "module" });
  created.onmessage = (event: MessageEvent<DxfExportWorkerResponse>) => {
    const response = event.data;
    const entry = pending.get(response.id);
    if (entry === undefined) return;
    pending.delete(response.id);
    if (response.type === "exported") entry.resolve(response);
    else entry.reject(new Error(response.message));
  };
  created.onerror = (event) => {
    // ワーカーが落ちた(メモリ不足など)。待っている依頼を、すべて失敗にして、次の依頼では作り直す
    event.preventDefault();
    created.terminate();
    if (worker === created) worker = null;
    failAll(`DXF の書き出しの処理が止まりました${event.message ? `(${event.message})` : ""}。図面が大きすぎる可能性があります`);
  };
  worker = created;
  return created;
}

/**
 * DXF のバイト列を作る(書いた DXF を読み直して確かめたもの)。作れなければ、理由の付いた Error。
 * 図面(content)と元の DXF(sourceBytes)は、ワーカーへコピーして渡す(画面の側の図面は、そのまま使える)
 */
export function exportDxfInWorker(content: ProjectContent, sourceBytes: Uint8Array | null, version: DxfExportVersion, expectedMode?: DxfExportMode, xrefModes?: XrefExportChoices): Promise<ExportedDxf> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    const request: DxfExportWorkerRequest = { type: "export", id, content, sourceBytes, version, expectedMode, xrefModes };
    try {
      getWorker().postMessage(request);
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
