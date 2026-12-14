// PDF を書き出すワーカー(Phase 25)との、やりとりの形
import type { PlotCounts, PlotModel, PlotSheet } from "./plotSheet";

/** 書き出しの依頼。id は、返事との対応づけ。fontBytes は埋め込むフォント(コピーして渡す) */
export type PdfWorkerRequest = {
  type: "plot";
  id: number;
  title: string;
  model: PlotModel;
  sheets: readonly PlotSheet[];
  fontBytes: Uint8Array | null;
};

export type PdfWorkerResponse =
  | { type: "plotted"; id: number; bytes: Uint8Array; pages: number; counts: PlotCounts; embeddedGlyphs: number; elapsedMs: number }
  | { type: "error"; id: number; message: string };
