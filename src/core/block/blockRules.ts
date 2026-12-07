// ブロックの名前・値の決まり(Phase 20)。画面にも図面データの保存にも依存しない純粋な処理。
import type { CadBlock, CadBlockPoint } from "../../types/cad";

/** ブロック名の長さの上限(DXF の名前の上限) */
export const MAX_BLOCK_NAME_LENGTH = 255;
/** 分類の名前の長さの上限 */
export const MAX_BLOCK_CATEGORY_LENGTH = 255;
/** 参照の倍率の範囲(極端な値で、形の計算が壊れないように) */
export const MIN_INSERT_SCALE = 1e-6;
export const MAX_INSERT_SCALE = 1e6;

/** DXF(AutoCAD)のブロック名に使えない文字 */
const FORBIDDEN = /[<>/\\":;?*|=`]/;
// 制御文字(U+0000〜U+001F・U+007F)
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * ブロック名を確かめる(前後の空白は除く)。空・長すぎる・使えない文字・"*" で始まる(名前なしのブロック用)・
 * ほかの定義と重なる(大文字小文字を区別しない。except の名前は除く)ものは断る。
 */
export function validateBlockName(raw: string, blocks: readonly Pick<CadBlock, "name">[], except?: string): Checked<string> {
  const name = raw.trim();
  if (name === "") return { ok: false, error: "ブロック名を入力してください" };
  if (name.length > MAX_BLOCK_NAME_LENGTH) return { ok: false, error: `ブロック名は ${MAX_BLOCK_NAME_LENGTH} 文字以内にしてください` };
  if (CONTROL.test(name)) return { ok: false, error: "ブロック名に、制御文字は使えません" };
  if (name.startsWith("*")) return { ok: false, error: "「*」で始まる名前は使えません" };
  if (FORBIDDEN.test(name)) return { ok: false, error: "ブロック名に < > / \\ \" : ; ? * | = ` は使えません" };
  const key = name.toUpperCase();
  const exceptKey = except?.toUpperCase();
  if (blocks.some((block) => block.name.toUpperCase() === key && block.name.toUpperCase() !== exceptKey)) {
    return { ok: false, error: `ブロック「${name}」は、すでにあります` };
  }
  return { ok: true, value: name };
}

/** 分類の名前を確かめる(前後の空白は除く)。空なら、分類なし(null) */
export function validateBlockCategory(raw: string): Checked<string | null> {
  const category = raw.trim();
  if (category === "") return { ok: true, value: null };
  if (category.length > MAX_BLOCK_CATEGORY_LENGTH) return { ok: false, error: `分類の名前は ${MAX_BLOCK_CATEGORY_LENGTH} 文字以内にしてください` };
  if (CONTROL.test(category)) return { ok: false, error: "分類の名前に、制御文字は使えません" };
  return { ok: true, value: category };
}

/** 参照の倍率を確かめる */
export function validateInsertScale(scale: number): Checked<number> {
  if (!Number.isFinite(scale) || scale < MIN_INSERT_SCALE || scale > MAX_INSERT_SCALE) {
    return { ok: false, error: `倍率は ${MIN_INSERT_SCALE} 以上 ${MAX_INSERT_SCALE} 以下の数で指定してください` };
  }
  return { ok: true, value: scale };
}

/** base の名前を元に、使われていない名前を作る(base_1・base_2 …)。taken は、使われている名前(大文字にしたもの) */
export function uniqueBlockName(base: string, taken: ReadonlySet<string>): string {
  for (let n = 1; ; n++) {
    const suffix = `_${n}`;
    const name = `${base.slice(0, MAX_BLOCK_NAME_LENGTH - suffix.length)}${suffix}`;
    if (!taken.has(name.toUpperCase())) return name;
  }
}

/** 名前付きの基準点の名前の長さの上限 */
export const MAX_BASE_POINT_NAME_LENGTH = 64;
/** 1つのブロックに持てる、名前付きの基準点の数の上限 */
export const MAX_BASE_POINTS = 64;

/**
 * 名前付きの基準点(Phase 20b)の名前を確かめる(前後の空白は除く)。空・長すぎる・制御文字・同じブロックのほかの点と重なる
 * (大文字小文字を区別しない。except の名前は除く)ものは断る。
 */
export function validateBasePointName(raw: string, points: readonly Pick<CadBlockPoint, "name">[], except?: string): Checked<string> {
  const name = raw.trim();
  if (name === "") return { ok: false, error: "基準点の名前を入力してください" };
  if (name.length > MAX_BASE_POINT_NAME_LENGTH) return { ok: false, error: `基準点の名前は ${MAX_BASE_POINT_NAME_LENGTH} 文字以内にしてください` };
  if (CONTROL.test(name)) return { ok: false, error: "基準点の名前に、制御文字は使えません" };
  const key = name.toUpperCase();
  const exceptKey = except?.toUpperCase();
  const clash = points.find((point) => point.name.toUpperCase() === key && point.name.toUpperCase() !== exceptKey);
  if (clash !== undefined) return { ok: false, error: `基準点「${clash.name}」は、すでにあります` };
  return { ok: true, value: name };
}

/** 名前付きの基準点を、名前で探す(大文字小文字を区別しない) */
export function findBasePoint(block: Pick<CadBlock, "basePoints">, name: string): CadBlockPoint | undefined {
  const key = name.trim().toUpperCase();
  return block.basePoints?.find((point) => point.name.toUpperCase() === key);
}
