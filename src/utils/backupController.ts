// 自動バックアップの進め方(Phase 21)。図面を開くたびに作業(session)を始め、未保存の変更があれば定期的に、
// また大きな操作の前に、プロジェクトの形でバックアップする(ワーカーで作り、IndexedDB に入れる)。
// - 作業を始めるとき、Web Locks で「この作業は、このタブで開いている」印を持つ(ほかのタブが、復元を尋ねないように)。
// - 保存済みで閉じたときは、作業ごと消す。未保存の変更を捨てて閉じた・別の図面を開いたときは、RECOVER 用に残す。
//   保存に成功したら、その作業のバックアップを消す(元の DXF は、次のバックアップのために残す。保存の間に編集があれば、消さない)。
// - 移行前のファイルそのもの(reason "migration")は、保存の成功・保存済みの図面を閉じる、では消さない。
// - バックアップの中身(作業・図面の状態)は、呼んだ時点で決める(前のバックアップを待つ間に、図面が変わる・別の図面になるため)。
// - ページを閉じるとき、未保存の変更が無ければ、正しく閉じた印を付ける(印が無いまま残った作業だけが、次に復元を尋ねられる)。
import { listedSessions, recoverableSessions, shouldBackupOnInterval } from "../app/document/backupPolicy";
import type { BackupEntry, BackupReason, BackupSession, RecoverableSession } from "../app/document/backupPolicy";
import type { ProjectContent } from "../core/project/projectFormat";
import { openBackupStore } from "./backupStorage";
import type { BackupStore } from "./backupStorage";
import { buildProjectInWorker } from "./projectBuilder";

/**
 * バックアップする図面の、いまの状態(画面の側が返す)。stateToken = 図面とスタイルの状態の識別(同じなら、前のバックアップと同じ中身)
 */
export type BackupSnapshot = { content: ProjectContent; sourceBytes: Uint8Array | null; stateToken: string; isDirty: boolean };

const LOCK_PREFIX = "cad-backup:";

type LockManagerLike = {
  request: (name: string, options: { mode: "exclusive" }, callback: () => Promise<void>) => Promise<void>;
  query: () => Promise<{ held?: Array<{ name?: string }> }>;
};

function lockManager(): LockManagerLike | null {
  const locks = (navigator as Navigator & { locks?: LockManagerLike }).locks;
  return locks === undefined ? null : locks;
}

