// 案件情報(Phase 26。要件 58): 顧客・案件名・図面名・図番・設計者・日付・改訂・備考。
// 図面に 1 組持ち、図面名・図番・日付・改訂・備考は、レイアウト(図面 1 枚)ごとに上書きできる。
// 表題欄の属性(タグが項目と同じもの)と、PDF のファイル名に使う。画面にも保存にも依存しない。
import type { CadLayout, ProjectInfo, ProjectInfoField, SheetInfoField } from "../../types/cad";

type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

/** 項目の並び(画面の順)。tags = この項目の値が入る、表題欄の属性のタグ(大文字。日本語のタグも使える) */
export const PROJECT_INFO_FIELDS: readonly { key: ProjectInfoField; label: string; tags: readonly string[]; perSheet: boolean }[] = [
  { key: "customer", label: "顧客", tags: ["CUSTOMER", "顧客"], perSheet: false },
  { key: "projectName", label: "案件名", tags: ["PROJECT", "PROJECTNAME", "案件名"], perSheet: false },
  { key: "drawingName", label: "図面名", tags: ["DWGNAME", "DRAWINGNAME", "TITLE", "図面名"], perSheet: true },
  { key: "drawingNumber", label: "図番", tags: ["DWGNO", "DRAWINGNO", "DRAWINGNUMBER", "図番"], perSheet: true },
  { key: "designer", label: "設計者", tags: ["DESIGNER", "DRAWN", "設計者"], perSheet: false },
  { key: "date", label: "日付", tags: ["DATE", "日付"], perSheet: true },
  { key: "revision", label: "改訂", tags: ["REV", "REVISION", "改訂"], perSheet: true },
  { key: "note", label: "備考", tags: ["NOTE", "備考"], perSheet: true },
];

/** レイアウトごとに上書きできる項目 */
export const SHEET_INFO_FIELDS: readonly SheetInfoField[] = ["drawingName", "drawingNumber", "date", "revision", "note"];

/** 案件情報のほかに、自動で入るタグ: 尺度(ビューポートの尺度)・レイアウトの名前・用紙 */
export const AUTO_TAGS: Readonly<Record<"scale" | "sheet" | "paper", readonly string[]>> = {
  scale: ["SCALE", "尺度"],
  sheet: ["SHEET", "LAYOUT", "レイアウト名"],
  paper: ["PAPER", "用紙"],
};

/** 1 つの項目の長さの上限 */
export const MAX_PROJECT_INFO_LENGTH = 200;
/** PDF のファイル名の形の既定 */
export const DEFAULT_PDF_NAME_PATTERN = "{図番}_{図面名}";

export const EMPTY_PROJECT_INFO: ProjectInfo = Object.freeze({
  customer: "",
  projectName: "",
  drawingName: "",
  drawingNumber: "",
  designer: "",
  date: "",
  revision: "",
  note: "",
  pdfNamePattern: DEFAULT_PDF_NAME_PATTERN,
});

// 制御文字・行区切り(値は 1 行)
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

export function fieldLabel(key: ProjectInfoField): string {
  return PROJECT_INFO_FIELDS.find((field) => field.key === key)?.label ?? key;
}

export function isSheetInfoField(key: string): key is SheetInfoField {
  return (SHEET_INFO_FIELDS as readonly string[]).includes(key);
}

/** 項目の値を確かめる(前後の空白を除く。空でもよい)。改行・制御文字・長すぎるものは断る */
export function validateInfoValue(raw: string, label: string): Checked<string> {
  const value = raw.trim();
  if (value.length > MAX_PROJECT_INFO_LENGTH) return { ok: false, error: `${label}は ${MAX_PROJECT_INFO_LENGTH} 文字以内にしてください` };
  if (CONTROL.test(value)) return { ok: false, error: `${label}に、改行・制御文字は使えません` };
  return { ok: true, value };
}

/** PDF のファイル名の形に使える項目({図番} など)。{レイアウト名} も使える */
export const PDF_NAME_TOKENS: ReadonlyMap<string, ProjectInfoField | "sheet"> = new Map<string, ProjectInfoField | "sheet">([
  ...PROJECT_INFO_FIELDS.map((field): [string, ProjectInfoField] => [field.label, field.key]),
  ["レイアウト名", "sheet"],
]);

/** PDF のファイル名の形を確かめる(空なら、既定の形)。知らない {…} は断る */
export function validatePdfNamePattern(raw: string): Checked<string> {
  const pattern = raw.trim();
  if (pattern === "") return { ok: true, value: DEFAULT_PDF_NAME_PATTERN };
  if (pattern.length > MAX_PROJECT_INFO_LENGTH) return { ok: false, error: `ファイル名の形は ${MAX_PROJECT_INFO_LENGTH} 文字以内にしてください` };
  if (CONTROL.test(pattern)) return { ok: false, error: "ファイル名の形に、改行・制御文字は使えません" };
  for (const match of pattern.matchAll(/\{([^{}]*)\}/g)) {
    if (!PDF_NAME_TOKENS.has(match[1])) return { ok: false, error: `ファイル名の形の {${match[1]}} は使えません(使えるもの: ${[...PDF_NAME_TOKENS.keys()].map((token) => `{${token}}`).join("")})` };
  }
  // 閉じていない・余分な・入れ子の波括弧は断る(項目を書き損じたまま、黙って使われないように)
  if (/[{}]/.test(pattern.replace(/\{[^{}]*\}/g, ""))) return { ok: false, error: "ファイル名の形の { } が対になっていません(項目は {図番} のように書いてください)" };
  return { ok: true, value: pattern };
}

