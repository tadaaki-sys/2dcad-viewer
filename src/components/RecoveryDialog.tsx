import type { KeyboardEvent } from "react";
import { BACKUP_REASON_LABELS } from "../app/document/backupPolicy";
import type { BackupEntry, RecoverableSession } from "../app/document/backupPolicy";
import "./RecoveryDialog.css";

type RecoveryDialogProps = {
  /** startup = 起動したとき(前回、正しく閉じずに終わった作業を尋ねる)。list = RECOVER(バックアップのある作業の一覧) */
  mode: "startup" | "list";
  sessions: readonly RecoverableSession[];
  onRestore: (backup: BackupEntry, session: RecoverableSession) => void;
  onDiscard: (session: RecoverableSession) => void;
  /** 後で(起動時)・閉じる(一覧)。バックアップは消さない */
  onClose: () => void;
};

const formatTime = (time: number): string => new Date(time).toLocaleString("ja-JP");
const formatSize = (bytes: number): string => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`);

/**
 * 自動バックアップからの復元(Phase 21。要件 #95)。復元すると、バックアップの中身を「未保存の図面」として開く(正式なファイルは変えない)。
 * 破棄すると、その作業のバックアップを消す(元に戻せない)。後でを選ぶと、何も消さない(RECOVER で、あとから選べる)
 */
export function RecoveryDialog({ mode, sessions, onRestore, onDiscard, onClose }: RecoveryDialogProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  };
  return (
    <div className="recovery-dialog__backdrop">
      <div className="recovery-dialog" role="dialog" aria-label="バックアップからの復元" data-testid="recovery-dialog" onKeyDown={handleKeyDown}>
        <h2 className="recovery-dialog__title">{mode === "startup" ? "前回の作業を復元しますか?" : "自動バックアップから復元"}</h2>
        <div className="recovery-dialog__note">
          {mode === "startup"
            ? "前回、保存していない変更を残したまま終了した作業があります。復元すると、未保存の図面として開きます(保存してあるファイルは変わりません)。"
            : "復元すると、未保存の図面として開きます(保存してあるファイルは変わりません)。"}
        </div>
        {sessions.map((entry) => {
          const backups = mode === "startup" ? [entry.latest] : entry.backups;
          return (
            <div key={entry.session.sessionId} className="recovery-dialog__session" data-testid="recovery-session">
              <div className="recovery-dialog__session-head">
                <span>{entry.session.title}</span>
                <button type="button" onClick={() => onDiscard(entry)} data-testid="recovery-discard">
                  破棄
                </button>
              </div>
              {backups.map((backup) => (
                <div key={backup.id} className="recovery-dialog__backup">
                  <span>
                    {formatTime(backup.createdAt)} ・ {BACKUP_REASON_LABELS[backup.reason] ?? backup.reason} ・ 図形 {backup.entityCount.toLocaleString()} 個 ・ {formatSize(backup.byteLength)}
                  </span>
                  <button type="button" onClick={() => onRestore(backup, entry)} data-testid="recovery-restore">
                    復元
                  </button>
                </div>
              ))}
            </div>
          );
        })}
        <div className="recovery-dialog__actions">
          <button type="button" onClick={onClose} data-testid="recovery-later" autoFocus>
            {mode === "startup" ? "後で" : "閉じる"}
          </button>
        </div>
      </div>
    </div>
  );
}
