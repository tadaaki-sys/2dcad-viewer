// PDF を書き出すワーカー(Phase 25)。図形の多い図面でも、画面が止まらないように、PDF の組み立て(圧縮を含む)をここで行う。
import { plotPdf } from "./plotDocument";
import type { PdfWorkerRequest, PdfWorkerResponse } from "./pdfWorkerProtocol";

self.onmessage = (event: MessageEvent<PdfWorkerRequest>) => {
  const request = event.data;
  if (request.type !== "plot") return;
  const started = performance.now();
  let response: PdfWorkerResponse;
  try {
    const result = plotPdf({ title: request.title, model: request.model, sheets: request.sheets, fontBytes: request.fontBytes });
    response = { type: "plotted", id: request.id, bytes: result.bytes, pages: result.pages, counts: result.counts, embeddedGlyphs: result.embeddedGlyphs, elapsedMs: performance.now() - started };
  } catch (error) {
    response = { type: "error", id: request.id, message: error instanceof Error ? error.message : String(error) };
  }
  if (response.type === "plotted") (self as unknown as Worker).postMessage(response, [response.bytes.buffer]);
  else (self as unknown as Worker).postMessage(response);
};
