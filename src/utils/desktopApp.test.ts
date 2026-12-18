// Windows アプリの閉じる前の確認(Phase 30b)。Tauri のウィンドウの部品は、偽物に置き換えて確かめる。
import { afterEach, describe, expect, it, vi } from "vitest";

type CloseHandler = (event: { preventDefault: () => void }) => void;
const state = vi.hoisted(() => ({ handler: null as CloseHandler | null, unlistened: 0, fail: false }));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onCloseRequested: (handler: CloseHandler) => {
      if (state.fail) return Promise.reject(new Error("no permission"));
      state.handler = handler;
      return Promise.resolve(() => {
        state.unlistened += 1;
      });
    },
  }),
}));

import { isDesktopApp, watchDesktopWindowClose } from "./desktopApp";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function requestClose(): boolean {
  let prevented = false;
  state.handler?.({ preventDefault: () => (prevented = true) });
  return prevented;
}

afterEach(() => {
  delete (globalThis as { isTauri?: boolean }).isTauri;
  state.handler = null;
  state.unlistened = 0;
  state.fail = false;
  vi.restoreAllMocks();
});

describe("desktopApp", () => {
  it("does nothing in the web version", async () => {
    expect(isDesktopApp()).toBe(false);
    const shouldClose = vi.fn(() => false);
    const stop = watchDesktopWindowClose(shouldClose);
    await flush();
    expect(state.handler).toBeNull();
    stop();
    expect(shouldClose).not.toHaveBeenCalled();
  });

  it("keeps the window open when shouldClose says no, and lets it close when yes", async () => {
    (globalThis as { isTauri?: boolean }).isTauri = true;
    expect(isDesktopApp()).toBe(true);
    let answer = false;
    const stop = watchDesktopWindowClose(() => answer);
    await flush();
    expect(requestClose()).toBe(true);
    answer = true;
    expect(requestClose()).toBe(false);
    stop();
    expect(state.unlistened).toBe(1);
  });

  it("stops watching even when stopped before the listener was ready", async () => {
    (globalThis as { isTauri?: boolean }).isTauri = true;
    const stop = watchDesktopWindowClose(() => true);
    stop();
    await flush();
    expect(state.unlistened).toBe(1);
  });

  it("tells the caller when the close guard could not be set up", async () => {
    (globalThis as { isTauri?: boolean }).isTauri = true;
    state.fail = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const onFailed = vi.fn();
    watchDesktopWindowClose(() => true, onFailed);
    await flush();
    expect(onFailed).toHaveBeenCalledTimes(1);
  });

  it("does not report a failure after it was stopped", async () => {
    (globalThis as { isTauri?: boolean }).isTauri = true;
    state.fail = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const onFailed = vi.fn();
    const stop = watchDesktopWindowClose(() => true, onFailed);
    stop();
    await flush();
    expect(onFailed).not.toHaveBeenCalled();
  });
});
