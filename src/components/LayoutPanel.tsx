import { useState } from "react";
import type { KeyboardEvent } from "react";
import type { EditOutcome } from "../app/document/editing";
import { formatScale } from "../core/layout/layoutRules";
import type { CadLayout } from "../types/cad";
import "./LayerManagerPanel.css";

type LayoutPanelProps = {
  layouts: readonly CadLayout[];
  active: string | null;
  editable: boolean;
  onOpen: (name: string) => void;
  onCreate: () => void;
  onRename: (from: string, to: string) => EditOutcome;
  onCopy: (name: string) => EditOutcome;
  onDelete: (name: string) => EditOutcome;
  onClose: () => void;
};

/** レイアウトの一覧のパネル(LAYOUT。Phase 24): 開く・作る・名前の変更・複写・削除。どの変更も Undo の1段階 */
export function LayoutPanel({ layouts, active, editable, onOpen, onCreate, onRename, onCopy, onDelete, onClose }: LayoutPanelProps) {
  const [result, setResult] = useState<EditOutcome | null>(null);
  const [renaming, setRenaming] = useState<{ from: string; text: string } | null>(null);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      if (renaming !== null) setRenaming(null);
      else onClose();
    }
  }

  return (
    <div className="layer-manager" role="dialog" aria-label="レイアウト" data-testid="layout-panel" onKeyDown={handleKeyDown}>
      <div className="layer-manager__scale">
        <span>レイアウト({layouts.length})</span>
        {editable && (
          <button type="button" data-testid="layout-panel-create" onClick={onCreate}>
            作る(A3 横)
          </button>
        )}
      </div>
      {layouts.length === 0 ? (
        <div className="layer-manager__note">レイアウトはありません。「作る」か、画面の下の「＋」で作れます。</div>
      ) : (
        <div className="layer-manager__list">
          {layouts.map((layout) => (
            <div key={layout.name} className="layer-manager__row" data-testid={`layout-row-${layout.name}`}>
              {renaming?.from === layout.name ? (
                <input
                  type="text"
                  autoFocus
                  className="layer-manager__input layer-manager__name"
                  data-testid={`layout-rename-input-${layout.name}`}
                  value={renaming.text}
                  onChange={(event) => setRenaming({ from: layout.name, text: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                      const outcome = onRename(layout.name, renaming.text);
                      setResult(outcome);
                      if (outcome.ok) setRenaming(null);
                    }
                  }}
                />
              ) : (
                <span className="layer-manager__name" title={layout.name}>
                  {layout.name}
                  {layout.name === active ? "(表示中)" : ""}
                </span>
              )}
              <span className="layer-manager__count">
                {layout.paper} {layout.orientation === "landscape" ? "横" : "縦"}・ビューポート {layout.viewports.length}
                {layout.viewports.length > 0 ? `(${layout.viewports.map((viewport) => formatScale(viewport.scale)).join("・")})` : ""}
              </span>
              <button type="button" data-testid={`layout-open-${layout.name}`} onClick={() => onOpen(layout.name)}>
                開く
              </button>
              {editable && (
                <>
                  <button type="button" data-testid={`layout-rename-${layout.name}`} onClick={() => setRenaming(renaming?.from === layout.name ? null : { from: layout.name, text: layout.name })}>
                    名前
                  </button>
                  <button type="button" data-testid={`layout-copy-${layout.name}`} onClick={() => setResult(onCopy(layout.name))}>
                    複写
                  </button>
                  <button type="button" data-testid={`layout-delete-${layout.name}`} onClick={() => setResult(onDelete(layout.name))}>
                    削除
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {result !== null && (
        <div className={result.ok ? "layer-manager__result" : "layer-manager__result layer-manager__result--error"} role={result.ok ? "status" : "alert"} data-testid="layout-panel-result">
          {result.message}
        </div>
      )}
      <div className="layer-manager__note">レイアウトは、用紙(A4〜A1)の上に、モデルを尺度で映すビューポートを並べたものです。削除しても、Undo で戻せます。</div>
      <div className="layer-manager__actions">
        <button type="button" data-testid="layout-panel-close" onClick={onClose}>
          閉じる
        </button>
      </div>
    </div>
  );
}
