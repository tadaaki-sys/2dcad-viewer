// ブロックライブラリ(Phase 20b)の状態と、保存先(IndexedDB)への書き込み。図面とは別のデータで、図面の Undo には入らない。
// 保存先が使えないときは、開いている間だけのライブラリとして動く(status = "memory")。
// 読み込みが終わるまでは、変更を断る(保存されない変更・同じ名前の上書きを防ぐ)。変更は1つずつ順に行う(書き込みの待ちの間に、
// 別の変更が古い一覧を見て、画面と保存先が食い違うのを防ぐ)。
import { useCallback, useEffect, useRef, useState } from "react";
import { findEntry, parseLibraryEntry, removeEntry, retitleEntry, splitImport, upsertEntry } from "../core/block/blockLibrary";
import type { LibraryEntry } from "../core/block/blockLibrary";
import { validateBlockCategory, validateBlockName } from "../core/block/blockRules";
import { openBlockLibraryStore } from "../utils/blockLibraryStorage";
import type { BlockLibraryStore } from "../utils/blockLibraryStorage";
import { createLibraryQueue } from "../utils/libraryQueue";
import type { LibraryQueue } from "../utils/libraryQueue";

/** loading = 読み込み中、ready = 保存先に保存する、memory = 保存先が使えない(開いている間だけ) */
export type BlockLibraryStatus = "loading" | "ready" | "memory";

