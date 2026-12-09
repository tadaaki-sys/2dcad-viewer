// 自動バックアップ(Phase 21。要件 #76・#95)の保存先: このブラウザの IndexedDB。正式なファイルとは別の場所で、ファイルを上書きしない。
// - sessions: 作業(図面を開いてから閉じるまで)の記録。正しく閉じたかの印(closed)と、未保存の変更があったか(dirty)
// - backups: バックアップの記録(一覧を軽く読むため、中身は別に持つ)
// - backupData: バックアップの中身(プロジェクトファイルのバイト列。元の DXF は入れない)
// - sources: 作業ごとの元の DXF(取り込んだ図面だけ。大きいので、作業ごとに1回だけ保存する)
// 使えない環境(プライベートウィンドウ・保存の拒否)では、null を返し、画面はバックアップなしで動く。
import { backupsToPrune, backupsToRemove, sessionsToPrune } from "../app/document/backupPolicy";
import type { BackupEntry, BackupSession } from "../app/document/backupPolicy";

const DB_NAME = "cad-viewer.backup";
const DB_VERSION = 1;
const SESSIONS = "sessions";
const BACKUPS = "backups";
const BACKUP_DATA = "backupData";
const SOURCES = "sources";

export type BackupStore = {
  /** 作業の記録を書く(同じ ID は置き換える) */
  putSession: (session: BackupSession) => Promise<void>;
  /** 作業の記録を、一部だけ書き換える(無ければ何もしない) */
  updateSession: (sessionId: string, patch: Partial<Omit<BackupSession, "sessionId">>) => Promise<void>;
  listSessions: () => Promise<BackupSession[]>;
  listBackups: () => Promise<BackupEntry[]>;
  /** 元の DXF を、作業ごとに1回だけ保存する(すでにあれば、何もしない) */
  ensureSource: (sessionId: string, bytes: Uint8Array) => Promise<void>;
  /** バックアップを足し、古いもの(作業ごとに 3 世代を超えた分・10 件を超えた作業)を消す。keepIds = 消さない作業 */
  addBackup: (entry: BackupEntry, bytes: Uint8Array, keepIds: ReadonlySet<string>) => Promise<void>;
  /** バックアップの中身と、その作業の元の DXF(無ければ null) */
  readBackup: (backupId: string) => Promise<{ entry: BackupEntry; bytes: Uint8Array; source: Uint8Array | null } | null>;
  /**
   * 作業のバックアップを消す。withSession = 作業の記録と元の DXF も消す。
   * keepMigration = 移行前のファイルは残す(残ったときは、作業の記録を「閉じた」にして残す。RECOVER で選べる)
   */
  removeSessionBackups: (sessionId: string, options: { withSession: boolean; keepMigration: boolean }) => Promise<void>;
};

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("バックアップの保存先の操作に失敗しました"));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("バックアップの保存先の操作に失敗しました"));
    tx.onabort = () => reject(tx.error ?? new Error("バックアップを保存できませんでした(ブラウザの保存容量が足りない可能性があります)"));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SESSIONS)) db.createObjectStore(SESSIONS, { keyPath: "sessionId" });
      if (!db.objectStoreNames.contains(BACKUPS)) db.createObjectStore(BACKUPS, { keyPath: "id" }).createIndex("sessionId", "sessionId");
      if (!db.objectStoreNames.contains(BACKUP_DATA)) db.createObjectStore(BACKUP_DATA);
      if (!db.objectStoreNames.contains(SOURCES)) db.createObjectStore(SOURCES);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("バックアップの保存先を開けませんでした"));
    req.onblocked = () => reject(new Error("バックアップの保存先が、ほかのタブで使われています"));
  });
}

/** 外から読んだ記録が、作業の形か(壊れた記録は、無視する) */
function isSession(value: unknown): value is BackupSession {
  const v = value as Partial<BackupSession> | null;
  return typeof v === "object" && v !== null && typeof v.sessionId === "string" && typeof v.title === "string" && typeof v.startedAt === "number" && typeof v.updatedAt === "number" && typeof v.closed === "boolean" && typeof v.dirty === "boolean";
}

function isEntry(value: unknown): value is BackupEntry {
  const v = value as Partial<BackupEntry> | null;
  return typeof v === "object" && v !== null && typeof v.id === "string" && typeof v.sessionId === "string" && typeof v.createdAt === "number" && typeof v.reason === "string" && typeof v.entityCount === "number" && typeof v.byteLength === "number" && typeof v.externalSource === "boolean";
}

let opened: Promise<BackupStore | null> | null = null;

/** 保存先を開く(1回だけ開いて、使い回す)。使えなければ null */
export function openBackupStore(): Promise<BackupStore | null> {
  opened ??= createStore();
  return opened;
}

