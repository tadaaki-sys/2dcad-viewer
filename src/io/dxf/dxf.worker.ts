/// <reference lib="webworker" />
import { sourceFingerprint } from "../project/sourceFingerprint";
import { openProjectBytes } from "../project/openProject";
import { looksLikeZip } from "../project/projectPackage";
import { convertDxfBytes, parserEntityRefsOf } from "./convertDxfBytes";
import { detectDwgVersion } from "./dwgFormat";
import { convertDwgToDxfBuffer } from "./dwgToDxf";
import { buildDxfSource, transferablesOf } from "./source";
import type { DxfSource } from "./source";
import type {
  DxfWorkerErrorMessage,
  DxfWorkerProgressMessage,
  DxfWorkerProjectMessage,
  DxfWorkerRequest,
  DxfWorkerSourceMessage,
  DxfWorkerSuccessMessage,
} from "./dxfWorkerProtocol";

const ctx = self as unknown as DedicatedWorkerGlobalScope;

// 読み込み〜解析〜変換でファイルサイズの数倍のメモリを使うため、現実的な上限を設ける
const MAX_FILE_BYTES = 512 * 1024 * 1024;

function postProgress(stage: DxfWorkerProgressMessage["stage"], entityCount: number | null) {
  const message: DxfWorkerProgressMessage = { type: "progress", stage, entityCount };
  ctx.postMessage(message);
}

/** DXF・DWG を開く(図面を先に送り、元データは、表示のあとに送る) */
async function openDrawing(buffer: ArrayBuffer, startedAt: number) {
  // 拡張子ではなく先頭のバージョン識別子でDWGを判別し、DXFへ変換してから既存のDXF処理に流す
  const dwgVersion = detectDwgVersion(buffer);
  // 保存のために保持する元データ。DXFならファイルそのもの、DWGなら変換後のDXF
  let dxfBuffer: ArrayBuffer;
  if (dwgVersion) {
    console.log("[dxf.worker] DWG detected", dwgVersion);
    postProgress("dwgConverting", null);
    dxfBuffer = await convertDwgToDxfBuffer(buffer);
  } else {
    dxfBuffer = buffer;
  }

  postProgress("parsing", null);
  const { raw, model: cadModel, origin } = convertDxfBytes(dxfBuffer, { fromDwg: dwgVersion !== null, onParsed: (count) => postProgress("converting", count) });
  console.log("[dxf.worker] converted CadModel stats", cadModel.stats);

  postProgress("preparing", cadModel.stats.totalEntityCount);

  const successMessage: DxfWorkerSuccessMessage = {
    type: "success",
    cadModel,
    elapsedMs: performance.now() - startedAt,
  };
  // 範囲配列は大きいので、コピーせずメインスレッドへ所有権を移す
  ctx.postMessage(successMessage, [cadModel.entityBounds.buffer]);

  // 図面が表示されたあとに、元データ(バイト列、記録の索引、解析結果との対応表)を作って送る。
  // 作れなくても、ビューアの表示はそのまま続ける(編集が無効になるだけ)
  const sourceBytes = new Uint8Array(dxfBuffer);
  let source: DxfSource | null = null;
  try {
    source = buildDxfSource(sourceBytes, parserEntityRefsOf(raw), origin);
  } catch (sourceError) {
    console.warn("[dxf.worker] 元データを作れませんでした", sourceError);
  }
  // 取り込んだ図形と元の DXF の印(プロジェクトに保存して、開き直すときに確かめる。Phase 21)。バイト列を渡す前に計算する
  const fingerprint = sourceFingerprint(cadModel.entities, source, sourceBytes);
  const sourceMessage: DxfWorkerSourceMessage = { type: "source", source, sourceBytes, fingerprint, fromDwg: dwgVersion !== null };
  ctx.postMessage(sourceMessage, source ? transferablesOf(source) : [sourceBytes.buffer as ArrayBuffer]);
}

/** プロジェクトファイルを開く(Phase 21)。図面・スタイル・元データを、1つのメッセージで送る */
function openProject(bytes: Uint8Array, externalSource: Uint8Array | null, startedAt: number) {
  postProgress("projectReading", null);
  const opened = openProjectBytes(bytes, { externalSource, onSourceStage: (stage, count) => postProgress(stage, count) });
  postProgress("preparing", opened.content.document.entities.length);
  // 移行した(古い版の)ファイルは、移行前のバイト列も返す(画面の側が、バックアップに残す)
  const originalBytes = opened.migratedFrom === null ? null : bytes;
  const message: DxfWorkerProjectMessage = { type: "project", ...opened, originalBytes, elapsedMs: performance.now() - startedAt };
  const transfer = new Set<ArrayBuffer>(opened.source ? transferablesOf(opened.source) : []);
  if (opened.sourceBytes) transfer.add(opened.sourceBytes.buffer as ArrayBuffer);
  if (originalBytes && originalBytes.buffer !== opened.sourceBytes?.buffer) transfer.add(originalBytes.buffer as ArrayBuffer);
  ctx.postMessage(message, [...transfer]);
}

ctx.onmessage = async (event: MessageEvent<DxfWorkerRequest>) => {
  const startedAt = performance.now();
  try {
    const request = event.data;
    if (request.type === "openProject") {
      openProject(request.bytes, request.externalSource, startedAt);
      return;
    }
    postProgress("reading", null);
    if (request.file.size > MAX_FILE_BYTES) {
      throw new Error(`ファイルが大きすぎます(${Math.round(request.file.size / 1024 / 1024)}MB)。${MAX_FILE_BYTES / 1024 / 1024}MBまでのファイルに対応しています。`);
    }
    const buffer = await request.file.arrayBuffer();
    // プロジェクトファイル(ZIP)は、拡張子ではなく先頭の印で見分ける
    const head = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
    if (looksLikeZip(head)) {
      openProject(new Uint8Array(buffer), null, startedAt);
      return;
    }
    await openDrawing(buffer, startedAt);
  } catch (error) {
    const errorMessage: DxfWorkerErrorMessage = {
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    };
    ctx.postMessage(errorMessage);
  }
};