function newId(): string {
  return typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** ほかのタブで開いている作業(Web Locks の印を持っている作業)。Web Locks が無ければ、空 */
async function liveSessionIds(): Promise<Set<string>> {
  const locks = lockManager();
  if (locks === null) return new Set();
  const state = await locks.query();
  return new Set((state.held ?? []).map((lock) => lock.name ?? "").filter((name) => name.startsWith(LOCK_PREFIX)).map((name) => name.slice(LOCK_PREFIX.length)));
}

export class BackupController {
  private session: BackupSession | null = null;
  private releaseLock: (() => void) | null = null;
  private lastBackupToken: string | null = null;
  private lastBackupAt = 0;
  private knownDirty = false;
  /** ダウンロードで保存した作業(閉じても、バックアップを RECOVER 用に残す) */
  private keepOnEnd = false;
  private running: Promise<void> | null = null;

  private getSnapshot: () => BackupSnapshot | null = () => null;
  private onMessage: (message: string) => void = () => undefined;

  /** 図面の状態の読み方と、知らせの出し方をつなぐ(画面の側が、描画のあとに呼ぶ) */
  connect(getSnapshot: () => BackupSnapshot | null, onMessage: (message: string) => void): void {
    this.getSnapshot = getSnapshot;
    this.onMessage = onMessage;
  }

  private store(): Promise<BackupStore | null> {
    return openBackupStore();
  }

  get sessionId(): string | null {
    return this.session?.sessionId ?? null;
  }

  /**
   * 図面を開いた。新しい作業を始める(前の作業が残っていれば、閉じたものとして扱う。未保存の変更があった作業は、RECOVER 用に残す)。
   * dirty = 開いた時点で未保存か(バックアップから復元した図面)
   */
  start(title: string, dirty = false): void {
    this.end(this.knownDirty);
    const now = Date.now();
    const session: BackupSession = { sessionId: newId(), title, startedAt: now, updatedAt: now, closed: false, dirty };
    this.session = session;
    this.lastBackupToken = null;
    this.lastBackupAt = now;
    this.knownDirty = dirty;
    this.keepOnEnd = false;
    const locks = lockManager();
    if (locks !== null) {
      void locks
        .request(`${LOCK_PREFIX}${session.sessionId}`, { mode: "exclusive" }, () => new Promise<void>((resolve) => (this.releaseLock = resolve)))
        .catch(() => undefined);
    }
    void this.store()
      .then((store) => store?.putSession(session))
      .catch((error) => console.warn("[backup] 作業の記録を書けませんでした", error));
  }

  /**
   * 図面を閉じた。keepBackups = 未保存の変更を捨てて閉じた(別の図面を開く前のバックアップなどを、RECOVER で選べるように残す。
   * 自動では尋ねない)。false なら、作業ごと消す(保存済みで、バックアップは要らない)
   */
  end(keepBackups: boolean): void {
    const session = this.session;
    if (session === null) return;
    const keep = keepBackups || this.keepOnEnd;
    this.session = null;
    this.releaseLock?.();
    this.releaseLock = null;
    const pending = this.running ?? Promise.resolve();
    void pending
      .then(() => this.store())
      .then((store) =>
        keep ? store?.updateSession(session.sessionId, { closed: true, updatedAt: Date.now() }) : store?.removeSessionBackups(session.sessionId, { withSession: true, keepMigration: true }),
      )
      .catch((error) => console.warn("[backup] 作業の記録を書き換えられませんでした", error));
  }

  /** 図面の名前が変わった(名前を付けて保存) */
  setTitle(title: string): void {
    if (this.session === null || this.session.title === title) return;
    this.session = { ...this.session, title };
    const sessionId = this.session.sessionId;
    void this.store().then((store) => store?.updateSession(sessionId, { title })).catch(() => undefined);
  }

  /** 未保存の状態が変わったら、作業の記録に書く(ブラウザが落ちたとき、復元を尋ねるかの判断に使う) */
  noteDirty(isDirty: boolean): void {
    if (this.session === null || this.knownDirty === isDirty) return;
    this.knownDirty = isDirty;
    const sessionId = this.session.sessionId;
    void this.store().then((store) => store?.updateSession(sessionId, { dirty: isDirty, updatedAt: Date.now() })).catch(() => undefined);
  }

  /**
   * 保存に成功した。この作業のバックアップは要らない(元の DXF・移行前のファイルは残す)。
   * stillDirty = 保存の間に編集があり、まだ未保存の変更がある(バックアップを消さず、未保存の印も残す)。
   * keepBackups = 保存できたか確かめられない(ダウンロード。取り消された・失敗したかもしれない)ので、バックアップを残す
   */
  saved(options: { stillDirty: boolean; keepBackups: boolean }): void {
    if (this.session === null) return;
    const sessionId = this.session.sessionId;
    this.knownDirty = options.stillDirty;
    if (options.stillDirty) return;
    if (options.keepBackups) {
      // 保存した内容を残し、閉じても消さない(ダウンロードが取り消された・失敗したときに、RECOVER で戻せる)
      this.keepOnEnd = true;
      void this.backup("download");
    } else {
      // バックアップを消すので、Undo で同じ状態に戻ったときも、もう一度バックアップする
      this.lastBackupToken = null;
    }
    const pending = this.running ?? Promise.resolve();
    void pending
      .then(() => this.store())
      .then(async (store) => {
        if (!options.keepBackups) await store?.removeSessionBackups(sessionId, { withSession: false, keepMigration: true });
        await store?.updateSession(sessionId, { dirty: false, updatedAt: Date.now() });
      })
      .catch(() => undefined);
  }

  /** ページを閉じる。未保存の変更が無ければ、正しく閉じた印を付ける */
  pageHide(isDirty: boolean): void {
    if (this.session === null) return;
    const sessionId = this.session.sessionId;
    void this.store().then((store) => store?.updateSession(sessionId, isDirty ? { dirty: true, updatedAt: Date.now() } : { closed: true, dirty: false })).catch(() => undefined);
  }

  /** 定期の確かめ(画面の側が、30 秒ごとなどに呼ぶ)。5 分以上空いていて、まだバックアップしていない変更があれば、バックアップする */
  tick(now = Date.now()): void {
    const snapshot = this.getSnapshot();
    if (snapshot === null || this.session === null) return;
    if (shouldBackupOnInterval({ isDirty: snapshot.isDirty, stateToken: snapshot.stateToken, lastBackupToken: this.lastBackupToken, lastBackupAt: this.lastBackupAt, now })) {
      void this.backup("interval");
    }
  }

  /**
   * いまの図面(override があれば、その中身)をバックアップする。失敗しても、作業は止めない(理由を知らせるだけ)。
   * 前のバックアップが終わっていなければ、終わってから行う
   */
  backup(reason: BackupReason, override?: Pick<BackupSnapshot, "content">): Promise<void> {
    // 中身は、呼んだ時点で決める(大きな操作の「前」の状態を残すため。前のバックアップを待つ間に、図面が変わる・別の図面になる)
    const session = this.session;
    const snapshot = this.getSnapshot();
    if (session === null || snapshot === null) return Promise.resolve();
    const content = override?.content ?? snapshot.content;
    const sourceBytes = snapshot.sourceBytes;
    const run = async () => {
      const store = await this.store();
      if (store === null) return;
      try {
        if (content.source !== null && sourceBytes === null) throw new Error("取り込んだ元の DXF がありません");
        const built = await buildProjectInWorker(content, null, { embedSource: false });
        if (content.source !== null && sourceBytes !== null) await store.ensureSource(session.sessionId, sourceBytes);
        const entry: BackupEntry = {
          id: newId(),
          sessionId: session.sessionId,
          createdAt: Date.now(),
          reason,
          entityCount: built.entityCount,
          byteLength: built.bytes.byteLength,
          externalSource: content.source !== null,
        };
        // ほかのタブで開いている作業も、作業の数の整理で消さない
        const keep = await liveSessionIds().catch(() => new Set<string>());
        keep.add(session.sessionId);
        if (this.session !== null) keep.add(this.session.sessionId);
        await store.addBackup(entry, built.bytes, keep);
        // ダウンロードで保存した内容は、未保存の変更ではない(復元を尋ねる印は付けない)
        const unsaved = reason !== "download";
        if (unsaved) await store.updateSession(session.sessionId, { dirty: true, updatedAt: entry.createdAt });
        // 待つ間に、別の図面の作業になっていれば、いまの作業の状態は変えない
        if (this.session === session) {
          if (unsaved) this.knownDirty = true;
          if (override === undefined) this.lastBackupToken = snapshot.stateToken;
          this.lastBackupAt = entry.createdAt;
        }
      } catch (error) {
        console.warn("[backup] バックアップに失敗しました", error);
        this.onMessage(`自動バックアップに失敗しました: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    // 前のバックアップが失敗しても、次は行う(待つ先 tail は、失敗を飲み込む)
    const next = (this.running ?? Promise.resolve()).then(run);
    const tail: Promise<void> = next
      .catch(() => undefined)
      .finally(() => {
        if (this.running === tail) this.running = null;
      });
    this.running = tail;
    return next;
  }

  /** 古い版のファイルを移行して開く前に、移行前のファイルそのものを残す(元の DXF は、ファイルの中に入っている) */
  async backupOriginal(bytes: Uint8Array, entityCount: number): Promise<void> {
    const session = this.session;
    const store = await this.store();
    if (session === null || store === null) return;
    try {
      const entry: BackupEntry = { id: newId(), sessionId: session.sessionId, createdAt: Date.now(), reason: "migration", entityCount, byteLength: bytes.byteLength, externalSource: false };
      const keep = await liveSessionIds().catch(() => new Set<string>());
      keep.add(session.sessionId);
      await store.addBackup(entry, bytes, keep);
    } catch (error) {
      this.onMessage(`移行前のファイルを、バックアップに残せませんでした: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/** 復元を尋ねる作業(正しく閉じずに終わった作業)。保存先が使えなければ、空 */
export async function findRecoverableSessions(): Promise<RecoverableSession[]> {
  const store = await openBackupStore();
  if (store === null) return [];
  return recoverableSessions(await store.listSessions(), await store.listBackups(), await liveSessionIds());
}

/** バックアップのある作業の一覧(RECOVER)。excludeId = いまの作業 */
export async function listBackupSessions(excludeId: string | null): Promise<RecoverableSession[]> {
  const store = await openBackupStore();
  if (store === null) return [];
  const live = await liveSessionIds();
  if (excludeId !== null) live.add(excludeId);
  return listedSessions(await store.listSessions(), await store.listBackups(), live);
}

/** バックアップを読む(中身と、作業の元の DXF) */
export async function readBackup(backupId: string) {
  const store = await openBackupStore();
  return store === null ? null : store.readBackup(backupId);
}

/** 作業のバックアップを捨てる(破棄) */
export async function discardSession(sessionId: string): Promise<void> {
  const store = await openBackupStore();
  await store?.removeSessionBackups(sessionId, { withSession: true, keepMigration: false });
}

/** 復元した作業は、次から自動では尋ねない(一覧[RECOVER]には、消えるまで残る) */
export async function markSessionHandled(sessionId: string): Promise<void> {
  const store = await openBackupStore();
  await store?.updateSession(sessionId, { closed: true });
}
