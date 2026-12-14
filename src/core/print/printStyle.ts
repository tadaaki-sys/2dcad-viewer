// 印刷スタイル(Phase 25。要件 56): 画面の表示とは別の、PDF の色と線の太さ。
// 内蔵のスタイル(モノクロ標準・カラー)は図面に入れず、いつでも使える。図面のスタイルは、名前で区別する(大文字小文字を区別しない)。
// 線の太さ(1/100mm)は、(1) レイヤーの上書き → (2) 図形・レイヤーの太線の指定(useObjectLineWeight のとき)→ (3) 分類、の順に決める。
// 分類: 寸法・文字 = annotation、中心線(線種の名前が CENTER で始まる)= center、そのほか = outline。
import type { Checked } from "../block/blockRules";
import { STANDARD_LINE_WEIGHTS, THIN_LINE_WEIGHT_LIMIT } from "../style/lineWeight";
import type { CadEntity, PrintColorMode, PrintLayerRule, PrintStyle } from "../../types/cad";

export const DEFAULT_PRINT_STYLE_NAME = "モノクロ標準";

/** 内蔵のスタイル(名前の変更・削除・中身の変更はできない。複写して使う) */
export const BUILTIN_PRINT_STYLES: readonly PrintStyle[] = [
  { name: DEFAULT_PRINT_STYLE_NAME, colorMode: "monochrome", weights: { outline: 35, annotation: 18, center: 18 }, useObjectLineWeight: true, layers: [] },
  { name: "カラー", colorMode: "color", weights: { outline: 35, annotation: 18, center: 18 }, useObjectLineWeight: true, layers: [] },
];

/** 図面に持てるスタイルの数・名前の長さの上限 */
export const MAX_PRINT_STYLES = 100;
export const MAX_PRINT_STYLE_NAME_LENGTH = 64;

export const PRINT_COLOR_MODES: readonly PrintColorMode[] = ["color", "monochrome", "grayscale"];

export function printColorModeLabel(mode: PrintColorMode): string {
  return mode === "color" ? "カラー" : mode === "monochrome" ? "モノクロ" : "グレー";
}

export function isBuiltinPrintStyle(name: string): boolean {
  const key = name.toUpperCase();
  return BUILTIN_PRINT_STYLES.some((style) => style.name.toUpperCase() === key);
}

/** 使えるスタイルの一覧(内蔵 → 図面の順) */
export function allPrintStyles(styles: readonly PrintStyle[]): readonly PrintStyle[] {
  return [...BUILTIN_PRINT_STYLES, ...styles];
}

/** 名前(大文字小文字を区別しない)でスタイルを引く。無ければ undefined */
export function findPrintStyle(styles: readonly PrintStyle[], name: string): PrintStyle | undefined {
  const key = name.toUpperCase();
  return allPrintStyles(styles).find((style) => style.name.toUpperCase() === key);
}

/** レイアウトなどが指すスタイル。名前が無い・見つからないときは、既定の「モノクロ標準」 */
export function printStyleOrDefault(styles: readonly PrintStyle[], name: string | undefined): PrintStyle {
  return (name === undefined ? undefined : findPrintStyle(styles, name)) ?? BUILTIN_PRINT_STYLES[0];
}

// 制御文字(名前に使えない)
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** スタイルの名前の確かめ(空・長すぎる・制御文字・内蔵やほかのスタイルと重なる、を断る)。except は名前を変えるときの元の名前 */
export function validatePrintStyleName(raw: string, styles: readonly PrintStyle[], except?: string): Checked<string> {
  const name = raw.trim();
  if (name === "") return { ok: false, error: "印刷スタイルの名前を入力してください" };
  if (name.length > MAX_PRINT_STYLE_NAME_LENGTH) return { ok: false, error: `印刷スタイルの名前は ${MAX_PRINT_STYLE_NAME_LENGTH} 文字以内にしてください` };
  if (CONTROL.test(name)) return { ok: false, error: "印刷スタイルの名前に、制御文字は使えません" };
  const key = name.toUpperCase();
  if (isBuiltinPrintStyle(name)) return { ok: false, error: `「${name}」は、内蔵のスタイルの名前なので使えません` };
  const exceptKey = except?.toUpperCase();
  if (styles.some((style) => style.name.toUpperCase() === key && style.name.toUpperCase() !== exceptKey)) return { ok: false, error: `印刷スタイル「${name}」は、すでにあります` };
  return { ok: true, value: name };
}

/** 複写したスタイルの名前の候補(「元の名前 (2)」…。内蔵の名前とも重ならない) */
export function nextPrintStyleName(styles: readonly PrintStyle[], base: string): string {
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const candidate = `${base.slice(0, MAX_PRINT_STYLE_NAME_LENGTH - suffix.length).trimEnd()}${suffix}`;
    if (findPrintStyle(styles, candidate) === undefined) return candidate;
  }
}