/** 案件情報の中身の確かめ(どの項目も 1 行の文字で、長さの上限まで。ファイル名の形が正しい)。問題が無ければ null */
export function projectInfoProblem(info: ProjectInfo): string | null {
  for (const field of PROJECT_INFO_FIELDS) {
    const value: unknown = info[field.key];
    if (typeof value !== "string") return `案件情報の${field.label}が文字ではありません`;
    const checked = validateInfoValue(value, field.label);
    if (!checked.ok) return checked.error;
    if (checked.value !== value) return `案件情報の${field.label}の前後に空白があります`;
  }
  if (typeof info.pdfNamePattern !== "string") return "PDF のファイル名の形が文字ではありません";
  const pattern = validatePdfNamePattern(info.pdfNamePattern);
  if (!pattern.ok) return pattern.error;
  if (pattern.value !== info.pdfNamePattern) return "PDF のファイル名の形が正しくありません";
  return null;
}

/** レイアウトごとの上書きの確かめ。問題が無ければ null */
export function sheetInfoProblem(sheet: Readonly<Partial<Record<string, string>>>): string | null {
  for (const key of Object.keys(sheet)) {
    if (!isSheetInfoField(key)) return `レイアウトごとには上書きできない項目です: ${key}`;
    const value: unknown = sheet[key];
    if (typeof value !== "string") return `${fieldLabel(key)}が文字ではありません`;
    const checked = validateInfoValue(value, fieldLabel(key));
    if (!checked.ok) return checked.error;
    if (checked.value !== value || value === "") return `${fieldLabel(key)}の上書きが正しくありません(空の上書きは持たない)`;
  }
  return null;
}

/** 図面 1 枚の案件情報(レイアウトの上書き → 図面の案件情報) */
export function sheetValues(info: ProjectInfo, layout: Pick<CadLayout, "sheetInfo"> | null): Record<ProjectInfoField, string> {
  const values = {} as Record<ProjectInfoField, string>;
  for (const field of PROJECT_INFO_FIELDS) {
    const own = field.perSheet && layout?.sheetInfo !== undefined ? layout.sheetInfo[field.key as SheetInfoField] : undefined;
    values[field.key] = own ?? info[field.key];
  }
  return values;
}

/** 表題欄の属性のタグ(大文字)に入る値。案件情報・自動のタグでなければ undefined */
export function infoValueForTag(tag: string, values: Readonly<Record<ProjectInfoField, string>>, auto: { scale: string; sheet: string; paper: string }): string | undefined {
  const key = tag.toUpperCase();
  for (const field of PROJECT_INFO_FIELDS) if (field.tags.includes(key)) return values[field.key];
  if (AUTO_TAGS.scale.includes(key)) return auto.scale;
  if (AUTO_TAGS.sheet.includes(key)) return auto.sheet;
  if (AUTO_TAGS.paper.includes(key)) return auto.paper;
  return undefined;
}

/** 案件情報から自動で入るタグか */
export function isLinkedTag(tag: string): boolean {
  const key = tag.toUpperCase();
  return PROJECT_INFO_FIELDS.some((field) => field.tags.includes(key)) || Object.values(AUTO_TAGS).some((tags) => tags.includes(key));
}

// ファイル名の、項目のあいだの区切り(空の項目は、隣の区切りごと消す)
const LEADING_SEPARATORS = /^[_\-\s・]+/;
const TRAILING_SEPARATORS = /[_\-\s・]+$/;

/**
 * PDF のファイル名(拡張子なし)を、形から作る。空の項目は飛ばし、続いた区切り・両端の区切りを除く。
 * sheetName が null(複数のページ)なら、{レイアウト名} は空。どの項目も空なら ""(呼ぶ側が、今までの名前にする)
 */
export function pdfNameFromPattern(pattern: string, values: Readonly<Record<ProjectInfoField, string>>, sheetName: string | null): string {
  // 形を、文字と項目に分けて組み立てる。空の項目は、その前の区切り(無ければ後ろの区切り)ごと消す。項目の値の中の文字は変えない
  let used = false;
  let out = "";
  /** out のうち、値・残す文字として確定した長さ(区切りを消すのは、これより後ろだけ) */
  let kept = 0;
  let dropLeading = true;
  let last = 0;
  const appendLiteral = (text: string) => {
    const literal = dropLeading ? text.replace(LEADING_SEPARATORS, "") : text;
    if (literal === "") return;
    out += literal;
    dropLeading = false;
  };
  for (const match of pattern.matchAll(/\{([^{}]*)\}/g)) {
    appendLiteral(pattern.slice(last, match.index));
    last = match.index + match[0].length;
    const key = PDF_NAME_TOKENS.get(match[1]);
    const value = key === undefined ? "" : key === "sheet" ? (sheetName ?? "") : values[key];
    if (value === "") {
      // 空の項目: 直前の区切りを消す(値は消さない)。先頭なら、後ろの区切りを消す
      const tail = out.slice(kept).replace(TRAILING_SEPARATORS, "");
      out = out.slice(0, kept) + tail;
      if (out === "") dropLeading = true;
      continue;
    }
    used = true;
    out += value;
    kept = out.length;
    dropLeading = false;
  }
  appendLiteral(pattern.slice(last));
  return used ? out : "";
}

/** 今日の日付の文字(2026/12/14) */
export function todayText(date: Date = new Date()): string {
  return `${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getDate()).padStart(2, "0")}`;
}
