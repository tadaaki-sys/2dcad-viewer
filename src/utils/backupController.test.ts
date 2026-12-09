// 自動バックアップの進め方(Phase 21)。保存先(IndexedDB)とワーカーを差し替えて、呼んだ順・残す・消すを確かめる
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BackupEntry, BackupSession } from "../app/document/backupPolicy";
import type { ProjectContent } from "../core/project/projectFormat";
import { richContent } from "../core/project/projectTestData";
import type { BackupSnapshot } from "./backupController";

type Call = { name: string; args: unknown[] };
const fake = vi.hoisted(() => ({
  calls: [] as Call[],
  built: [] as ProjectContent[],
  /** 作る処理を止めておく(前のバックアップの途中に、別の操作をするため) */
  gate: null as Promise<void> | null,
}));

vi.mock("./backupStorage", () => {
  const record =
    (name: string) =>
    async (...args: unknown[]) => {
      fake.calls.push({ name, args });
    };
  const store = {
    putSession: record("putSession"),
    updateSession: record("updateSession"),
    listSessions: async () => [] as BackupSession[],
    listBackups: async () => [] as BackupEntry[],
    ensureSource: record("ensureSource"),
    addBackup: record("addBackup"),
    readBackup: async () => null,
    removeSessionBackups: record("removeSessionBackups"),
  };
  return { openBackupStore: async () => store };
});

vi.mock("./projectBuilder", () => ({
  buildProjectInWorker: async (content: ProjectContent) => {
    if (fake.gate !== null) await fake.gate;
    fake.built.push(content);
    return { bytes: new Uint8Array([1, 2, 3]), entityCount: content.document.entities.length, elapsedMs: 0 };
  },
}));

const { BackupController } = await import("./backupController");

/** 画面の側の図面の状態(テストから書き換える) */
function makeScreen() {
  const screen = { content: { ...richContent(), source: null } as ProjectContent, token: 0, dirty: true, messages: [] as string[] };
  const snapshot = (): BackupSnapshot => ({ content: screen.content, sourceBytes: null, stateToken: `${screen.token}:0`, isDirty: screen.dirty });
  return { screen, snapshot };
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};
const named = (name: string) => fake.calls.filter((call) => call.name === name);
const sessionOf = (call: Call) => (call.args[0] as BackupEntry).sessionId;

beforeEach(() => {
  fake.calls = [];
  fake.built = [];
  fake.gate = null;
});

describe("what is backed up is decided when asked (not when the turn comes)", () => {
  it("a backup before a big operation keeps the drawing as it was, even while an earlier backup is still running", async () => {
    const controller = new BackupController();
    const { screen, snapshot } = makeScreen();
    controller.connect(snapshot, (message) => screen.messages.push(message));
    controller.start("a.cadproj");
    let release = () => undefined as void;
    fake.gate = new Promise<void>((resolve) => (release = resolve));
    void controller.backup("interval");
    const before = screen.content;
    void controller.backup("blockEdit");
    // 直後に、操作で図面が変わる
    screen.content = { ...screen.content, document: { ...screen.content.document, entities: screen.content.document.entities.slice(1) } };
    screen.token = 1;
    release();
    fake.gate = null;
    await flush();
    expect(fake.built).toHaveLength(2);
    expect(fake.built[1]).toBe(before);
    expect(screen.messages).toEqual([]);
  });

  it("opening another drawing while the backup before it waits: the backup stays with the first drawing, and its work is kept (unsaved changes)", async () => {
    const controller = new BackupController();
    const { screen, snapshot } = makeScreen();
    controller.connect(snapshot, () => undefined);
    controller.start("a.cadproj");
    controller.noteDirty(true);
    const first = controller.sessionId!;
    let release = () => undefined as void;
    fake.gate = new Promise<void>((resolve) => (release = resolve));
    const firstContent = screen.content;
    void controller.backup("beforeOpen");
    // 別の図面が開いた
    screen.content = { ...screen.content, document: { ...screen.content.document, entities: [] } };
    controller.start("b.dxf");
    const second = controller.sessionId!;
    release();
    fake.gate = null;
    await flush();
    expect(second).not.toBe(first);
    expect(fake.built[0]).toBe(firstContent);
    expect(named("addBackup").map(sessionOf)).toEqual([first]);
    // 最初の作業は、消さずに「閉じた」にする(RECOVER で選べる)
    expect(named("removeSessionBackups")).toEqual([]);
    expect(named("updateSession").some((call) => call.args[0] === first && (call.args[1] as Partial<BackupSession>).closed === true)).toBe(true);
  });

  it("a drawing without unsaved changes: opening another one removes its work (keeping a migrated original)", async () => {
    const controller = new BackupController();
    const { snapshot } = makeScreen();
    controller.connect(snapshot, () => undefined);
    controller.start("a.cadproj");
    const first = controller.sessionId!;
    controller.start("b.cadproj");
    await flush();
    expect(named("removeSessionBackups").map((call) => call.args)).toEqual([[first, { withSession: true, keepMigration: true }]]);
  });
});

