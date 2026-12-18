// Windows アプリ(Tauri 2。Phase 30b)の中でだけ働く処理。Web 版(ブラウザ)では、何もしない。
// アプリのウィンドウを閉じるときは、ブラウザの「このページを離れますか」(beforeunload)の確認が出ない。
// そこで、閉じる操作を受け取り、未保存の変更があれば、確かめてから閉じる。
import { isTauri } from "@tauri-apps/api/core";

/** Windows アプリ(Tauri)の中で動いているか */
export function isDesktopApp(): boolean {
  return isTauri();
}

/**
 * アプリのウィンドウを閉じる操作を見張る。閉じてよいかを shouldClose に尋ね、false ならウィンドウを閉じない。
 * Web 版では何もしない。返す関数で、見張るのをやめる。
 * (見張りを始めるまでの、起動直後のわずかな間は、確認なしに閉じる。まだ作業が無いので、失うものは無い)
 * 見張りを始められなかったときは onFailed を呼ぶ(閉じる前の確認が効かないことを、利用者に知らせるため)。
 */
export function watchDesktopWindowClose(shouldClose: () => boolean, onFailed: () => void = () => {}): () => void {
  if (!isDesktopApp()) return () => {};
  let stopped = false;
  let unlisten: (() => void) | null = null;
  // ウィンドウの部品は、アプリの中でだけ読み込む(Web 版の最初の読み込みを増やさない)
  void import("@tauri-apps/api/window")
    .then(({ getCurrentWindow }) =>
      getCurrentWindow().onCloseRequested((event) => {
        if (!shouldClose()) event.preventDefault();
      }),
    )
    .then((stop) => {
      if (stopped) stop();
      else unlisten = stop;
    })
    .catch((error: unknown) => {
      console.error("[desktopApp] failed to watch the window close", error);
      if (!stopped) onFailed();
    });
  return () => {
    stopped = true;
    unlisten?.();
  };
}
