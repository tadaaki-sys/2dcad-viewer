// ユーザーテンプレート(Phase 28c)の状態と、保存先(IndexedDB)への書き込み。図面とは別のデータで、図面の Undo には入らない。
// 保存先が使えないときは、開いている間だけのテンプレートとして動く(status = "memory")。
// 読み込みが終わるまでは変更を断り、変更は1つずつ順に行う(useBlockLibrary と同じ。画面と保存先が食い違わないように)。
import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_TEMPLATES, validateTemplateName } from "../core/template/templateRules";
import { createLibraryQueue } from "../utils/libraryQueue";
import type { LibraryQueue } from "../utils/libraryQueue";
import { openTemplateStore } from "../utils/templateStorage";
import type { TemplateRecord, TemplateStore } from "../utils/templateStorage";

/** loading = 読み込み中、ready = 保存先に保存する、memory = 保存先が使えない(開いている間だけ) */
export type TemplatesStatus = "loading" | "ready" | "memory";

export type TemplateOutcome = { ok: true; message: string } | { ok: false; message: string };

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const byName = (a: TemplateRecord, b: TemplateRecord): number => a.name.localeCompare(b.name, "ja");

export function useTemplates() {
  const [records, setRecords] = useState<readonly TemplateRecord[]>([]);
  const [status, setStatus] = useState<TemplatesStatus>("loading");
  const [loadNote, setLoadNote] = useState<string | null>(null);
  const storeRef = useRef<TemplateStore | null>(null);
  // 最新の一覧(書き込みの関数が、古い一覧を見ないように)
  const recordsRef = useRef<readonly TemplateRecord[]>([]);
  const commit = useCallback((next: readonly TemplateRecord[]) => {
    const sorted = next.slice().sort(byName);
    recordsRef.current = sorted;
    setRecords(sorted);
  }, []);
  const queueRef = useRef<LibraryQueue | null>(null);
  queueRef.current ??= createLibraryQueue();
  const mutate = useCallback((run: () => Promise<TemplateOutcome>): Promise<TemplateOutcome> => (queueRef.current as LibraryQueue).run(run), []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const store = await openTemplateStore();
      if (cancelled) return;
      if (store === null) {
        queueRef.current?.markReady();
        setStatus("memory");
        return;
      }
      try {
        const loaded = await store.loadAll();
        if (cancelled) return;
        storeRef.current = store;
        commit(loaded.records);
        queueRef.current?.markReady();
        setStatus("ready");
        if (loaded.skipped > 0) setLoadNote(`保存してあった ${loaded.skipped} 件は、読めなかったため、表示していません`);
      } catch (error) {
        if (cancelled) return;
        queueRef.current?.markReady();
        setStatus("memory");
        setLoadNote(`テンプレートを読み込めませんでした(${errorText(error)})。開いている間だけ使えます`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [commit]);

  const persist = useCallback(async (write: (store: TemplateStore) => Promise<void>): Promise<string | null> => {
    const store = storeRef.current;
    if (store === null) return null;
    try {
      await write(store);
      return null;
    } catch (error) {
      return `テンプレートを保存できませんでした: ${errorText(error)}`;
    }
  }, []);

  /** 名前の一覧(大文字小文字を区別せずに探すため、そのまま返す) */
  const find = useCallback((name: string): TemplateRecord | undefined => recordsRef.current.find((record) => record.name.toUpperCase() === name.trim().toUpperCase()), []);

  /** 登録する(overwrite でなければ、同じ名前があると断る) */
  const register = useCallback(
    (rawName: string, bytes: Uint8Array, overwrite: boolean): Promise<TemplateOutcome> =>
      mutate(async () => {
        const existing = recordsRef.current.find((record) => record.name.toUpperCase() === rawName.trim().toUpperCase());
        const checked = validateTemplateName(
          rawName,
          recordsRef.current.map((record) => record.name),
          overwrite ? existing?.name : undefined,
        );
        if (!checked.ok) return { ok: false, message: checked.error };
        if (existing === undefined && recordsRef.current.length >= MAX_TEMPLATES) return { ok: false, message: `テンプレートは ${MAX_TEMPLATES} 件までです。不要なものを削除してください` };
        const record: TemplateRecord = { name: checked.value, savedAt: new Date().toISOString(), bytes };
        const error = await persist((store) => (existing !== undefined && existing.name !== record.name ? store.replace(existing.name, record) : store.put(record)));
        if (error !== null) return { ok: false, message: error };
        commit([...recordsRef.current.filter((item) => item !== existing), record]);
        return { ok: true, message: `テンプレート「${record.name}」を${existing === undefined ? "登録" : "上書き"}しました` };
      }),
    [commit, persist, mutate],
  );

  const rename = useCallback(
    (from: string, to: string): Promise<TemplateOutcome> =>
      mutate(async () => {
        const record = recordsRef.current.find((item) => item.name === from);
        if (record === undefined) return { ok: false, message: `テンプレート「${from}」はありません` };
        const checked = validateTemplateName(
          to,
          recordsRef.current.map((item) => item.name),
          record.name,
        );
        if (!checked.ok) return { ok: false, message: checked.error };
        if (checked.value === record.name) return { ok: false, message: "名前が変わっていません" };
        const next: TemplateRecord = { ...record, name: checked.value };
        const error = await persist((store) => store.replace(record.name, next));
        if (error !== null) return { ok: false, message: error };
        commit(recordsRef.current.map((item) => (item === record ? next : item)));
        return { ok: true, message: `テンプレート「${record.name}」を「${next.name}」に変えました` };
      }),
    [commit, persist, mutate],
  );

  /** 削除する(元に戻せない。画面の側で、確認してから呼ぶ) */
  const remove = useCallback(
    (name: string): Promise<TemplateOutcome> =>
      mutate(async () => {
        const record = recordsRef.current.find((item) => item.name === name);
        if (record === undefined) return { ok: false, message: `テンプレート「${name}」はありません` };
        const error = await persist((store) => store.remove(record.name));
        if (error !== null) return { ok: false, message: error };
        commit(recordsRef.current.filter((item) => item !== record));
        return { ok: true, message: `テンプレート「${record.name}」を削除しました` };
      }),
    [commit, persist, mutate],
  );

  return { records, status, loadNote, find, register, rename, remove };
}