describe("after a save", () => {
  it("removes the backups and the unsaved mark when nothing changed during the save", async () => {
    const controller = new BackupController();
    const { snapshot } = makeScreen();
    controller.connect(snapshot, () => undefined);
    controller.start("a.cadproj");
    const id = controller.sessionId!;
    controller.saved({ stillDirty: false, keepBackups: false });
    await flush();
    expect(named("removeSessionBackups").map((call) => call.args)).toEqual([[id, { withSession: false, keepMigration: true }]]);
    expect(named("updateSession").some((call) => call.args[0] === id && (call.args[1] as Partial<BackupSession>).dirty === false)).toBe(true);
  });

  it("keeps the backups and the unsaved mark when the drawing changed during the save", async () => {
    const controller = new BackupController();
    const { snapshot } = makeScreen();
    controller.connect(snapshot, () => undefined);
    controller.start("a.cadproj");
    controller.saved({ stillDirty: true, keepBackups: false });
    await flush();
    expect(named("removeSessionBackups")).toEqual([]);
    expect(named("updateSession").some((call) => (call.args[1] as Partial<BackupSession>).dirty === false)).toBe(false);
  });

  it("a download (cannot tell if it was saved): backs up what was saved, without the restore prompt mark, and keeps it after closing", async () => {
    const controller = new BackupController();
    const { screen, snapshot } = makeScreen();
    screen.dirty = false;
    controller.connect(snapshot, () => undefined);
    controller.start("新規図面");
    const id = controller.sessionId!;
    controller.saved({ stillDirty: false, keepBackups: true });
    await flush();
    expect(named("addBackup").map((call) => (call.args[0] as BackupEntry).reason)).toEqual(["download"]);
    expect(named("removeSessionBackups")).toEqual([]);
    expect(named("updateSession").some((call) => (call.args[1] as Partial<BackupSession>).dirty === true)).toBe(false);
    controller.end(false);
    await flush();
    expect(named("removeSessionBackups")).toEqual([]);
    expect(named("updateSession").some((call) => call.args[0] === id && (call.args[1] as Partial<BackupSession>).closed === true)).toBe(true);
  });
});

describe("the queue of backups", () => {
  it("is empty again after the backups finish, and a failed backup does not stop the next one", async () => {
    const controller = new BackupController();
    const { screen, snapshot } = makeScreen();
    controller.connect(snapshot, (message) => screen.messages.push(message));
    controller.start("a.dxf");
    // 取り込んだ図面なのに、元の DXF が無い: 失敗として知らせる
    screen.content = { ...screen.content, source: { fileName: "a.dxf", byteLength: 4, fingerprint: "1:0", fromDwg: false } };
    await controller.backup("interval");
    expect(screen.messages[0]).toContain("元の DXF がありません");
    screen.content = { ...screen.content, source: null };
    await controller.backup("interval");
    await flush();
    expect(named("addBackup")).toHaveLength(1);
    expect((controller as unknown as { running: Promise<void> | null }).running).toBeNull();
  });
});
