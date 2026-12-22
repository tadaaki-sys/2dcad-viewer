/// <reference lib="webworker" />
// 図面差分(DIFF。Phase 33)。比べる相手のファイルを読み、今の図面と比べる。大きな図面では数秒かかるので、ワーカーで行う。
import { compareDrawings } from "../../core/diff/drawingDiff";
import { CompareFileError, MAX_COMPARE_FILE_BYTES, readCompareFile } from "./compareFile";
import type { CompareFile } from "./compareFile";
import type { CompareWorkerRequest, CompareWorkerResponse } from "./compareWorkerProtocol";

const ctx = self as unknown as DedicatedWorkerGlobalScope;

/** 前に読んだ比べる相手(比べ直すときに使う) */
let lastFile: CompareFile | null = null;

/**
 * 依頼は、届いた順に 1 つずつ処理する(読み込みを待つ間に次の依頼を受けると、捨てる依頼(clear)の後に、
 * 前の依頼が読み終えた相手を覚え直してしまうため)
 */
let queue: Promise<void> = Promise.resolve();

ctx.onmessage = (event: MessageEvent<CompareWorkerRequest>) => {
  const request = event.data;
  queue = queue.then(() => handle(request));
};

async function handle(request: CompareWorkerRequest): Promise<void> {
  if (request.type === "clear") {
    lastFile = null;
    return;
  }
  try {
    let started = performance.now();
    if (request.file !== null) {
      lastFile = null;
      // 大きすぎるファイルは、読み込む前に断る(全体をメモリに読んでから断らないように)
      if (request.file.size > MAX_COMPARE_FILE_BYTES) {
        throw new CompareFileError(`ファイルが大きすぎます(${Math.round(request.file.size / 1024 / 1024)}MB。${MAX_COMPARE_FILE_BYTES / 1024 / 1024}MBまで)`);
      }
      lastFile = await readCompareFile(await request.file.arrayBuffer());
    }
    if (lastFile === null) throw new CompareFileError("比べる相手がありません。DIFF で、ファイルを選び直してください");
    const loadMs = performance.now() - started;
    started = performance.now();
    const diff = compareDrawings(lastFile.entities, request.current);
    const response: CompareWorkerResponse = { type: "compared", id: request.id, diff, kind: lastFile.kind, loadMs, compareMs: performance.now() - started };
    ctx.postMessage(response);
  } catch (error) {
    console.error("[compare worker] failed", error);
    const response: CompareWorkerResponse = { type: "error", id: request.id, message: error instanceof Error ? error.message : String(error) };
    ctx.postMessage(response);
  }
}