export type LibraryOutcome = { ok: true; message: string } | { ok: false; message: string };

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function useBlockLibrary() {
  const [entries, setEntries] = useState<readonly LibraryEntry[]>([]);
  const [status, setStatus] = useState<BlockLibraryStatus>("loading");
  const [loadNote, setLoadNote] = useState<string | null>(null);
  const storeRef = useRef<BlockLibraryStore | null>(null);
  // 最新の一覧(書き込みの関数が、古い一覧を見ないように)
  const entriesRef = useRef<readonly LibraryEntry[]>([]);
  const commit = useCallback((next: readonly LibraryEntry[]) => {
    entriesRef.current = next;
    setEntries(next);
  }, []);
  // 変更の順番待ち(読み込み中は断る・1つずつ順に)
  const queueRef = useRef<LibraryQueue | null>(null);
  queueRef.current ??= createLibraryQueue();
  const mutate = useCallback((run: () => Promise<LibraryOutcome>): Promise<LibraryOutcome> => (queueRef.current as LibraryQueue).run(run), []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const store = await openBlockLibraryStore();
      if (cancelled) return;
      if (store === null) {
        queueRef.current?.markReady();
        setStatus("memory");
        setLoadNote("このブラウザでは、ライブラリを保存できません(開いている間だけ使えます。ファイルへの書き出しはできます)");
        return;
      }
      try {
        const loaded = await store.loadAll();
        if (cancelled) return;
        storeRef.current = store;
        commit(loaded.entries);
        queueRef.current?.markReady();
        setStatus("ready");
        if (loaded.skipped > 0) setLoadNote(`保存してあった ${loaded.skipped} 件は、読めなかったため、表示していません`);
      } catch (error) {
        if (cancelled) return;
        queueRef.current?.markReady();
        setStatus("memory");
        setLoadNote(`ライブラリを読み込めませんでした(${errorText(error)})。開いている間だけ使えます`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [commit]);

  /** 保存先へ書く(使えないときは、何もしない)。失敗は、メッセージにする */
  const persist = useCallback(async (write: (store: BlockLibraryStore) => Promise<void>): Promise<string | null> => {
    const store = storeRef.current;
    if (store === null) return null;
    try {
      await write(store);
      return null;
    } catch (error) {
      return `ライブラリに保存できませんでした: ${errorText(error)}`;
    }
  }, []);

  /** 件を登録する(overwrite でなければ、同じ名前の件があると断る) */
  const register = useCallback(
    (raw: LibraryEntry, overwrite: boolean): Promise<LibraryOutcome> =>
      mutate(async () => {
        // 図面のブロックでも、ライブラリの上限(展開した点の数・入れ子の深さなど)を超えるものは、登録しない(読み戻せなくなるため)
        const parsed = parseLibraryEntry(raw);
        if (!parsed.ok) return { ok: false, message: `ブロック「${raw.name}」は、ライブラリに登録できません: ${parsed.error}` };
        const entry = parsed.entry;
        const existing = findEntry(entriesRef.current, entry.name);
        if (existing !== undefined && !overwrite) return { ok: false, message: `ライブラリに、ブロック「${existing.name}」がすでにあります` };
        // 同じ名前でも、大文字小文字が違うときは、古い件を消してから入れる
        const error = await persist((store) => (existing !== undefined && existing.name !== entry.name ? store.replace(existing.name, entry) : store.put(entry)));
        if (error !== null) return { ok: false, message: error };
        commit(upsertEntry(existing !== undefined ? removeEntry(entriesRef.current, existing.name) : entriesRef.current, entry));
        return { ok: true, message: `ブロック「${entry.name}」をライブラリに${existing === undefined ? "登録" : "上書き"}しました` };
      }),
    [commit, persist, mutate],
  );

  /** 件の名前・分類を変える */
  const retitle = useCallback(
    (name: string, nextName: string | null, nextCategory: string | null | undefined): Promise<LibraryOutcome> =>
      mutate(async () => {
        const entry = findEntry(entriesRef.current, name);
        if (entry === undefined) return { ok: false, message: `ライブラリに、ブロック「${name}」はありません` };
        const others = entriesRef.current.filter((item) => item !== entry).map((item) => ({ name: item.name }));
        let newName = entry.name;
        if (nextName !== null) {
          const checked = validateBlockName(nextName, others);
          if (!checked.ok) return { ok: false, message: checked.error };
          newName = checked.value;
        }
        const top = entry.blocks.find((block) => block.name.toUpperCase() === entry.name.toUpperCase());
        let category = top?.category ?? null;
        if (nextCategory !== undefined) {
          const checked = validateBlockCategory(nextCategory ?? "");
          if (!checked.ok) return { ok: false, message: checked.error };
          category = checked.value;
        }
        const next = retitleEntry(entry, newName, category);
        if (next === null) return { ok: false, message: `「${newName}」は、このブロックの中の入れ子のブロックと同じ名前です` };
        const error = await persist((store) => store.replace(entry.name, next));
        if (error !== null) return { ok: false, message: error };
        // 順に行うので、書き込みの間に一覧は変わらない(同じ件のまま)
        commit(entriesRef.current.map((item) => (item === entry ? next : item)));
        return { ok: true, message: nextName !== null ? `ライブラリのブロック「${entry.name}」を「${newName}」に変えました` : `ライブラリのブロック「${entry.name}」の分類を${category === null ? "外しました" : `「${category}」にしました`}` };
      }),
    [commit, persist, mutate],
  );

  /** 件を削除する(元に戻せない。画面の側で、確認してから呼ぶ) */
  const remove = useCallback(
    (name: string): Promise<LibraryOutcome> =>
      mutate(async () => {
        const entry = findEntry(entriesRef.current, name);
        if (entry === undefined) return { ok: false, message: `ライブラリに、ブロック「${name}」はありません` };
        const error = await persist((store) => store.remove(entry.name));
        if (error !== null) return { ok: false, message: error };
        commit(removeEntry(entriesRef.current, entry.name));
        return { ok: true, message: `ライブラリから、ブロック「${entry.name}」を削除しました` };
      }),
    [commit, persist, mutate],
  );

  /** ファイルから読んだ件を入れる。同じ名前の件は、overwrite なら上書き、そうでなければ飛ばす */
  const importEntries = useCallback(
    (incoming: readonly LibraryEntry[], overwrite: boolean): Promise<LibraryOutcome> =>
      mutate(async () => {
        const { fresh, conflicts } = splitImport(entriesRef.current, incoming);
        const toWrite = overwrite ? [...fresh, ...conflicts] : fresh;
        let list = entriesRef.current;
        for (const entry of toWrite) {
          const existing = findEntry(list, entry.name);
          const error = await persist((store) => (existing !== undefined && existing.name !== entry.name ? store.replace(existing.name, entry) : store.put(entry)));
          if (error !== null) {
            commit(list);
            return { ok: false, message: `${error}(${toWrite.indexOf(entry)} 件までは読み込みました)` };
          }
          list = upsertEntry(existing !== undefined ? removeEntry(list, existing.name) : list, entry);
        }
        commit(list);
        const skipped = overwrite ? 0 : conflicts.length;
        const replaced = overwrite ? conflicts.length : 0;
        return { ok: true, message: `ライブラリに ${toWrite.length} 件を読み込みました${replaced > 0 ? `(上書き ${replaced} 件)` : ""}${skipped > 0 ? `(同じ名前の ${skipped} 件は、飛ばしました)` : ""}` };
      }),
    [commit, persist, mutate],
  );

  return { entries, status, loadNote, register, retitle, remove, importEntries };
}
