// 自動バックアップ(Phase 21。要件 #76・#95)の決まりごと。保存先(IndexedDB)にも画面にも依存しない。
//
// - 図面を開くたびに、1つの「作業」(session)を作る。バックアップは作業ごとに、新しいものから 3 世代だけ残す。
// - 作業は 10 件まで残す(古いものから消す。いま開いている作業は消さない)。
// - 正しく閉じた作業(閉じる・保存した)は、復元の対象にしない。未保存の変更を残したまま終わった作業(ブラウザが落ちたなど)だけを、
//   次に開いたとき「前回の作業を復元しますか?」と尋ねる。ほかのタブで開いている作業は、尋ねない(Web Locks で見分ける)。
// - バックアップは、正式なファイル(プロジェクトファイル・元の DXF)を、決して上書きしない。

/** 未保存の変更があるとき、定期的にバックアップする間隔 */
export const BACKUP_INTERVAL_MS = 5 * 60 * 1000;
/** これより多くの図形を変える操作の前に、バックアップする */
export const LARGE_CHANGE_THRESHOLD = 1000;
/** 作業ごとに残すバックアップの数 */
export const BACKUPS_PER_SESSION = 3;
/** 残す作業の数 */
export const MAX_SESSIONS = 10;

/**
 * バックアップの理由。interval = 定期、largeChange = 大きな変更の前、blockEdit = ブロック編集の保存の前、libraryRedefine = ライブラリからの再定義の前、
 * beforeOpen = 未保存のまま別の図面を開く前、migration = 古い版のファイルを移行する前(移行前のファイルそのもの)、
 * download = ダウンロードで保存したとき(保存できたか確かめられないので、保存した内容を残す)
 */
export type BackupReason = "interval" | "largeChange" | "blockEdit" | "libraryRedefine" | "beforeOpen" | "migration" | "download";

export const BACKUP_REASON_LABELS: Record<BackupReason, string> = {
  interval: "定期",
  largeChange: "大きな変更の前",
  blockEdit: "ブロック編集の保存の前",
  libraryRedefine: "ライブラリからの再定義の前",
  beforeOpen: "別の図面を開く前",
  migration: "古い版の移行の前",
  download: "ダウンロードで保存したとき",
};

/** 作業(図面を開いてから閉じるまで)の記録 */
export type BackupSession = {
  sessionId: string;
  /** 図面の名前(ファイル名。新規なら「新規図面」) */
  title: string;
  startedAt: number;
  updatedAt: number;
  /** 正しく閉じたか(閉じた・保存して未保存の変更が無いまま終わった) */
  closed: boolean;
  /** 最後に知った時点で、未保存の変更があったか */
  dirty: boolean;
};

/** バックアップ1つの記録(中身のバイト列は、別に保存する) */
export type BackupEntry = {
  id: string;
  sessionId: string;
  createdAt: number;
  reason: BackupReason;
  entityCount: number;
  byteLength: number;
  /** 元の DXF を、ZIP の外(作業ごとに1つ)に保存したか。false なら、ZIP の中に入っている(または、取り込んでいない図面) */
  externalSource: boolean;
};

const newestFirst = <T extends { createdAt: number }>(a: T, b: T) => b.createdAt - a.createdAt;

/**
 * 移行前のファイルそのもの(reason "migration")は、世代の整理・保存の成功・保存済みの図面を閉じる、では消さない
 * (上書き保存したあとでも、移行前に戻せるように)。消えるのは、作業ごと消すとき(破棄・作業の数の上限)だけ
 */
export function isKeptBackup(backup: BackupEntry): boolean {
  return backup.reason === "migration";
}

/** 作業ごとに、新しいものから keep 個を残し、残りのバックアップの ID を返す(移行前のファイルは、数えず・消さない) */
export function backupsToPrune(backups: readonly BackupEntry[], keep = BACKUPS_PER_SESSION): string[] {
  const bySession = new Map<string, BackupEntry[]>();
  for (const backup of backups) {
    if (isKeptBackup(backup)) continue;
    const list = bySession.get(backup.sessionId) ?? [];
    list.push(backup);
    bySession.set(backup.sessionId, list);
  }
  const pruned: string[] = [];
  for (const list of bySession.values()) pruned.push(...list.sort(newestFirst).slice(keep).map((backup) => backup.id));
  return pruned;
}

/** 古い作業から消して max 件にする。消す作業の ID を返す(keepIds = いま開いている作業など。消さない) */
export function sessionsToPrune(sessions: readonly BackupSession[], keepIds: ReadonlySet<string>, max = MAX_SESSIONS): string[] {
  const excess = sessions.length - max;
  if (excess <= 0) return [];
  return [...sessions]
    .filter((session) => !keepIds.has(session.sessionId))
    .sort((a, b) => a.updatedAt - b.updatedAt)
    .slice(0, excess)
    .map((session) => session.sessionId);
}

/**
 * 作業のバックアップのうち、消すもの。all = すべて(破棄)。false なら、移行前のファイルは残す(保存の成功・保存済みの図面を閉じる)
 */
export function backupsToRemove(backups: readonly BackupEntry[], all: boolean): string[] {
  return backups.filter((backup) => all || !isKeptBackup(backup)).map((backup) => backup.id);
}

export type RecoverableSession = { session: BackupSession; latest: BackupEntry; backups: BackupEntry[] };

function withBackups(sessions: readonly BackupSession[], backups: readonly BackupEntry[], liveIds: ReadonlySet<string>, include: (session: BackupSession) => boolean): RecoverableSession[] {
  const result: RecoverableSession[] = [];
  for (const session of sessions) {
    if (liveIds.has(session.sessionId) || !include(session)) continue;
    const own = backups.filter((backup) => backup.sessionId === session.sessionId).sort(newestFirst);
    if (own.length > 0) result.push({ session, latest: own[0], backups: own });
  }
  return result.sort((a, b) => b.latest.createdAt - a.latest.createdAt);
}

/**
 * 復元を尋ねる作業: 正しく閉じておらず、未保存の変更があり、バックアップがあり、ほかのタブで開いていないもの(liveIds 以外)。新しい順
 */
export function recoverableSessions(sessions: readonly BackupSession[], backups: readonly BackupEntry[], liveIds: ReadonlySet<string>): RecoverableSession[] {
  return withBackups(sessions, backups, liveIds, (session) => !session.closed && session.dirty);
}

/** バックアップのある作業の一覧(RECOVER で選ぶ。正しく閉じた作業も含む。ほかのタブで開いている作業は除く)。新しい順 */
export function listedSessions(sessions: readonly BackupSession[], backups: readonly BackupEntry[], liveIds: ReadonlySet<string>): RecoverableSession[] {
  return withBackups(sessions, backups, liveIds, () => true);
}

/** この数の図形を変える操作は、前にバックアップするか */
export function isLargeChange(changeCount: number): boolean {
  return changeCount >= LARGE_CHANGE_THRESHOLD;
}

/**
 * 定期のバックアップをするか: 未保存の変更があり、前のバックアップから図面が変わっていて、前のバックアップ
 * (まだ無ければ、図面を開いた時点。lastBackupAt に渡す)から、間隔が空いている
 */
export function shouldBackupOnInterval(state: { isDirty: boolean; stateToken: string | number; lastBackupToken: string | number | null; lastBackupAt: number; now: number }): boolean {
  if (!state.isDirty) return false;
  if (state.lastBackupToken === state.stateToken) return false;
  return state.now - state.lastBackupAt >= BACKUP_INTERVAL_MS;
}
