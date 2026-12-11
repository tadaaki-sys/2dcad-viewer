import { useState } from "react";
import type { KeyboardEvent } from "react";
import type { EditOutcome } from "../app/document/editing";
import type { ReferenceRow } from "../app/document/references";
import "./LayerManagerPanel.css";

type ReferencePanelProps = {
  rows: readonly ReferenceRow[];
  /** 置いた外部参照の、表示・非表示を変える */
  onSetHidden: (id: string, hidden: boolean) => EditOutcome;
  /** 置いた外部参照の、ロックを変える */
  onSetLocked: (id: string, locked: boolean) => EditOutcome;
  /** 置いた外部参照を選ぶ */
  onSelect: (id: string) => void;
  /** 外部参照を外す(置いた参照をすべて取り除く) */
  onDetach: (name: string) => EditOutcome;
  /** 外部参照を置く(XATTACH) */
  onAttach: () => void;
  /** 外部参照を再読み込みする(ファイルを選び直す。XRELOAD。結果はコマンドラインに出る) */
  onReload: (name: string) => void;
  /** 外部参照の全体を、ブロックとして取り込む(XBIND の全体) */
  onBind: (name: string) => EditOutcome;
  onClose: () => void;
};

const toDegrees = (radians: number): number => (radians * 180) / Math.PI;
const format = (value: number): string => (Math.round(value * 1000) / 1000).toString();

/**
 * 外部参照の一覧のパネル(XREF。Phase 23)。表示と入力だけ。外部参照ごとに、置いた参照(位置・尺度・回転)と、その表示・ロックを見せる。
 * 表示・ロックの切り替え、外すこと、再読み込み、取り込みは、Undo の1段階。置くのは XATTACH、位置・回転・尺度は、移動・回転・尺度の変更とプロパティ欄で変える。
 * 一部の取り込み(範囲で選んだ図形だけ)は、XBIND の「一部」で行う。
 */
export function ReferencePanel({ rows, onSetHidden, onSetLocked, onSelect, onDetach, onAttach, onReload, onBind, onClose }: ReferencePanelProps) {
  const [result, setResult] = useState<EditOutcome | null>(null);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  }

  return (
    <div className="layer-manager" role="dialog" aria-label="外部参照" data-testid="reference-panel" onKeyDown={handleKeyDown}>
      <div className="layer-manager__scale">
        <span>外部参照({rows.length})</span>
        <button type="button" data-testid="reference-attach" onClick={onAttach}>
          置く(XATTACH)
        </button>
      </div>
      {rows.length === 0 ? (
        <div className="layer-manager__note">外部参照はありません。XATTACH で、DXF・DWG のファイルを参照として置けます(中身は編集できません)。</div>
      ) : (
        <div className="layer-manager__list">
          {rows.map(({ reference, placements }) => (
            <div key={reference.name} data-testid={`reference-row-${reference.name}`}>
              <div className="layer-manager__row">
                <span className="layer-manager__name" title={`${reference.name}(${reference.fileName}${reference.fromDwg ? "。DWG を変換" : ""})`}>
                  {reference.name}
                </span>
                <span className="layer-manager__count" title={reference.fileName}>
                  {reference.fileName}・{reference.block.entities.length} 個の図形・置いた数 {placements.length}
                </span>
                <button type="button" data-testid={`reference-reload-${reference.name}`} title="ファイルを選び直して、中身だけを差し替えます" onClick={() => onReload(reference.name)}>
                  再読み込み
                </button>
                <button type="button" data-testid={`reference-bind-${reference.name}`} title="置いた参照をすべて、ブロックとして取り込みます(外部参照ではなくなります)" onClick={() => setResult(onBind(reference.name))}>
                  取り込む
                </button>
                <button type="button" data-testid={`reference-detach-${reference.name}`} onClick={() => setResult(onDetach(reference.name))}>
                  外す
                </button>
              </div>
              {placements.map((placement, i) => (
                <div key={placement.id} className="layer-manager__row" data-testid={`reference-placement-${placement.id}`}>
                  <span className="layer-manager__name" title={placement.id}>
                    {`  ${i + 1}. (${format(placement.position.x)}, ${format(placement.position.y)}) 尺度 ${format(placement.scale)} 回転 ${format(toDegrees(placement.rotation))}°`}
                  </span>
                  <label>
                    <input
                      type="checkbox"
                      data-testid={`reference-visible-${placement.id}`}
                      checked={!placement.xref.hidden}
                      onChange={(event) => setResult(onSetHidden(placement.id, !event.target.checked))}
                    />{" "}
                    表示
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      data-testid={`reference-locked-${placement.id}`}
                      checked={placement.xref.locked}
                      onChange={(event) => setResult(onSetLocked(placement.id, event.target.checked))}
                    />{" "}
                    ロック
                  </label>
                  <button type="button" data-testid={`reference-select-${placement.id}`} disabled={placement.xref.hidden || placement.xref.locked} onClick={() => onSelect(placement.id)}>
                    選択
                  </button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {result !== null && (
        <div className={result.ok ? "layer-manager__result" : "layer-manager__result layer-manager__result--error"} role={result.ok ? "status" : "alert"} data-testid="reference-panel-result">
          {result.message}
        </div>
      )}
      <div className="layer-manager__actions">
        <button type="button" data-testid="reference-close" onClick={onClose}>
          閉じる
        </button>
      </div>
    </div>
  );
}
