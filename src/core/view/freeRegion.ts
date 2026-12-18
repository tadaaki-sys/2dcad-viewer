// 画面の上に浮いたパネルで隠れない、表示の領域(Phase 31。設備一覧の行のクリックで、設備を隠れない所に表示するため)
import type { CadBounds } from "../../types/cad";

/** 領域(画面の座標。左上が原点) */
export type ScreenRegion = { x: number; y: number; width: number; height: number };

/** 隠れない領域とみなす、幅・高さの最小(これより狭ければ、画面の全体を使う) */
export const MIN_FREE_SIZE = 120;

/**
 * 幅 width・高さ height の画面のうち、covered(画面の座標の矩形)で隠れない、いちばん広い矩形の領域を返す。
 * 候補は、隠れた所の右・左・下・上の帯(もう一方の向きは画面いっぱい)。隠れていない・どの候補も狭すぎるときは、画面の全体
 */
export function freeRegion(width: number, height: number, covered: CadBounds | null): ScreenRegion {
  const whole: ScreenRegion = { x: 0, y: 0, width, height };
  if (covered === null) return whole;
  const left = Math.max(0, Math.min(width, covered.min.x));
  const right = Math.max(0, Math.min(width, covered.max.x));
  const top = Math.max(0, Math.min(height, covered.min.y));
  const bottom = Math.max(0, Math.min(height, covered.max.y));
  if (right <= left || bottom <= top) return whole;
  const candidates: ScreenRegion[] = [
    { x: right, y: 0, width: width - right, height },
    { x: 0, y: 0, width: left, height },
    { x: 0, y: bottom, width, height: height - bottom },
    { x: 0, y: 0, width, height: top },
  ].filter((region) => region.width >= MIN_FREE_SIZE && region.height >= MIN_FREE_SIZE);
  if (candidates.length === 0) return whole;
  return candidates.reduce((best, region) => (region.width * region.height > best.width * best.height ? region : best));
}
