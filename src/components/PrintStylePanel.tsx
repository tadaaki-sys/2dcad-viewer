import { useState } from "react";
import type { KeyboardEvent } from "react";
import type { EditOutcome } from "../app/document/editing";
import type { PrintStylePatch } from "../app/document/printStyles";
import { allPrintStyles, BUILTIN_PRINT_STYLES, isBuiltinPrintStyle, PRINT_COLOR_MODES, printColorModeLabel } from "../core/print/printStyle";
import { lineWeightLabel, STANDARD_LINE_WEIGHTS } from "../core/style/lineWeight";
import type { PrintColorMode, PrintStyle } from "../types/cad";
import "./PdfExportDialog.css";

type PrintStylePanelProps = {
  /** 図面の印刷スタイル(内蔵のものは含まない) */
  styles: readonly PrintStyle[];
  /** 図面のレイヤーの名前(表の順) */
  layers: readonly string[];
  /** 編集できるか(読み込み中・ブロック編集中は、見るだけ) */
  editable: boolean;
  onCreate: (base: string) => EditOutcome & { name?: string };
  onRename: (from: string, to: string) => EditOutcome;
  onDelete: (name: string) => EditOutcome;
  onUpdate: (name: string, patch: PrintStylePatch) => EditOutcome;
  onLayerRule: (name: string, layer: string, patch: { lineWeight?: number | null; plot?: boolean }) => EditOutcome;
  /** ほかのプロジェクトファイルから取り込む(ファイルを選ぶのは、呼ぶ側) */
  onImport: () => void;
  onClose: () => void;
  /** 取り込みなど、画面の外で行った操作の結果 */
  externalMessage?: string | null;
};

const CATEGORIES: ReadonlyArray<{ key: keyof PrintStyle["weights"]; label: string; note: string }> = [
  { key: "outline", label: "外形線", note: "線・円・ポリラインなど" },
  { key: "annotation", label: "寸法・文字", note: "寸法と文字" },
  { key: "center", label: "中心線", note: "線種が CENTER の線" },
];

function WeightSelect({ value, onChange, disabled, label, testId, allowInherit }: { value: number | undefined; onChange: (value: number | null) => void; disabled: boolean; label: string; testId: string; allowInherit?: boolean }) {
  return (
    <select aria-label={label} data-testid={testId} value={value === undefined ? "" : String(value)} disabled={disabled} onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}>
      {allowInherit === true && <option value="">分類どおり</option>}
      {STANDARD_LINE_WEIGHTS.map((weight) => (
        <option key={weight} value={String(weight)}>
          {lineWeightLabel(weight)}
        </option>
      ))}
    </select>
  );
}

/**
 * 印刷スタイル(PRINTSTYLE。Phase 25。要件 56): 印刷の色の扱いと、線の太さ(分類ごと・レイヤーごと)、印刷しないレイヤー。
 * 内蔵のスタイル(モノクロ標準・カラー)は見るだけ(複写して変える)。どの変更も Undo の 1 段階
 */
