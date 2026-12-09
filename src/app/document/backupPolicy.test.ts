// 自動バックアップの決まりごと(Phase 21)
import { describe, expect, it } from "vitest";
import {
  BACKUP_INTERVAL_MS,
  backupsToPrune,
  backupsToRemove,
  isKeptBackup,
  isLargeChange,
  LARGE_CHANGE_THRESHOLD,
  listedSessions,
  recoverableSessions,
  sessionsToPrune,
  shouldBackupOnInterval,
} from "./backupPolicy";
import type { BackupEntry, BackupSession } from "./backupPolicy";

const backup = (id: string, sessionId: string, createdAt: number): BackupEntry => ({ id, sessionId, createdAt, reason: "interval", entityCount: 1, byteLength: 10, externalSource: false });
const session = (sessionId: string, extra: Partial<BackupSession> = {}): BackupSession => ({ sessionId, title: sessionId, startedAt: 0, updatedAt: 0, closed: false, dirty: true, ...extra });

describe("keeping backups", () => {
  it("keeps the 3 newest backups of each work session", () => {
    const backups = [backup("a1", "A", 1), backup("a2", "A", 2), backup("a3", "A", 3), backup("a4", "A", 4), backup("b1", "B", 1), backup("a0", "A", 0)];
    expect(backupsToPrune(backups).sort()).toEqual(["a0", "a1"]);
    expect(backupsToPrune(backups.slice(0, 3))).toEqual([]);
  });

  it("the original of a migrated file is neither counted nor pruned; it goes only when the whole work is thrown away", () => {
    const migration: BackupEntry = { ...backup("m", "A", 0), reason: "migration" };
    expect(isKeptBackup(migration)).toBe(true);
    expect(isKeptBackup(backup("x", "A", 0))).toBe(false);
    const backups = [migration, backup("a1", "A", 1), backup("a2", "A", 2), backup("a3", "A", 3), backup("a4", "A", 4)];
    expect(backupsToPrune(backups)).toEqual(["a1"]);
    // 保存の成功・保存済みの図面を閉じる: 移行前のファイルは残す。破棄: すべて
    expect(backupsToRemove(backups, false)).toEqual(["a1", "a2", "a3", "a4"]);
    expect(backupsToRemove(backups, true)).toEqual(["m", "a1", "a2", "a3", "a4"]);
  });

  it("keeps 10 work sessions, removing the oldest first, but never the ones kept open", () => {
    const sessions = Array.from({ length: 12 }, (_, i) => session(`S${i}`, { updatedAt: i }));
    expect(sessionsToPrune(sessions, new Set())).toEqual(["S0", "S1"]);
    expect(sessionsToPrune(sessions, new Set(["S0"]))).toEqual(["S1", "S2"]);
    expect(sessionsToPrune(sessions.slice(0, 10), new Set())).toEqual([]);
  });
});

describe("asking to restore", () => {
  const backups = [backup("a1", "A", 5), backup("a2", "A", 9), backup("b1", "B", 7), backup("c1", "C", 8), backup("d1", "D", 6)];
  const sessions = [session("A"), session("B", { closed: true }), session("C", { dirty: false }), session("D"), session("E")];

  it("only work that ended without closing, with unsaved changes and a backup, not open in another tab; newest first", () => {
    const found = recoverableSessions(sessions, backups, new Set());
    expect(found.map((entry) => entry.session.sessionId)).toEqual(["A", "D"]);
    expect(found[0].latest.id).toBe("a2");
    expect(found[0].backups.map((entry) => entry.id)).toEqual(["a2", "a1"]);
    expect(recoverableSessions(sessions, backups, new Set(["A"])).map((entry) => entry.session.sessionId)).toEqual(["D"]);
  });

  it("the list (RECOVER) has every work session with backups, except the ones open in another tab", () => {
    expect(listedSessions(sessions, backups, new Set(["D"])).map((entry) => entry.session.sessionId)).toEqual(["A", "C", "B"]);
  });
});

describe("when to back up", () => {
  it("before a change of 1000 figures or more", () => {
    expect(LARGE_CHANGE_THRESHOLD).toBe(1000);
    expect(isLargeChange(999)).toBe(false);
    expect(isLargeChange(1000)).toBe(true);
  });

  it("every 5 minutes while there are unsaved changes that are not backed up yet", () => {
    const base = { isDirty: true, stateToken: 3, lastBackupToken: null, lastBackupAt: 0, now: BACKUP_INTERVAL_MS };
    expect(BACKUP_INTERVAL_MS).toBe(300_000);
    expect(shouldBackupOnInterval(base)).toBe(true);
    expect(shouldBackupOnInterval({ ...base, now: BACKUP_INTERVAL_MS - 1 })).toBe(false);
    expect(shouldBackupOnInterval({ ...base, isDirty: false })).toBe(false);
    expect(shouldBackupOnInterval({ ...base, lastBackupToken: 3 })).toBe(false);
    expect(shouldBackupOnInterval({ ...base, lastBackupToken: 2 })).toBe(true);
  });
});
