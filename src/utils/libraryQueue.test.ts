// ブロックライブラリの変更の順番待ち(Codex レビューの指摘への対応): 読み込み中は断る・1つずつ順に・失敗しても次へ進む
import { describe, expect, it } from "vitest";
import { createLibraryQueue, LIBRARY_LOADING_MESSAGE } from "./libraryQueue";
import type { QueueOutcome } from "./libraryQueue";

const ok = (message: string): QueueOutcome => ({ ok: true, message });

describe("createLibraryQueue", () => {
  it("refuses changes until loading has finished (the change is not run at all)", async () => {
    const queue = createLibraryQueue();
    let ran = false;
    const outcome = await queue.run(async () => {
      ran = true;
      return ok("x");
    });
    expect(outcome).toEqual({ ok: false, message: LIBRARY_LOADING_MESSAGE });
    expect(ran).toBe(false);
    queue.markReady();
    expect(await queue.run(async () => ok("y"))).toEqual(ok("y"));
  });

  it("runs changes one at a time, in order: a later change starts only after the earlier one's write has finished", async () => {
    const queue = createLibraryQueue();
    queue.markReady();
    const events: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const first = queue.run(async () => {
      events.push("first:start");
      await gate;
      events.push("first:end");
      return ok("first");
    });
    const second = queue.run(async () => {
      events.push("second:start");
      return ok("second");
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(["first:start"]);
    release();
    expect(await first).toEqual(ok("first"));
    expect(await second).toEqual(ok("second"));
    expect(events).toEqual(["first:start", "first:end", "second:start"]);
  });

  it("a change that throws does not stop the following ones", async () => {
    const queue = createLibraryQueue();
    queue.markReady();
    const failed = queue.run(async () => {
      throw new Error("boom");
    });
    const next = queue.run(async () => ok("after"));
    await expect(failed).rejects.toThrow("boom");
    expect(await next).toEqual(ok("after"));
  });
});