export function PrintStylePanel({ styles, layers, editable, onCreate, onRename, onDelete, onUpdate, onLayerRule, onImport, onClose, externalMessage }: PrintStylePanelProps) {
  const all = allPrintStyles(styles);
  const [selectedName, setSelectedName] = useState<string>(styles[0]?.name ?? BUILTIN_PRINT_STYLES[0].name);
  const [result, setResult] = useState<EditOutcome | null>(null);
  const [renameText, setRenameText] = useState<string | null>(null);
  const selected = all.find((style) => style.name === selectedName) ?? all[0];
  const builtin = isBuiltinPrintStyle(selected.name);
  const locked = builtin || !editable;
  const show = (outcome: EditOutcome) => setResult(outcome);
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.stopPropagation();
      if (renameText !== null) setRenameText(null);
      else onClose();
    }
  };
  const commitRename = () => {
    if (renameText === null) return;
    const outcome = onRename(selected.name, renameText);
    show(outcome);
    if (outcome.ok) {
      setSelectedName(renameText.trim());
      setRenameText(null);
    }
  };
  const message = result?.message ?? externalMessage ?? null;
  return (
    <div className="print-dialog__backdrop">
      <div className="print-dialog print-dialog--wide" role="dialog" aria-label="印刷スタイル" data-testid="print-style-panel" onKeyDown={handleKeyDown}>
        <h2 className="print-dialog__title">印刷スタイル</h2>
        <div className="print-dialog__columns">
          <div>
            <div className="print-dialog__list" data-testid="print-style-list">
              {all.map((style) => (
                <button
                  key={style.name}
                  type="button"
                  className={`print-dialog__list-item${style.name === selected.name ? " print-dialog__list-item--active" : ""}`}
                  onClick={() => {
                    setSelectedName(style.name);
                    setRenameText(null);
                    setResult(null);
                  }}
                  data-testid={`print-style-item-${style.name}`}
                >
                  {style.name}
                  {isBuiltinPrintStyle(style.name) ? "(内蔵)" : ""}
                </button>
              ))}
            </div>
            <div className="print-dialog__links">
              <button
                type="button"
                disabled={!editable}
                onClick={() => {
                  const outcome = onCreate(selected.name);
                  show(outcome);
                  if (outcome.ok && outcome.name !== undefined) setSelectedName(outcome.name);
                }}
                data-testid="print-style-copy"
                title="選んだスタイルを複写して、新しいスタイルを作ります"
              >
                複写
              </button>{" "}
              <button type="button" disabled={!editable} onClick={() => {
                  // 前の操作の結果を消す(取り込みの結果は、外から届く)
                  setResult(null);
                  onImport();
                }} data-testid="print-style-import" title="ほかのプロジェクトファイル(.cadproj)の印刷スタイルを取り込みます">
                取り込み…
              </button>
            </div>
          </div>
          <div className="print-dialog__detail" data-testid="print-style-detail">
            <div className="print-dialog__row">
              {renameText === null ? (
                <>
                  <strong data-testid="print-style-name">{selected.name}</strong>
                  {builtin && <span className="print-dialog__muted">内蔵のスタイルは変えられません(複写して使ってください)</span>}
                  {!locked && (
                    <>
                      <button type="button" onClick={() => setRenameText(selected.name)} data-testid="print-style-rename">
                        名前変更
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!window.confirm(`印刷スタイル「${selected.name}」を削除しますか?(使っているレイアウトは「${BUILTIN_PRINT_STYLES[0].name}」に戻ります。Undo で戻せます)`)) return;
                          const outcome = onDelete(selected.name);
                          show(outcome);
                          if (outcome.ok) setSelectedName(BUILTIN_PRINT_STYLES[0].name);
                        }}
                        data-testid="print-style-delete"
                      >
                        削除
                      </button>
                    </>
                  )}
                </>
              ) : (
                <>
                  <input
                    type="text"
                    aria-label="新しい名前"
                    value={renameText}
                    autoFocus
                    onChange={(event) => setRenameText(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") commitRename();
                    }}
                    data-testid="print-style-rename-input"
                  />
                  <button type="button" onClick={commitRename} data-testid="print-style-rename-ok">
                    OK
                  </button>
                  <button type="button" onClick={() => setRenameText(null)}>
                    取り消し
                  </button>
                </>
              )}
            </div>
            <div className="print-dialog__row">
              <span>色</span>
              <select aria-label="色の扱い" data-testid="print-style-color" value={selected.colorMode} disabled={locked} onChange={(event) => show(onUpdate(selected.name, { colorMode: event.target.value as PrintColorMode }))}>
                {PRINT_COLOR_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {printColorModeLabel(mode)}
                  </option>
                ))}
              </select>
              <span className="print-dialog__muted">{selected.colorMode === "monochrome" ? "すべて黒" : selected.colorMode === "grayscale" ? "明るさに応じた灰色(白は黒)" : "図面の色(白は黒)"}</span>
            </div>
            <fieldset className="print-dialog__group">
              <legend>線の太さ(分類ごと)</legend>
              {CATEGORIES.map((category) => (
                <div key={category.key} className="print-dialog__row">
                  <span style={{ width: 70 }}>{category.label}</span>
                  <WeightSelect
                    label={`${category.label}の太さ`}
                    testId={`print-style-weight-${category.key}`}
                    value={selected.weights[category.key]}
                    disabled={locked}
                    onChange={(value) => value !== null && show(onUpdate(selected.name, { weights: { [category.key]: value } }))}
                  />
                  <span className="print-dialog__muted">{category.note}</span>
                </div>
              ))}
              <label className="print-dialog__row">
                <input type="checkbox" checked={selected.useObjectLineWeight} disabled={locked} onChange={(event) => show(onUpdate(selected.name, { useObjectLineWeight: event.target.checked }))} data-testid="print-style-object-weight" />
                <span>図形・レイヤーの太線(0.30 mm 以上)の指定を優先する</span>
              </label>
            </fieldset>
            <div className="print-dialog__muted">レイヤーごとの設定(分類の太さより優先)</div>
            <div className="print-dialog__table-wrap">
              <table className="print-dialog__table" data-testid="print-style-layers">
                <thead>
                  <tr>
                    <th>レイヤー</th>
                    <th>印刷</th>
                    <th>線の太さ</th>
                  </tr>
                </thead>
                <tbody>
                  {layers.map((layer) => {
                    const rule = selected.layers.find((item) => item.layer === layer);
                    return (
                      <tr key={layer}>
                        <td>{layer}</td>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`${layer} を印刷する`}
                            checked={rule?.plot !== false}
                            disabled={locked}
                            onChange={(event) => show(onLayerRule(selected.name, layer, { plot: event.target.checked }))}
                            data-testid={`print-style-layer-plot-${layer}`}
                          />
                        </td>
                        <td>
                          <WeightSelect
                            label={`${layer} の線の太さ`}
                            testId={`print-style-layer-weight-${layer}`}
                            value={rule?.lineWeight}
                            disabled={locked}
                            allowInherit
                            onChange={(value) => show(onLayerRule(selected.name, layer, { lineWeight: value }))}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        {message !== null && (
          <div className={result !== null && !result.ok ? "print-dialog__error" : "print-dialog__message"} data-testid="print-style-message">
            {message}
          </div>
        )}
        <div className="print-dialog__actions">
          <button type="button" onClick={onClose} data-testid="print-style-close">
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
}