async function createStore(): Promise<BackupStore | null> {
  let db: IDBDatabase;
  try {
    if (typeof window === "undefined" || window.indexedDB === undefined || window.indexedDB === null) return null;
    db = await openDatabase();
  } catch (error) {
    console.warn("[backup] 保存先を開けません。自動バックアップは無効です", error);
    return null;
  }

  async function removeBackups(tx: IDBTransaction, ids: readonly string[]) {
    for (const id of ids) {
      tx.objectStore(BACKUPS).delete(id);
      tx.objectStore(BACKUP_DATA).delete(id);
    }
  }

  async function backupIdsOf(tx: IDBTransaction, sessionId: string): Promise<string[]> {
    const keys = await request(tx.objectStore(BACKUPS).index("sessionId").getAllKeys(IDBKeyRange.only(sessionId)));
    return keys.map(String);
  }

  async function backupsOf(tx: IDBTransaction, sessionId: string): Promise<BackupEntry[]> {
    return (await request(tx.objectStore(BACKUPS).index("sessionId").getAll(IDBKeyRange.only(sessionId)))).filter(isEntry);
  }

  const store: BackupStore = {
    async putSession(session) {
      const tx = db.transaction(SESSIONS, "readwrite");
      tx.objectStore(SESSIONS).put(session);
      await transactionDone(tx);
    },
    async updateSession(sessionId, patch) {
      const tx = db.transaction(SESSIONS, "readwrite");
      const current = await request(tx.objectStore(SESSIONS).get(sessionId));
      if (isSession(current)) tx.objectStore(SESSIONS).put({ ...current, ...patch, sessionId });
      await transactionDone(tx);
    },
    async listSessions() {
      const tx = db.transaction(SESSIONS, "readonly");
      return (await request(tx.objectStore(SESSIONS).getAll())).filter(isSession);
    },
    async listBackups() {
      const tx = db.transaction(BACKUPS, "readonly");
      return (await request(tx.objectStore(BACKUPS).getAll())).filter(isEntry);
    },
    async ensureSource(sessionId, bytes) {
      const tx = db.transaction(SOURCES, "readwrite");
      const existing = await request(tx.objectStore(SOURCES).getKey(sessionId));
      if (existing === undefined) tx.objectStore(SOURCES).put(bytes, sessionId);
      await transactionDone(tx);
    },
    async addBackup(entry, bytes, keepIds) {
      const tx = db.transaction([SESSIONS, BACKUPS, BACKUP_DATA, SOURCES], "readwrite");
      tx.objectStore(BACKUPS).put(entry);
      tx.objectStore(BACKUP_DATA).put(bytes, entry.id);
      const backups = [...(await request(tx.objectStore(BACKUPS).getAll())).filter(isEntry).filter((b) => b.id !== entry.id), entry];
      await removeBackups(tx, backupsToPrune(backups));
      const sessions = (await request(tx.objectStore(SESSIONS).getAll())).filter(isSession);
      const keep = new Set([...keepIds, entry.sessionId]);
      for (const sessionId of sessionsToPrune(sessions, keep)) {
        await removeBackups(tx, await backupIdsOf(tx, sessionId));
        tx.objectStore(SESSIONS).delete(sessionId);
        tx.objectStore(SOURCES).delete(sessionId);
      }
      await transactionDone(tx);
    },
    async readBackup(backupId) {
      const tx = db.transaction([BACKUPS, BACKUP_DATA, SOURCES], "readonly");
      const entry = await request(tx.objectStore(BACKUPS).get(backupId));
      if (!isEntry(entry)) return null;
      const bytes = await request(tx.objectStore(BACKUP_DATA).get(backupId));
      if (!(bytes instanceof Uint8Array)) return null;
      const source = entry.externalSource ? await request(tx.objectStore(SOURCES).get(entry.sessionId)) : null;
      if (entry.externalSource && !(source instanceof Uint8Array)) return null;
      return { entry, bytes, source: source instanceof Uint8Array ? source : null };
    },
    async removeSessionBackups(sessionId, { withSession, keepMigration }) {
      const tx = db.transaction([SESSIONS, BACKUPS, BACKUP_DATA, SOURCES], "readwrite");
      const backups = await backupsOf(tx, sessionId);
      const removed = backupsToRemove(backups, !keepMigration);
      await removeBackups(tx, removed);
      if (withSession) {
        // 移行前のファイルは、元の DXF を中に持つので、作業の元の DXF は消してよい
        tx.objectStore(SOURCES).delete(sessionId);
        if (removed.length === backups.length) tx.objectStore(SESSIONS).delete(sessionId);
        else {
          const current = await request(tx.objectStore(SESSIONS).get(sessionId));
          if (isSession(current)) tx.objectStore(SESSIONS).put({ ...current, closed: true, dirty: false, updatedAt: Date.now() });
        }
      }
      await transactionDone(tx);
    },
  };
  return store;
}
