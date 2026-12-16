import { useState } from "react";
import type { KeyboardEvent } from "react";
import type { MachineInfo } from "../app/commands/types";
import type { EditOutcome } from "../app/document/editing";
import { MACHINE_VIEW_KINDS, MACHINE_VIEW_LABELS } from "../core/machine/machineRules";
import "./LayerManagerPanel.css";

type MachinePanelProps = {
  machines: readonly MachineInfo[];
  /** 投影基準線(表示専用の補助線)を出しているか */
  guides: boolean;
  onSetShown: (machine: string, kind: "top" | "front" | "side", shown: boolean) => EditOutcome;
  onAlign: (machine: string, mode: "rule" | "projection") => EditOutcome;
  /** 機械の、表示している図を選ぶ */
  onSelect: (machine: MachineInfo) => void;
  onToggleGuides: () => void;
  onClose: () => void;
};

/**
 * 機械の一覧のパネル(MACHINES。Phase 28b)。表示と入力だけ。機械は MACHINE で置く。
 * 図ごとの表示・非表示、整列は、どれも Undo の1段階。非表示の図は、見えず・選べないが、L・W の連動には加わる。
 */
export function MachinePanel({ machines, guides, onSetShown, onAlign, onSelect, onToggleGuides, onClose }: MachinePanelProps) {
  const [result, setResult] = useState<EditOutcome | null>(null);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  }

  return (
    <div className="layer-manager" role="dialog" aria-label="機械" data-testid="machine-panel" onKeyDown={handleKeyDown}>
      <div className="layer-manager__scale">
        <span>機械({machines.length})</span>
        <label>
          <input type="checkbox" data-testid="machine-guides" checked={guides} onChange={onToggleGuides} /> 投影基準線を表示(MGUIDE)
        </label>
      </div>
      {machines.length === 0 ? (
        <div className="layer-manager__note">機械はありません。MACHINE で置けます。</div>
      ) : (
        <div className="layer-manager__list">
          {machines.map((machine) => (
            <div key={machine.name} className="layer-manager__row" data-testid={`machine-row-${machine.name}`}>
              <span className="layer-manager__name" title={machine.name}>
                {machine.name}
              </span>
              <span className="layer-manager__count">
                {machine.length === null || machine.width === null ? "L・W 不明" : `L=${machine.length}・W=${machine.width}`}・隙間 {machine.gap}
              </span>
              {MACHINE_VIEW_KINDS.map((kind) => {
                const view = machine.views[kind];
                if (view === undefined) return null;
                return (
                  <label key={kind}>
                    <input
                      type="checkbox"
                      data-testid={`machine-view-${machine.name}-${kind}`}
                      checked={view.shown}
                      onChange={(event) => setResult(onSetShown(machine.name, kind, event.target.checked))}
                    />{" "}
                    {MACHINE_VIEW_LABELS[kind]}
                  </label>
                );
              })}
              <button type="button" data-testid={`machine-select-${machine.name}`} onClick={() => onSelect(machine)}>
                選択
              </button>
              <button type="button" data-testid={`machine-align-${machine.name}`} title="個別に動かした図を、規則の位置へ戻す" onClick={() => setResult(onAlign(machine.name, "rule"))}>
                整列
              </button>
              <button type="button" data-testid={`machine-project-${machine.name}`} title="平面図は左右、側面図は床の高さを、正面図にそろえる(隙間はそのまま)" onClick={() => setResult(onAlign(machine.name, "projection"))}>
                基準線に整列
              </button>
            </div>
          ))}
        </div>
      )}
      {result !== null && (
        <div className={result.ok ? "layer-manager__result" : "layer-manager__result layer-manager__result--error"} role={result.ok ? "status" : "alert"} data-testid="machine-panel-result">
          {result.message}
        </div>
      )}
      <div className="layer-manager__note">3 つの図は、グループです。個別に動かすには、PICKSTYLE でグループ単位の選択を切ってください。</div>
      <div className="layer-manager__actions">
        <button type="button" data-testid="machine-panel-close" onClick={onClose}>
          閉じる
        </button>
      </div>
    </div>
  );
}
