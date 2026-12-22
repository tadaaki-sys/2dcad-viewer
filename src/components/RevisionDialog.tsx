import { useEffect, useState } from "react";
import type { EditOutcome } from "../app/document/editing";
import type { RevisionPatch } from "../app/document/revisions";
import { MAX_REVISION_NUMBER_LENGTH, MAX_REVISION_TEXT_LENGTH, REVISION_FIELD_LABELS } from "../core/revision/revisions";
import type { CadRevision } from "../types/cad";
import { CommitInput } from "./TitleBlockSection";
import "./PdfExportDialog.css";
import "./RevisionDialog.css";

type RevisionDialogProps = {
  revisions: readonly CadRevision[];
  /** 案件情報の「改訂」(最新の記号と違えば、知らせる) */
  infoRevision: string;
  editable: boolean;
  /** 足す改訂の最初の値(次の記号・今日の日付・設計者) */
  defaults: CadRevision;
  onAdd: (patch: RevisionPatch) => EditOutcome;
  onUpdate: (index: number, patch: RevisionPatch) => EditOutcome;
  onDelete: (index: number) => EditOutcome;
  onMove: (index: number, delta: -1 | 1) => EditOutcome;
  onClose: () => void;
};

const FIELDS = ["number", "date", "description", "designer"] as const;

/**
 * 改訂(REVISION。Phase 32。要件 83): 改訂の表(古い順。いちばん下が最新)を直す・消す・並べ替える、新しい改訂を足す。
 * どの操作も、すぐ図面に入る(Undo は 1 段階ずつ)。改訂を足すと、案件情報の「改訂」も、その記号になる
 */
export function RevisionDialog({ revisions, infoRevision, editable, defaults, onAdd, onUpdate, onDelete, onMove, onClose }: RevisionDialogProps) {
  const [draft, setDraft] = useState<CadRevision>(defaults);
  const [shownDefaults, setShownDefaults] = useState(defaults);
  const [result, setResult] = useState<EditOutcome | null>(null);
  // 改訂が増えたら(足した・Undo)、足す欄を、新しい最初の値に合わせる
  if (shownDefaults.number !== defaults.number || shownDefaults.designer !== defaults.designer || shownDefaults.date !== defaults.date) {
    setShownDefaults(defaults);
    setDraft(defaults);
  }
  const run = (outcome: EditOutcome): boolean => {
    setResult(outcome);
    return outcome.ok;
  };
  const latest = revisions.length === 0 ? "" : revisions[revisions.length - 1].number;
  useEffect(() => {
    const handle = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", handle, true);
    return () => window.removeEventListener("keydown", handle, true);
  }, [onClose]);

  return (
    <div className="print-dialog__backdrop">
      <div className="print-dialog print-dialog--wide" role="dialog" aria-label="改訂" data-testid="revision-dialog">
        <h2 className="print-dialog__title">改訂</h2>
        <div className="print-dialog__group">
          {revisions.length === 0 ? (
            <div className="print-dialog__message" data-testid="revision-empty">
              改訂はまだありません
            </div>
          ) : (
            <table className="revision-dialog__table" data-testid="revision-table">
              <thead>
                <tr>
                  {FIELDS.map((field) => (
                    <th key={field}>{REVISION_FIELD_LABELS[field]}</th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>
                {revisions.map((revision, index) => (
                  <tr key={`${index}-${revision.number}`} data-testid={`revision-row-${index}`}>
                    {FIELDS.map((field) => (
                      <td key={field} className={`revision-dialog__${field}`}>
                        <CommitInput label={`${revision.number} の${REVISION_FIELD_LABELS[field]}`} testId={`revision-${index}-${field}`} value={revision[field]} disabled={!editable} onCommit={(text) => run(onUpdate(index, { [field]: text }))} />
                      </td>
                    ))}
                    <td className="revision-dialog__actions">
                      <button type="button" title="古い方へ" disabled={!editable || index === 0} onClick={() => run(onMove(index, -1))} data-testid={`revision-${index}-up`}>
                        ↑
                      </button>
                      <button type="button" title="新しい方へ" disabled={!editable || index === revisions.length - 1} onClick={() => run(onMove(index, 1))} data-testid={`revision-${index}-down`}>
                        ↓
                      </button>
                      <button type="button" disabled={!editable} onClick={() => run(onDelete(index))} data-testid={`revision-${index}-delete`}>
                        削除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="print-dialog__message">
            上が古く、いちばん下が最新です。改訂を足すと、案件情報の「改訂」(表題欄)も、その記号になります。直す・消す・並べ替えで最新の記号が変わったときは、案件情報の「改訂」が前の最新の記号のままなら合わせます(手で別の値にしていれば、変えません)
          </div>
          {latest !== "" && infoRevision !== latest && (
            <div className="print-dialog__error" data-testid="revision-info-mismatch">
              案件情報の改訂「{infoRevision}」が、最新の改訂「{latest}」と違います(PROJINFO で直せます)
            </div>
          )}
        </div>
        <div className="print-dialog__group">
          <div className="print-dialog__row">新しい改訂</div>
          <div className="revision-dialog__add">
            {FIELDS.map((field) => (
              <label key={field} className={`revision-dialog__${field}`}>
                <span>{REVISION_FIELD_LABELS[field]}</span>
                <input
                  type="text"
                  value={draft[field]}
                  maxLength={field === "number" ? MAX_REVISION_NUMBER_LENGTH : MAX_REVISION_TEXT_LENGTH}
                  disabled={!editable}
                  onChange={(event) => {
                    const value = event.target.value;
                    setDraft((previous) => ({ ...previous, [field]: value }));
                  }}
                  data-testid={`revision-new-${field}`}
                />
              </label>
            ))}
            <button type="button" disabled={!editable} onClick={() => run(onAdd(draft))} data-testid="revision-add">
              追加
            </button>
          </div>
        </div>
        {result !== null && (
          <div className={result.ok ? "print-dialog__message" : "print-dialog__error"} data-testid="revision-result">
            {result.message}
          </div>
        )}
        <div className="print-dialog__actions">
          <button type="button" onClick={onClose} data-testid="revision-close">
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
}
