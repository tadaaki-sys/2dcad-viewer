// PDF の書き出し(Phase 25)を、ワーカーで行う。ワーカーは 1 つを使い回し、依頼は順に処理する。
// 埋め込むフォント(BIZ UDゴシック)は、最初の書き出しのときに読み込んで、覚えておく(画面を開いただけでは読まない)。
import type { PlotModel, PlotSheet } from "../io/pdf/plotSheet";
import type { PdfWorkerRequest, PdfWorkerResponse } from "../io/pdf/pdfWorkerProtocol";

export type PlottedPdf = Extract<PdfWorkerResponse, { type: "plotted" }>;

type Pending = { resolve: (result: PlottedPdf) => void; reject: (error: Error) => void };

/** 埋め込むフォントの場所(public/fonts) */
export const PDF_FONT_PATH = "fonts/BIZUDGothic-Regular.ttf";

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
let fontPromise: Promise<Uint8Array> | null = null;

function failAll(message: string) {
  for (const entry of pending.values()) entry.reject(new Error(message));
  pending.clear();
}

function getWorker(): Worker {
  if (worker !== null) return worker;
  const created = new Worker(new URL("../io/pdf/pdf.worker.ts", import.meta.url), { type: "module" });
  created.onmessage = (event: MessageEvent<PdfWorkerResponse>) => {
    const response = event.data;
    const entry = pending.get(response.id);
    if (entry === undefined) return;
    pending.delete(response.id);
    if (response.type === "plotted") entry.resolve(response);
    else entry.reject(new Error(response.message));
  };
  created.onerror = (event) => {
    event.preventDefault();
    created.terminate();
    if (worker === created) worker = null;
    failAll(`PDF の書き出しの処理が止まりました${event.message ? `(${event.message})` : ""}。図面が大きすぎる可能性があります`);
  };
  // 返事を受け取れなかった(データを復元できない)ときも、待っている書き出しを終わらせる(書き出し中のままにしない)
  created.onmessageerror = () => {
    created.terminate();
    if (worker === created) worker = null;
    failAll("PDF の書き出しの処理から、結果を受け取れませんでした");
  };
  worker = created;
  return created;
}

/** 埋め込むフォントを読む(1 度だけ。失敗したら、次にまた読む) */
export function loadPdfFont(): Promise<Uint8Array> {
  if (fontPromise === null) {
    const url = `${import.meta.env.BASE_URL}${PDF_FONT_PATH}`;
    fontPromise = fetch(url)
      .then(async (response) => {
        if (!response.ok) throw new Error(`PDF に埋め込むフォントを読めませんでした(${response.status})`);
        return new Uint8Array(await response.arrayBuffer());
      })
      .catch((error: unknown) => {
        fontPromise = null;
        throw error instanceof Error ? error : new Error(String(error));
      });
  }
  return fontPromise;
}

/** 文字を含むか(含まなければ、フォントを読まない) */
export function modelHasText(model: PlotModel): boolean {
  return model.entities.some((entity) => entity.type === "TEXT" || entity.type === "DIMENSION" || entity.type === "INSERT");
}

/** PDF のバイト列を作る。図形とフォントは、ワーカーへコピーして渡す */
export async function plotPdfInWorker(title: string, model: PlotModel, sheets: readonly PlotSheet[]): Promise<PlottedPdf> {
  // 表題欄(用紙の上の文字)だけに文字があるときも、フォントを読む(Phase 26)
  const needsFont = modelHasText(model) || sheets.some((sheet) => sheet.paperModel !== undefined && sheet.paperModel !== null && modelHasText(sheet.paperModel));
  const fontBytes = needsFont ? await loadPdfFont() : null;
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    const request: PdfWorkerRequest = { type: "plot", id, title, model, sheets, fontBytes };
    try {
      getWorker().postMessage(request);
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
