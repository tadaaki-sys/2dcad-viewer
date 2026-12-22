// 改訂(Phase 32。要件 83): 改訂の表の決まり・次の記号・確かめ。画面にも保存先にも依存しない。
// 表は図面に 1 つ。並びは古い順(最後が最新)。記号は、大文字小文字を区別せずに重ならない。
import type { CadRevision } from "../../types/cad";

/** 改訂の数の上限 */
export const MAX_REVISIONS = 500;
/** 記号の長さの上限 */
export const MAX_REVISION_NUMBER_LENGTH = 20;
/** 日付・内容・設計者の長さの上限(案件情報の項目と同じ) */
export const MAX_REVISION_TEXT_LENGTH = 200;
/** 最初の改訂の記号 */
export const FIRST_REVISION_NUMBER = "A";

export const REVISION_FIELD_LABELS: Readonly<Record<keyof CadRevision, string>> = { number: "記号", date: "日付", description: "内容", designer: "設計者" };

// 制御文字・行区切り(値は 1 行)
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

/** 1 つの項目を確かめる(前後の空白を除く)。記号は空にできない */
export function validateRevisionField(field: keyof CadRevision, raw: string): Checked<string> {
  const label = REVISION_FIELD_LABELS[field];
  const value = raw.trim();
  const max = field === "number" ? MAX_REVISION_NUMBER_LENGTH : MAX_REVISION_TEXT_LENGTH;
  if (field === "number" && value === "") return { ok: false, error: "改訂の記号を入れてください" };
  if (value.length > max) return { ok: false, error: `改訂の${label}は ${max} 文字以内にしてください` };
  if (CONTROL.test(value)) return { ok: false, error: `改訂の${label}に、改行・制御文字は使えません` };
  return { ok: true, value };
}

/** 改訂の表を確かめる(図面に適用するとき・ファイルを読むとき)。問題が無ければ null */
export function revisionsProblem(revisions: readonly CadRevision[]): string | null {
  if (!Array.isArray(revisions)) return "改訂の表が正しくありません";
  if (revisions.length > MAX_REVISIONS) return `改訂が多すぎます(${MAX_REVISIONS} 個まで)`;
  const seen = new Set<string>();
  for (let i = 0; i < revisions.length; i++) {
    const revision = revisions[i];
    if (typeof revision !== "object" || revision === null) return `${i + 1} 番目の改訂が正しくありません`;
    for (const field of ["number", "date", "description", "designer"] as const) {
      if (typeof revision[field] !== "string") return `${i + 1} 番目の改訂の${REVISION_FIELD_LABELS[field]}が正しくありません`;
      const checked = validateRevisionField(field, revision[field]);
      if (!checked.ok) return `${i + 1} 番目: ${checked.error}`;
      if (checked.value !== revision[field]) return `${i + 1} 番目の改訂の${REVISION_FIELD_LABELS[field]}の前後に空白があります`;
    }
    const key = revision.number.toUpperCase();
    if (seen.has(key)) return `改訂の記号「${revision.number}」が重なります`;
    seen.add(key);
  }
  return null;
}

/** アルファベットの記号を 1 つ進める(A → B、Z → AA、AZ → BA)。大文字・小文字はそのまま */
function nextLetters(text: string): string {
  const upper = text === text.toUpperCase();
  const base = upper ? 65 : 97;
  const codes = [...text].map((ch) => ch.charCodeAt(0) - base);
  let i = codes.length - 1;
  while (i >= 0 && codes[i] === 25) {
    codes[i] = 0;
    i--;
  }
  if (i < 0) codes.unshift(0);
  else codes[i]++;
  return codes.map((code) => String.fromCharCode(base + code)).join("");
}

/**
 * 次の改訂の記号: 最新の記号を 1 つ進める。A → B、Z → AA、1 → 2、01 → 02、Rev1 → Rev2、△1 → △2。
 * 改訂が無ければ A。進め方が分からない記号(末尾が数でも英字でもない)なら、空(ユーザーが入れる)。
 * 進めた記号がすでにあれば、さらに進める
 */
export function nextRevisionNumber(revisions: readonly CadRevision[]): string {
  if (revisions.length === 0) return FIRST_REVISION_NUMBER;
  const used = new Set(revisions.map((revision) => revision.number.toUpperCase()));
  let current = revisions[revisions.length - 1].number;
  for (let guard = 0; guard < MAX_REVISIONS + 1; guard++) {
    const next = stepNumber(current);
    if (next === null || next.length > MAX_REVISION_NUMBER_LENGTH) return "";
    if (!used.has(next.toUpperCase())) return next;
    current = next;
  }
  return "";
}

/** 10 進の数字の列に 1 を足す(文字のまま。大きな数でも、桁を失わない。Codex の指摘)。09 → 10、99 → 100、007 → 008 */
function incrementDigits(digits: string): string {
  const chars = [...digits];
  let i = chars.length - 1;
  while (i >= 0 && chars[i] === "9") {
    chars[i] = "0";
    i--;
  }
  if (i < 0) chars.unshift("1");
  else chars[i] = String(Number(chars[i]) + 1);
  return chars.join("");
}

function stepNumber(current: string): string | null {
  const digits = /^(.*?)(\d+)$/.exec(current);
  if (digits !== null) {
    const [, prefix, number] = digits;
    return `${prefix}${incrementDigits(number)}`;
  }
  const letters = /^(.*?)([A-Z]+|[a-z]+)$/.exec(current);
  if (letters !== null) return `${letters[1]}${nextLetters(letters[2])}`;
  return null;
}

/** 最新の改訂の記号(無ければ空) */
export function latestRevisionNumber(revisions: readonly CadRevision[]): string {
  return revisions.length === 0 ? "" : revisions[revisions.length - 1].number;
}
