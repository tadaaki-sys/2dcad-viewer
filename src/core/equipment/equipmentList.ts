// 設備一覧の設定(Phase 31。要件 47・86)。図面(プロジェクトファイル)に保存し、変更は Undo できる。
// 一覧そのもの(表)は保存しない。図面の参照の属性・パラメータから、そのたびに作る(app/document/attributeExport.ts)。
//
// 列は、識別子(key)で指す: 固定の列(no・block・layer・x・y・rotation・scale・machine)と、`attribute:<タグ>`・`parameter:<名前>`。
// columns の並びが、画面と書き出しの列の順。columns に無い列(図面に後から増えた属性など)は、末尾に既定の表示で足す。
import type { EquipmentColumnSetting, EquipmentListSettings } from "../../types/cad";

export type { EquipmentColumnSetting, EquipmentListSettings };

/** 設定が無い図面の一覧(列は既定の並びと表示、まとめない、属性のあるブロックだけ、並べ替えなし) */
export const EMPTY_EQUIPMENT_LIST: EquipmentListSettings = { columns: [], grouped: false, includeWithoutAttributes: false, sort: null };

/** 固定の列の識別子 */
export const FIXED_COLUMN_KEYS = ["no", "block", "layer", "x", "y", "rotation", "scale", "machine"] as const;
export type FixedColumnKey = (typeof FIXED_COLUMN_KEYS)[number];

/** 「数量」の列(まとめたときに足す列)の識別子。並べ替えの列にだけ使える */
export const QUANTITY_COLUMN_KEY = "quantity";

/** 列の設定の数の上限(図面の属性のタグ・パラメータの種類の、現実的な数より十分に大きく。ファイルを読むときの上限 10,000 より小さく) */
export const MAX_EQUIPMENT_COLUMNS = 5_000;
/** 列の見出しの文字数の上限 */
export const MAX_COLUMN_LABEL_LENGTH = 100;
/** 列の識別子の文字数の上限(タグ・パラメータの名前の上限より大きく) */
const MAX_COLUMN_KEY_LENGTH = 300;

/** 制御文字・行の区切り(見出しは 1 行) */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/;

/** 列の識別子として正しいか(固定の列、または attribute:・parameter: のあとに、制御文字の無い 1 文字以上) */
export function isValidColumnKey(key: unknown): key is string {
  if (typeof key !== "string" || key.length === 0 || key.length > MAX_COLUMN_KEY_LENGTH || CONTROL.test(key)) return false;
  if ((FIXED_COLUMN_KEYS as readonly string[]).includes(key)) return true;
  const match = /^(attribute|parameter):(.+)$/.exec(key);
  return match !== null && match[2].trim() === match[2];
}

/** 列の見出しの確かめ。前後の空白は除く。空なら undefined(既定の見出しを使う) */
export function validateColumnLabel(text: string): { ok: true; value: string | undefined } | { ok: false; message: string } {
  const value = text.trim();
  if (value === "") return { ok: true, value: undefined };
  if (CONTROL.test(value)) return { ok: false, message: "見出しに、改行や制御文字は使えません" };
  if (value.length > MAX_COLUMN_LABEL_LENGTH) return { ok: false, message: `見出しは ${MAX_COLUMN_LABEL_LENGTH} 文字までです` };
  return { ok: true, value };
}

/** 設定の確かめ(図面に適用するとき・プロジェクトファイルを読むときに同じ決まりを使う)。問題が無ければ null */
export function equipmentListProblem(settings: EquipmentListSettings): string | null {
  if (typeof settings !== "object" || settings === null) return "設備一覧の設定が正しくありません";
  if (!Array.isArray(settings.columns)) return "設備一覧の列が正しくありません";
  if (settings.columns.length > MAX_EQUIPMENT_COLUMNS) return `設備一覧の列は ${MAX_EQUIPMENT_COLUMNS} 個までです`;
  const keys = new Set<string>();
  for (const column of settings.columns) {
    if (typeof column !== "object" || column === null || !isValidColumnKey(column.key)) return "設備一覧の列の識別子が正しくありません";
    if (keys.has(column.key)) return `設備一覧の列が重なっています: ${column.key}`;
    keys.add(column.key);
    if (typeof column.visible !== "boolean") return `設備一覧の列の表示が正しくありません: ${column.key}`;
    if (column.label !== undefined) {
      if (typeof column.label !== "string") return `設備一覧の列の見出しが正しくありません: ${column.key}`;
      const checked = validateColumnLabel(column.label);
      if (!checked.ok || checked.value !== column.label) return `設備一覧の列の見出しが正しくありません: ${column.key}`;
    }
  }
  if (typeof settings.grouped !== "boolean") return "設備一覧の「まとめる」が正しくありません";
  if (typeof settings.includeWithoutAttributes !== "boolean") return "設備一覧の「属性の無いブロックも含める」が正しくありません";
  if (settings.sort !== null) {
    if (typeof settings.sort !== "object" || !(isValidColumnKey(settings.sort.key) || settings.sort.key === QUANTITY_COLUMN_KEY) || typeof settings.sort.descending !== "boolean") return "設備一覧の並べ替えが正しくありません";
  }
  return null;
}

/** 列の設定を、key で探す */
export function columnSettingOf(settings: EquipmentListSettings, key: string): EquipmentColumnSetting | undefined {
  return settings.columns.find((column) => column.key === key);
}
