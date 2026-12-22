import type { EditOutcome } from "../app/document/editing";
import { revisionTableOverflows } from "../core/layout/revisionTable";
import type { CadLayout, CadRevision } from "../types/cad";
import { CommitInput } from "./TitleBlockSection";

type RevisionTableSectionProps = {
  layout: CadLayout;
  /** 図面の改訂(はみ出しの確かめに使う) */
  revisions: readonly CadRevision[];
  editable: boolean;
  onPlace: () => EditOutcome;
  onRemove: () => EditOutcome;
  onMove: (position: { x: number; y: number } | null) => EditOutcome;
  onSetScale: (scale: number) => EditOutcome;
  onOpenRevisions: () => void;
  onResult: (result: EditOutcome) => void;
};

const round = (value: number): string => String(Math.round(value * 100) / 100);

/** レイアウトのパネルの「改訂表」(Phase 32。要件 83): 置く・外す・位置・倍率。行は、図面の改訂から作る。どの変更も Undo の 1 段階 */
export function RevisionTableSection({ layout, revisions, editable, onPlace, onRemove, onMove, onSetScale, onOpenRevisions, onResult }: RevisionTableSectionProps) {
  const table = layout.revisionTable;
  const run = (outcome: EditOutcome): boolean => {
    onResult(outcome);
    return outcome.ok;
  };
  const number = (text: string): number | null => {
    const value = Number(text.trim());
    return text.trim() === "" || !Number.isFinite(value) ? null : value;
  };
  return (
    <div data-testid="revision-table-section">
      <div className="property-panel__section-title">
        改訂表
        <button type="button" data-testid="open-revisions" onClick={onOpenRevisions} title="改訂(REVISION)">
          改訂…
        </button>
      </div>
      <div className="property-editor__row">
        <label>
          <input type="checkbox" data-testid="revision-table-toggle" checked={table !== undefined} disabled={!editable} onChange={(event) => run(event.target.checked ? onPlace() : onRemove())} />
          用紙に改訂表を置く(改訂 {revisions.length} 件)
        </label>
      </div>
      {table !== undefined && (
        <>
          <div className="property-editor__row">
            <span className="property-panel__row-label">位置</span>
            <CommitInput
              label="改訂表の位置 X"
              testId="revision-table-x"
              value={round(table.position.x)}
              disabled={!editable}
              onCommit={(text) => {
                const x = number(text);
                return run(x === null ? { ok: false, message: "X は数で入力してください" } : onMove({ x, y: table.position.y }));
              }}
            />
            <CommitInput
              label="改訂表の位置 Y"
              testId="revision-table-y"
              value={round(table.position.y)}
              disabled={!editable}
              onCommit={(text) => {
                const y = number(text);
                return run(y === null ? { ok: false, message: "Y は数で入力してください" } : onMove({ x: table.position.x, y }));
              }}
            />
            <button type="button" data-testid="revision-table-reset" disabled={!editable} onClick={() => run(onMove(null))} title="表題欄の上(無ければ図枠の右下)に合わせます">
              表題欄の上
            </button>
          </div>
          <div className="property-editor__row">
            <span className="property-panel__row-label">倍率</span>
            <CommitInput
              label="改訂表の倍率"
              testId="revision-table-scale"
              value={String(table.scale)}
              disabled={!editable}
              onCommit={(text) => {
                const scale = number(text);
                return run(scale === null ? { ok: false, message: "倍率は数で入力してください" } : onSetScale(scale));
              }}
            />
          </div>
          {revisionTableOverflows(layout, table, revisions) && (
            <div className="property-editor__row" style={{ color: "#d9a400" }} data-testid="revision-table-overflow">
              改訂表が用紙からはみ出しています。位置か倍率を直してください
            </div>
          )}
        </>
      )}
    </div>
  );
}
