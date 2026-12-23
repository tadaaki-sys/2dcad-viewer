// プロジェクトファイルの版の確かめと、古い版からの移行(Phase 21。要件 #77・#78)。画面にも保存先にも依存しない。
//
// 移行は、読み込んだ project.json(オブジェクト)を、1版ずつ新しい版の形に直す関数の列。元のファイルは変えない
// (開く側が、移行の前にバックアップを取り、移行のあとに parseProject で確かめてから開く)。
// 版を上げるときに、MIGRATIONS に「古い版 → 1つ新しい版」の関数を足す。
// 版 1 → 2(Phase 23): 外部参照の欄(references)を、外部参照の情報の一覧にした(版 1 では、いつも空の欄)。
// 版 2 → 3(Phase 24): レイアウトの欄(layouts)を、レイアウトの一覧にした(版 2 までは、いつも空の欄)。
// 版 3 → 4(Phase 25): 印刷スタイルの欄(printStyles)を足した(版 3 までは無い)。レイアウトは、印刷スタイルの名前を持てる(無ければ既定)。
// 版 4 → 5(Phase 26): 案件情報・図枠・表題欄を足した(版 4 までは無い)。
// 版 5 → 6(Phase 27): ブロックが、パラメトリックの設定(parametric)を、参照が、その値(parameters)を持てる(版 5 までは無い)。
// 版 6 → 7(Phase 28): 機械の表(machines。平面・正面・側面の 3 つの図をまとめる)を足した(版 6 までは無い)。
// 版 7 → 8(Phase 31): 設備一覧の設定(equipmentList)を足した(版 7 までは無い)。
// 版 8 → 9(Phase 32): 改訂の欄(revisions)を、改訂の表にした(版 8 までは、いつも空の欄)。レイアウトは、改訂表を持てる。
// 版 9 → 10(Phase 34): 拘束の表(constraints)を足した(版 9 までは無い)。
// 版 10 → 11(Phase 35): 拘束の種類に同心・接線・一致を足し、一致の点(points)・接線の接し方(side)を足した。版 10 の拘束は、そのまま読める。
// 版 11 → 12(Phase 36): 拘束の種類に駆動寸法(dimension)を足し、値(value)を足した。版 11 の拘束は、そのまま読める。
import { asObject, JsonFormatError } from "../model/entityJson";
import { PROJECT_FORMAT, PROJECT_VERSION } from "./projectFormat";

/** 版 n の project.json を、版 n+1 の形に直す。入力は変えず、新しいオブジェクトを返す */
export type ProjectMigration = (raw: Readonly<Record<string, unknown>>) => Record<string, unknown>;

/** 古い版 → 1つ新しい版への移行(鍵は、古い版の番号) */
export const PROJECT_MIGRATIONS: Readonly<Record<number, ProjectMigration>> = {
  // 版 1 の references は、場所だけの空の欄だった(中身は読まない)
  1: (raw) => ({ ...raw, projectVersion: 2, references: [] }),
  // 版 2 の layouts は、場所だけの空の欄だった(中身は読まない)
  2: (raw) => ({ ...raw, projectVersion: 3, layouts: [] }),
  // 版 3 には、印刷スタイルが無い(レイアウトは、すべて既定のスタイル)
  3: (raw) => ({ ...raw, projectVersion: 4, printStyles: [] }),
  // 版 4 の案件情報の欄は、いつも空(どの項目も空として読む)。図枠・表題欄は無い
  4: (raw) => ({ ...raw, projectVersion: 5 }),
  // 版 5 には、パラメトリックなブロックが無い(どのブロックも、ふつうのブロック)
  5: (raw) => ({ ...raw, projectVersion: 6 }),
  // 版 6 には、機械が無い(どの図も、ふつうの参照)
  6: (raw) => ({ ...raw, projectVersion: 7, machines: [] }),
  // 版 7 には、設備一覧の設定が無い(既定の設定。列は既定の並びと表示)
  7: (raw) => ({ ...raw, projectVersion: 8, equipmentList: { columns: [], grouped: false, includeWithoutAttributes: false, sort: null } }),
  // 版 8 の revisions は、場所だけの空の欄だった(中身は読まない)。改訂表は無い
  8: (raw) => ({ ...raw, projectVersion: 9, revisions: [] }),
  // 版 9 には、拘束が無い
  9: (raw) => ({ ...raw, projectVersion: 10, constraints: [] }),
  10: (raw) => ({ ...raw, projectVersion: 11 }),
  11: (raw) => ({ ...raw, projectVersion: 12 }),
};

/** 移行の結果。from = ファイルの版(移行しなかったときは、いまの版) */
export type MigrationResult = { raw: Record<string, unknown>; from: number; migrated: boolean };

/** project.json の版を読む(印が違う・版が正しくなければ JsonFormatError) */
export function readProjectVersion(value: unknown): number {
  const raw = asObject(value, "project");
  if (raw.format !== PROJECT_FORMAT) throw new JsonFormatError("プロジェクトファイルではありません(印がありません)");
  const version = raw.projectVersion;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0) throw new JsonFormatError("プロジェクトファイルの版が正しくありません");
  return version;
}

/**
 * project.json を、いまの版の形にする。いまの版より新しいファイルは、断る(このアプリでは、正しく読めないため)。
 * 移行の関数が足りないとき・移行の途中で失敗したときも、断る(JsonFormatError)。
 */
export function migrateProject(value: unknown, migrations: Readonly<Record<number, ProjectMigration>> = PROJECT_MIGRATIONS, current: number = PROJECT_VERSION): MigrationResult {
  const from = readProjectVersion(value);
  if (from > current) throw new JsonFormatError(`このアプリより新しい形式(版 ${from})のプロジェクトです。アプリを新しくしてから開いてください(このアプリは版 ${current} まで)`);
  let raw = value as Record<string, unknown>;
  for (let version = from; version < current; version++) {
    const migrate = migrations[version];
    if (migrate === undefined) throw new JsonFormatError(`版 ${version} のプロジェクトを、新しい形式に直す方法がありません`);
    let next: Record<string, unknown>;
    try {
      next = migrate(raw);
    } catch (error) {
      throw new JsonFormatError(`版 ${version} から ${version + 1} への移行に失敗しました: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (readProjectVersion(next) !== version + 1) throw new JsonFormatError(`版 ${version} から ${version + 1} への移行の結果の版が、正しくありません`);
    raw = next;
  }
  return { raw, from, migrated: from !== current };
}
