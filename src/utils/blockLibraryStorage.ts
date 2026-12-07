// ブロックライブラリ(Phase 20b)の保存先(このブラウザの IndexedDB)。図面とは別の、利用者ごとのデータ。
// localStorage は容量が小さい(約 5MB)ので、大きなブロックも入る IndexedDB を使う。
// 保存先が使えない環境(プライベートウィンドウ・古いブラウザ・保存の拒否)では、available = false を返し、画面は、開いている間だけのライブラリとして動く。
import { parseLibraryEntry } from "../core/block/blockLibrary";
import type { LibraryEntry } from "../core/block/blockLibrary";

const DB_NAME = "cad-viewer.block-library";
const DB_VERSION = 1;
const STORE = "entries";

/** 保存先の操作。失敗は、例外として投げる(呼び出し側が、メッセージにする) */
export type BlockLibraryStore = {
  /** 保存してある全件(読めない件は、除いて、その数を返す) */
  loadAll: () => Promise<{ entries: LibraryEntry[]; skipped: number }>;
  /** 1件を保存する(同じ名前[大文字小文字を区別しない]の件は、置き換える) */
  put: (entry: LibraryEntry) => Promise<void>;
  /** 1件を削除する(名前は、大文字小文字を区別しない) */
  remove: (name: string) => Promise<void>;
  /** 名前を変える(古い名前の件を消し、新しい件を入れる。1つのトランザクション) */
  replace: (oldName: string, entry: LibraryEntry) => Promise<void>;
};

const keyOf = (name: string): string => name.toUpperCase();

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("保存先の操作に失敗しました"));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("保存先の操作に失敗しました"));
    tx.onabort = () => reject(tx.error ?? new Error("保存先の操作が中止されました(容量が足りない可能性があります)"));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("保存先を開けませんでした"));
    req.onblocked = () => reject(new Error("保存先が、ほかのタブで使われています"));
  });
}

/**
 * 保存先を開く。使えなければ null(画面は、保存しないライブラリとして動く)。
 * 件は、キー = 名前(大文字)で、そのまま(JSON の形)保存する。読むときは、外から来たデータとして確かめる。
 */
export async function openBlockLibraryStore(): Promise<BlockLibraryStore | null> {
  let db: IDBDatabase;
  try {
    if (typeof window === "undefined" || window.indexedDB === undefined || window.indexedDB === null) return null;
    db = await openDatabase();
  } catch {
    return null;
  }
  return {
    async loadAll() {
      const tx = db.transaction(STORE, "readonly");
      const values = await request(tx.objectStore(STORE).getAll());
      const entries: LibraryEntry[] = [];
      let skipped = 0;
      for (const value of values) {
        const parsed = parseLibraryEntry(value);
        if (parsed.ok) entries.push(parsed.entry);
        else skipped++;
      }
      return { entries, skipped };
    },
    async put(entry) {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(entry, keyOf(entry.name));
      await transactionDone(tx);
    },
    async remove(name) {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(keyOf(name));
      await transactionDone(tx);
    },
    async replace(oldName, entry) {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      store.delete(keyOf(oldName));
      store.put(entry, keyOf(entry.name));
      await transactionDone(tx);
    },
  };
}
