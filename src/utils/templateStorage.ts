// ユーザーテンプレート(Phase 28c)の保存先(このブラウザの IndexedDB)。図面とは別の、利用者ごとのデータ。ブロックライブラリ(blockLibraryStorage)と同じ作り。
// 保存先が使えない環境(プライベートウィンドウ・古いブラウザ・保存の拒否)では、available = false(null)を返し、画面は、開いている間だけのテンプレートとして動く。
import { MAX_TEMPLATE_BYTES, validateTemplateName } from "../core/template/templateRules";

const DB_NAME = "cad-viewer.templates";
const DB_VERSION = 1;
const STORE = "templates";

/** 保存する 1 件。bytes = テンプレートファイル(.cadtmpl)の中身 */
export type TemplateRecord = { name: string; savedAt: string; bytes: Uint8Array };

export type TemplateStore = {
  /** 保存してある全件(読めない件は、除いて、その数を返す) */
  loadAll: () => Promise<{ records: TemplateRecord[]; skipped: number }>;
  /** 1 件を保存する(同じ名前[大文字小文字を区別しない]の件は、置き換える) */
  put: (record: TemplateRecord) => Promise<void>;
  remove: (name: string) => Promise<void>;
  /** 名前を変える(古い名前の件を消し、新しい件を入れる。1 つのトランザクション) */
  replace: (oldName: string, record: TemplateRecord) => Promise<void>;
};

const keyOf = (name: string): string => name.toUpperCase();

/** 保存先から読んだ値が、1 件の形か(外から来たデータとして確かめる) */
export function parseTemplateRecord(value: unknown): TemplateRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const item = value as Record<string, unknown>;
  // 名前は、登録のときと同じ決まりで確かめる(内蔵の名前・禁止文字・前後の空白があるものは、読まない)
  if (typeof item.name !== "string" || !validateTemplateName(item.name, []).ok || item.name !== item.name.trim()) return null;
  if (typeof item.savedAt !== "string") return null;
  if (!(item.bytes instanceof Uint8Array) || item.bytes.byteLength === 0 || item.bytes.byteLength > MAX_TEMPLATE_BYTES) return null;
  return { name: item.name, savedAt: item.savedAt, bytes: item.bytes };
}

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

/** 保存先を開く。使えなければ null */
export async function openTemplateStore(): Promise<TemplateStore | null> {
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
      const records: TemplateRecord[] = [];
      let skipped = 0;
      for (const value of values) {
        const record = parseTemplateRecord(value);
        if (record === null) skipped++;
        else records.push(record);
      }
      return { records, skipped };
    },
    async put(record) {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(record, keyOf(record.name));
      await transactionDone(tx);
    },
    async remove(name) {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(keyOf(name));
      await transactionDone(tx);
    },
    async replace(oldName, record) {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      store.delete(keyOf(oldName));
      store.put(record, keyOf(record.name));
      await transactionDone(tx);
    },
  };
}
