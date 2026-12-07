// ブロックライブラリ(Phase 20b)の変更の順番待ち。読み込みが終わるまでは変更を断り、終わったあとは、変更を1つずつ順に行う
// (保存先への書き込みを待つ間に、別の変更が古い一覧を見て、画面と保存先が食い違うのを防ぐ)。React に依存しない。

export type QueueOutcome = { ok: true; message: string } | { ok: false; message: string };

export const LIBRARY_LOADING_MESSAGE = "ライブラリを読み込んでいます。少し待ってから、もう一度操作してください";

export type LibraryQueue = {
  /** 読み込みが終わった(成功・失敗のどちらでも)。以後、変更を受け付ける */
  markReady: () => void;
  /** 変更を行う。読み込み中なら断る。前の変更が終わってから(失敗しても)始める */
  run: (change: () => Promise<QueueOutcome>) => Promise<QueueOutcome>;
};

export function createLibraryQueue(): LibraryQueue {
  let ready = false;
  let tail: Promise<unknown> = Promise.resolve();
  return {
    markReady: () => {
      ready = true;
    },
    run: (change) => {
      if (!ready) return Promise.resolve({ ok: false, message: LIBRARY_LOADING_MESSAGE });
      const next = tail.then(change, change);
      tail = next.catch(() => undefined);
      return next;
    },
  };
}