const isWeight = (value: unknown): value is number => typeof value === "number" && STANDARD_LINE_WEIGHTS.includes(value);

/** スタイルの中身の確かめ(色の扱い・標準の線の太さ・レイヤーの重なり)。問題が無ければ null。レイヤーがあるかは見ない(呼ぶ側が見る) */
export function printStyleProblem(style: PrintStyle): string | null {
  if (!PRINT_COLOR_MODES.includes(style.colorMode)) return `印刷スタイル「${style.name}」の色の扱いが正しくありません`;
  const { outline, annotation, center } = style.weights;
  if (![outline, annotation, center].every(isWeight)) return `印刷スタイル「${style.name}」の線の太さは、標準の太さから選んでください`;
  if (typeof style.useObjectLineWeight !== "boolean") return `印刷スタイル「${style.name}」の設定が正しくありません`;
  const seen = new Set<string>();
  for (const rule of style.layers) {
    if (seen.has(rule.layer)) return `印刷スタイル「${style.name}」で、レイヤー「${rule.layer}」の上書きが重なっています`;
    seen.add(rule.layer);
    if (rule.lineWeight !== undefined && !isWeight(rule.lineWeight)) return `印刷スタイル「${style.name}」のレイヤー「${rule.layer}」の線の太さは、標準の太さから選んでください`;
    if (typeof rule.plot !== "boolean") return `印刷スタイル「${style.name}」のレイヤー「${rule.layer}」の設定が正しくありません`;
  }
  return null;
}

/** 意味の無い上書き(太さの指定が無く、印刷する)を除いた、レイヤーの上書きの並び */
export function normalizeLayerRules(rules: readonly PrintLayerRule[]): PrintLayerRule[] {
  return rules.filter((rule) => rule.lineWeight !== undefined || !rule.plot).map((rule) => (rule.lineWeight === undefined ? { layer: rule.layer, plot: rule.plot } : { ...rule }));
}

// ---- 色 ----

/** 白い紙に描くと見えない、明るすぎる色(各成分が 0xE6 以上)。画面(黒地)の白い線は、紙では黒で描く(AutoCAD の色 7 と同じ考え) */
function isNearWhite(r: number, g: number, b: number): boolean {
  return r >= 0xe6 && g >= 0xe6 && b >= 0xe6;
}

/** 印刷の色(#rrggbb)。読めない色は黒 */
export function printColor(mode: PrintColorMode, color: string): string {
  if (mode === "monochrome") return "#000000";
  const match = /^#([0-9a-fA-F]{6})$/.exec(color);
  if (match === null) return "#000000";
  const value = parseInt(match[1], 16);
  const r = (value >> 16) & 0xff;
  const g = (value >> 8) & 0xff;
  const b = value & 0xff;
  if (isNearWhite(r, g, b)) return "#000000";
  if (mode === "color") return `#${match[1].toLowerCase()}`;
  const gray = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  return `#${gray.toString(16).padStart(2, "0").repeat(3)}`;
}

// ---- 図形ごとの決め方 ----

export type PrintCategory = "outline" | "annotation" | "center";

/** 図形の分類(寸法・文字 = annotation、線種の名前が CENTER で始まる = center、そのほか = outline) */
export function printCategoryOf(entity: Pick<CadEntity, "type"> & { lineDash?: { name: string } }): PrintCategory {
  if (entity.type === "DIMENSION" || entity.type === "TEXT") return "annotation";
  if (entity.lineDash !== undefined && /^CENTER/i.test(entity.lineDash.name)) return "center";
  return "outline";
}

/** スタイルを図形に当てる準備(レイヤーの上書きを名前で引けるようにする) */
export type PrintStyleResolver = {
  readonly style: PrintStyle;
  /** そのレイヤーを印刷するか */
  plots: (layer: string) => boolean;
  /** 図形の印刷の色と線の太さ(1/100mm) */
  resolve: (entity: Pick<CadEntity, "type" | "layer" | "color"> & { lineWeight?: number; lineDash?: { name: string } }) => { color: string; lineWeight: number };
};

export function createPrintStyleResolver(style: PrintStyle): PrintStyleResolver {
  const rules = new Map(style.layers.map((rule) => [rule.layer, rule]));
  return {
    style,
    plots: (layer) => rules.get(layer)?.plot !== false,
    resolve: (entity) => {
      const override = rules.get(entity.layer)?.lineWeight;
      const lineWeight =
        override !== undefined
          ? override
          : style.useObjectLineWeight && entity.lineWeight !== undefined && entity.lineWeight > THIN_LINE_WEIGHT_LIMIT
            ? entity.lineWeight
            : style.weights[printCategoryOf(entity)];
      return { color: printColor(style.colorMode, entity.color), lineWeight };
    },
  };
}
