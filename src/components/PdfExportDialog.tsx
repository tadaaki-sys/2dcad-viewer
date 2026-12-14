import { useState } from "react";
import type { KeyboardEvent } from "react";
import { formatScale, PAPER_SIZE_NAMES, STANDARD_SCALES } from "../core/layout/layoutRules";
import { DEFAULT_PRINT_STYLE_NAME } from "../core/print/printStyle";
import type { ModelPlotSettings } from "../io/pdf/plotDocument";
import type { PaperOrientation, PaperSize } from "../types/cad";
import "./PdfExportDialog.css";

/** 書き出す用紙の選び方。model = モデルのタブ(null なら書かない)、layouts = レイアウトの名前(表の順) */
export type PdfExportSelection = { model: ModelPlotSettings | null; layouts: string[]; drawViewportFrames: boolean };

export type PdfExportLayoutItem = { name: string; paper: PaperSize; orientation: PaperOrientation; printStyle: string; viewportCount: number };

type PdfExportDialogProps = {
  layouts: readonly PdfExportLayoutItem[];
  /** 表示中のレイアウト(モデルのタブなら null)。最初は、これだけを選んでおく */
  activeLayout: string | null;
  /** 選べる印刷スタイルの名前(内蔵 → 図面の順) */
  printStyleNames: readonly string[];
  /** モデルを印刷するときの設定の初期値(前回の値) */
  initialModel: ModelPlotSettings;
  initialFrames: boolean;
  onExport: (selection: PdfExportSelection) => void;
  onCancel: () => void;
  /** 印刷スタイルの画面を開く */
  onOpenPrintStyles?: () => void;
};

const MODEL_KEY = "\u0000model";

/**
 * PDF の書き出し(PLOT・PDFOUT。Phase 25。要件 55・56)。書き出す用紙(モデル・レイアウト。複数選ぶと、複数ページの PDF)を選ぶ。
 * レイアウトは、それぞれの用紙と印刷スタイルで書く。モデルは、ここで選ぶ用紙・尺度・印刷スタイルで書く。
 */
export function PdfExportDialog({ layouts, activeLayout, printStyleNames, initialModel, initialFrames, onExport, onCancel, onOpenPrintStyles }: PdfExportDialogProps) {
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set([activeLayout ?? MODEL_KEY]));
  const [model, setModel] = useState<ModelPlotSettings>(() => ({ ...initialModel, style: printStyleNames.includes(initialModel.style) ? initialModel.style : DEFAULT_PRINT_STYLE_NAME }));
  const [frames, setFrames] = useState(initialFrames);
  const toggle = (key: string, on: boolean) =>
    setChecked((previous) => {
      const next = new Set(previous);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const modelChecked = checked.has(MODEL_KEY);
  const chosenLayouts = layouts.filter((layout) => checked.has(layout.name)).map((layout) => layout.name);
  const pages = (modelChecked ? 1 : 0) + chosenLayouts.length;
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onCancel();
    }
  };
  return (
    <div className="print-dialog__backdrop">
      <div className="print-dialog" role="dialog" aria-label="PDF の書き出し" data-testid="pdf-export-dialog" onKeyDown={handleKeyDown}>
        <h2 className="print-dialog__title">PDF に書き出す</h2>
        <fieldset className="print-dialog__group">
          <legend>書き出す用紙(複数選ぶと、1 つの PDF の複数ページ)</legend>
          <label className="print-dialog__row">
            <input type="checkbox" checked={modelChecked} onChange={(event) => toggle(MODEL_KEY, event.target.checked)} data-testid="pdf-target-model" />
            <span>モデル</span>
          </label>
          {modelChecked && (
            <div className="print-dialog__indent" data-testid="pdf-model-settings">
              <select aria-label="モデルの用紙" data-testid="pdf-model-paper" value={model.paper} onChange={(event) => setModel({ ...model, paper: event.target.value as PaperSize })}>
                {PAPER_SIZE_NAMES.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <select aria-label="モデルの用紙の向き" data-testid="pdf-model-orientation" value={model.orientation} onChange={(event) => setModel({ ...model, orientation: event.target.value as PaperOrientation })}>
                <option value="landscape">横</option>
                <option value="portrait">縦</option>
              </select>
              <select
                aria-label="モデルの尺度"
                data-testid="pdf-model-scale"
                value={model.scale === "fit" ? "fit" : String(model.scale)}
                onChange={(event) => setModel({ ...model, scale: event.target.value === "fit" ? "fit" : Number(event.target.value) })}
              >
                <option value="fit">用紙に合わせる</option>
                {STANDARD_SCALES.map((scale) => (
                  <option key={scale} value={String(scale)}>
                    {formatScale(scale)}
                  </option>
                ))}
              </select>
              <select aria-label="モデルの印刷スタイル" data-testid="pdf-model-style" value={model.style} onChange={(event) => setModel({ ...model, style: event.target.value })}>
                {printStyleNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {layouts.map((layout) => (
            <label key={layout.name} className="print-dialog__row">
              <input type="checkbox" checked={checked.has(layout.name)} onChange={(event) => toggle(layout.name, event.target.checked)} data-testid={`pdf-target-layout-${layout.name}`} />
              <span>{layout.name}</span>
              <span className="print-dialog__muted">
                {layout.paper} {layout.orientation === "landscape" ? "横" : "縦"}・{layout.printStyle}
                {layout.viewportCount === 0 ? "・ビューポートなし" : ""}
              </span>
            </label>
          ))}
          {layouts.length > 1 && (
            <div className="print-dialog__links">
              <button type="button" onClick={() => setChecked(new Set([...(modelChecked ? [MODEL_KEY] : []), ...layouts.map((layout) => layout.name)]))} data-testid="pdf-target-all-layouts">
                レイアウトをすべて選ぶ
              </button>
            </div>
          )}
        </fieldset>
        {layouts.length > 0 && (
          <label className="print-dialog__row">
            <input type="checkbox" checked={frames} onChange={(event) => setFrames(event.target.checked)} data-testid="pdf-frames" />
            <span>レイアウトのビューポートの枠を印刷する</span>
          </label>
        )}
        <div className="print-dialog__muted">
          色と線の太さは、印刷スタイルで決まります。
          {onOpenPrintStyles !== undefined && (
            <button type="button" className="print-dialog__link" onClick={onOpenPrintStyles} data-testid="pdf-open-print-styles">
              印刷スタイルを開く
            </button>
          )}
        </div>
        <div className="print-dialog__actions">
          <button type="button" disabled={pages === 0} onClick={() => onExport({ model: modelChecked ? model : null, layouts: chosenLayouts, drawViewportFrames: frames })} data-testid="pdf-export-run" autoFocus>
            書き出す{pages > 1 ? `(${pages} ページ)` : ""}
          </button>
          <button type="button" onClick={onCancel} data-testid="pdf-export-cancel">
            キャンセル
          </button>
        </div>
      </div>
    </div>
  );
}
