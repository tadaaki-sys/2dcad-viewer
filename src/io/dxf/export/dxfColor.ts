// 色(#rrggbb)を、DXF の色番号(62)と true color(420)にする(Phase 22)。
// 色番号の表は、読み込み(dxf-parser)と同じものを使う(書いた色番号を読み直すと、同じ色になるように)。
import AUTO_CAD_COLOR_INDEX from "dxf-parser/dist/AutoCadColorIndex.js";

/** true color(420)は、2004版(AC1018)から */
export const TRUE_COLOR_MIN_VERSION = 1018;

let exactIndex: Map<number, number> | null = null;

function rgbOf(hex: string): number | null {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex);
  return match === null ? null : parseInt(match[1], 16);
}

/** 色番号(1〜255)で、ちょうど表せる色の表(同じ色は、小さい番号) */
function exactIndexTable(): Map<number, number> {
  if (exactIndex === null) {
    exactIndex = new Map();
    for (let index = 1; index <= 255; index++) {
      const rgb = AUTO_CAD_COLOR_INDEX[index];
      if (typeof rgb === "number" && !exactIndex.has(rgb)) exactIndex.set(rgb, index);
    }
  }
  return exactIndex;
}

/** いちばん近い色番号(RGB の距離) */
function nearestIndex(rgb: number): number {
  const r = (rgb >> 16) & 0xff;
  const g = (rgb >> 8) & 0xff;
  const b = rgb & 0xff;
  let best = 7;
  let bestDistance = Infinity;
  for (let index = 1; index <= 255; index++) {
    const value = AUTO_CAD_COLOR_INDEX[index];
    if (typeof value !== "number") continue;
    const dr = ((value >> 16) & 0xff) - r;
    const dg = ((value >> 8) & 0xff) - g;
    const db = (value & 0xff) - b;
    const distance = dr * dr + dg * dg + db * db;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  }
  return best;
}

/**
 * 色の書き方。index = 色番号(62)。trueColor = 420 の値(色番号でちょうど表せず、版が 2004 以降のとき)。
 * approximated = 色番号でちょうど表せず、true color も使えない(2000版)ため、近い色番号にした
 */
export type DxfColor = { index: number; trueColor: number | null; approximated: boolean };

export function dxfColorOf(hex: string, versionNumber: number): DxfColor {
  const rgb = rgbOf(hex);
  if (rgb === null) return { index: 7, trueColor: null, approximated: true };
  const exact = exactIndexTable().get(rgb);
  if (exact !== undefined) return { index: exact, trueColor: null, approximated: false };
  if (versionNumber >= TRUE_COLOR_MIN_VERSION) return { index: nearestIndex(rgb), trueColor: rgb, approximated: false };
  return { index: nearestIndex(rgb), trueColor: null, approximated: true };
}

/** 書いた色を読み直したときの色(2000版で近い色番号にしたときは、その色番号の色) */
export function colorAsWritten(hex: string, versionNumber: number): string {
  const color = dxfColorOf(hex, versionNumber);
  if (color.trueColor !== null || !color.approximated) return hex.toLowerCase();
  const rgb = AUTO_CAD_COLOR_INDEX[color.index];
  return `#${(typeof rgb === "number" ? rgb : 0xffffff).toString(16).padStart(6, "0")}`;
}

/** 色番号(1〜255)で、ちょうど表せる色か */
export function isAciColor(hex: string): boolean {
  const rgb = rgbOf(hex);
  return rgb !== null && exactIndexTable().has(rgb);
}
