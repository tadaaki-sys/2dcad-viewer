// プロジェクトファイルの版の確かめと移行(Phase 21。要件 #77・#78)
import { describe, expect, it } from "vitest";
import { JsonFormatError } from "../model/entityJson";
import { PROJECT_FORMAT, PROJECT_VERSION } from "./projectFormat";
import { migrateProject, PROJECT_MIGRATIONS, readProjectVersion } from "./projectMigration";
import type { ProjectMigration } from "./projectMigration";

const file = (version: number, extra: Record<string, unknown> = {}) => ({ format: PROJECT_FORMAT, projectVersion: version, ...extra });

describe("version", () => {
  it("the current version needs no migration; the migrations are 1 → 2 (Phase 23), 2 → 3 (Phase 24), 3 → 4 (Phase 25) 4 → 5 (Phase 26), 5 → 6 (Phase 27), 6 → 7 (Phase 28), 7 → 8 (Phase 31), 8 → 9 (Phase 32), 9 → 10 (Phase 34), 10 → 11 (Phase 35) and 11 → 12 (Phase 36)", () => {
    const raw = file(PROJECT_VERSION);
    expect(migrateProject(raw)).toEqual({ raw, from: PROJECT_VERSION, migrated: false });
    expect(Object.keys(PROJECT_MIGRATIONS)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"]);
    // 版 6 → 7: 機械の表は、空(どの図も、ふつうの参照)
    expect(migrateProject({ ...file(6), model: { units: "mm" } })).toEqual({ from: 6, migrated: true, raw: { ...file(6), projectVersion: 12, model: { units: "mm" }, machines: [], equipmentList: { columns: [], grouped: false, includeWithoutAttributes: false, sort: null }, revisions: [], constraints: [] } });
    // 版 7 → 8: 設備一覧の設定は、既定(列は既定の並びと表示)。ほかは、そのまま
    expect(migrateProject({ ...file(7), machines: [{ junk: true }] })).toEqual({ from: 7, migrated: true, raw: { ...file(7), projectVersion: 12, machines: [{ junk: true }], equipmentList: { columns: [], grouped: false, includeWithoutAttributes: false, sort: null }, revisions: [], constraints: [] } });
  });

  it("version 8 → 9 (Phase 32): the revisions place (always empty before) becomes an empty list; nothing else changes", () => {
    expect(migrateProject({ ...file(8), revisions: [{ junk: true }], layouts: [] })).toEqual({ from: 8, migrated: true, raw: { ...file(8), projectVersion: 12, revisions: [], layouts: [], constraints: [] } });
  });

  it("version 10 → 11 (Phase 35): constraints are kept as they are (the new kinds and fields are additions)", () => {
    const constraints = [{ id: "K1", kind: "horizontal", entities: ["e0"] }];
    expect(migrateProject({ ...file(10), constraints })).toEqual({ from: 10, migrated: true, raw: { ...file(10), projectVersion: 12, constraints } });
  });

  it("version 11 → 12 (Phase 36): constraints are kept as they are (driving dimensions and the value are additions)", () => {
    const constraints = [{ id: "K1", kind: "tangent", entities: ["e0", "e1"], side: 1 }];
    expect(migrateProject({ ...file(11), constraints })).toEqual({ from: 11, migrated: true, raw: { ...file(11), projectVersion: 12, constraints } });
  });

  it("version 9 → 10 (Phase 34): an empty constraints table is added; nothing else changes", () => {
    expect(migrateProject({ ...file(9), revisions: [] })).toEqual({ from: 9, migrated: true, raw: { ...file(9), projectVersion: 12, revisions: [], constraints: [] } });
  });

  it("version 1 → … → 12: the references and layouts places (always empty before) become empty lists, printStyles is added; nothing else changes", () => {
    const raw = { ...file(1), model: { units: "mm" }, references: [{ junk: true }], layouts: [{ junk: true }] };
    const migrated = migrateProject(raw);
    expect(migrated.from).toBe(1);
    expect(migrated.migrated).toBe(true);
    expect(migrated.raw).toEqual({ ...raw, projectVersion: 12, references: [], layouts: [], printStyles: [], machines: [], equipmentList: { columns: [], grouped: false, includeWithoutAttributes: false, sort: null }, revisions: [], constraints: [] });
    // 入力は変えない
    expect(raw.projectVersion).toBe(1);
    const fromTwo = migrateProject({ ...file(2), references: [], layouts: [{ junk: true }] });
    expect(fromTwo).toMatchObject({ from: 2, migrated: true, raw: { projectVersion: 12, layouts: [] } });
    // 版 3 → 4: レイアウトは、そのまま(印刷スタイルの名前を持たない = 既定のスタイル)
    const layout = { name: "L", paper: "A4", orientation: "landscape", viewports: [] };
    expect(migrateProject({ ...file(3), layouts: [layout] })).toEqual({ from: 3, migrated: true, raw: { ...file(3), projectVersion: 12, layouts: [layout], printStyles: [], machines: [], equipmentList: { columns: [], grouped: false, includeWithoutAttributes: false, sort: null }, revisions: [], constraints: [] } });
    // 版 4 → 5: 案件情報の欄(いつも空)は、そのまま(どの項目も空として読む)
    expect(migrateProject({ ...file(4), projectInformation: {} })).toEqual({ from: 4, migrated: true, raw: { ...file(4), projectVersion: 12, projectInformation: {}, machines: [], equipmentList: { columns: [], grouped: false, includeWithoutAttributes: false, sort: null }, revisions: [], constraints: [] } });
    // 版 5 → 6: ブロックは、そのまま(パラメトリックの設定を持たない = ふつうのブロック)
    const blocks = [{ name: "B", basePoint: { x: 0, y: 0 }, entities: [] }];
    expect(migrateProject({ ...file(5), model: { units: "mm", blocks } })).toEqual({ from: 5, migrated: true, raw: { ...file(5), projectVersion: 12, model: { units: "mm", blocks }, machines: [], equipmentList: { columns: [], grouped: false, includeWithoutAttributes: false, sort: null }, revisions: [], constraints: [] } });
  });

  it("refuses a file without the mark, and a broken version", () => {
    expect(() => readProjectVersion({ projectVersion: 1 })).toThrow("プロジェクトファイルではありません");
    expect(() => readProjectVersion(file(1.5))).toThrow("版が正しくありません");
    expect(() => readProjectVersion(file(-1))).toThrow(JsonFormatError);
    expect(() => readProjectVersion([])).toThrow(JsonFormatError);
  });

  it("refuses a file newer than this application (it could not be read correctly)", () => {
    expect(() => migrateProject(file(PROJECT_VERSION + 1))).toThrow(`版 ${PROJECT_VERSION + 1}`);
    expect(() => migrateProject(file(PROJECT_VERSION + 1))).toThrow("アプリを新しくしてから");
  });
});

describe("migration (with made-up older versions)", () => {
  // 版 0 は model を drawing と呼んでいた、版 1 は単位を持たなかった、という架空の歴史
  const migrations: Record<number, ProjectMigration> = {
    0: (raw) => {
      const { drawing, ...rest } = raw as Record<string, unknown>;
      return { ...rest, projectVersion: 1, model: drawing };
    },
    1: (raw) => ({ ...raw, projectVersion: 2, model: { ...(raw.model as object), units: "mm" } }),
  };

  it("applies one step at a time up to the current version, without changing the input", () => {
    const old = file(0, { drawing: { layers: [] } });
    const result = migrateProject(old, migrations, 2);
    expect(result).toEqual({ raw: { format: PROJECT_FORMAT, projectVersion: 2, model: { layers: [], units: "mm" } }, from: 0, migrated: true });
    expect(old).toEqual(file(0, { drawing: { layers: [] } }));
  });

  it("refuses when a step is missing, fails, or gives a wrong version", () => {
    expect(() => migrateProject(file(0), { 1: migrations[1] }, 2)).toThrow("版 0 のプロジェクトを、新しい形式に直す方法がありません");
    expect(() =>
      migrateProject(file(0), {
        0: () => {
          throw new Error("壊れた");
        },
      }, 1),
    ).toThrow("版 0 から 1 への移行に失敗しました: 壊れた");
    expect(() => migrateProject(file(0), { 0: (raw) => ({ ...raw, projectVersion: 6 }) }, 1)).toThrow("結果の版");
  });
});
