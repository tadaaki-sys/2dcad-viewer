// 取り込んだ図形の元の記録に、移動・回転・拡大縮小・鏡像(相似変換)を直接施す(Phase 22)。
// 折れ線の円弧(bulge)・スプラインの制御点・文字の書式など、図面の図形(展開・近似したもの)には無い情報を、元の記録のまま残すため。
// 形を表す値だけを書き換え、ハンドル・XDATA などのほかのグループは、元の行のまま残す。
// 扱えない記録(押し出し方向が (0,0,1) でない・メッシュの折れ線・知らない種類)は null(呼び出し側が、いまの形で作り直す)。
import { applyAffine, isReflecting, isSimilarity, rotationAngleOf, scaleFactorOf } from "../../../core/geometry/transform";
import type { Affine2D } from "../../../types/cad";
import { group, mainPartEnd, realOf } from "./dxfGroups";
import type { DxfGroup } from "./dxfGroups";

const DEG = Math.PI / 180;

/** 変換できる記録の種類 */
export const TRANSFORMABLE_TYPES: ReadonlySet<string> = new Set(["LINE", "POINT", "CIRCLE", "ARC", "LWPOLYLINE", "POLYLINE", "ELLIPSE", "SPLINE", "TEXT", "MTEXT"]);

const normalizeDegrees = (value: number): number => {
  const r = value % 360;
  return r < 0 ? r + 360 : r;
};
const normalizeRadians = (value: number): number => {
  const r = value % (2 * Math.PI);
  return r < 0 ? r + 2 * Math.PI : r;
};

/** 押し出し方向(210・220・230)が、既定の (0,0,1) か(書かれていなければ既定) */
export function hasDefaultExtrusion(groups: readonly DxfGroup[], end = mainPartEnd(groups)): boolean {
  let x = 0;
  let y = 0;
  let z = 1;
  for (let i = 0; i < end; i++) {
    const code = groups[i].code;
    if (code === 210) x = realOf(groups[i]);
    else if (code === 220) y = realOf(groups[i]);
    else if (code === 230) z = realOf(groups[i]);
  }
  return Math.abs(x) < 1e-12 && Math.abs(y) < 1e-12 && z > 0;
}

type Transformer = {
  point: (x: number, y: number) => { x: number; y: number };
  vector: (x: number, y: number) => { x: number; y: number };
  scale: number;
  reflecting: boolean;
  /** 回転角(度)。鏡像では使わない */
  turnDegrees: number;
  /** 方向の角度(度)を、線形部分で写した方向の角度(度) */
  mapDirectionDegrees: (degrees: number) => number;
};

function transformerOf(matrix: Affine2D): Transformer {
  const [a, b, c, d] = matrix;
  return {
    point: (x, y) => applyAffine(matrix, { x, y }),
    vector: (x, y) => ({ x: a * x + c * y, y: b * x + d * y }),
    // 回転だけの行列でも、計算の誤差で倍率が 1 からわずかにずれる。大きさ(半径・文字の高さ)が 5 → 4.999… にならないよう、1 にそろえる
    scale: Math.abs(scaleFactorOf(matrix) - 1) < 1e-12 ? 1 : scaleFactorOf(matrix),
    reflecting: isReflecting(matrix),
    turnDegrees: rotationAngleOf(matrix) / DEG,
    mapDirectionDegrees: (degrees) => {
      const r = degrees * DEG;
      return normalizeDegrees(Math.atan2(b * Math.cos(r) + d * Math.sin(r), a * Math.cos(r) + c * Math.sin(r)) / DEG);
    },
  };
}

/**
 * 点(xCode と xCode+10)・ベクトルを、範囲 [from, to) の中で書き換える。
 * X と Y が隣り合っていない(書き換えられない座標が残る)ときは false(呼び出し側が、いまの形で作り直す)
 */
function mapPairs(groups: DxfGroup[], from: number, to: number, xCodes: ReadonlySet<number>, map: (code: number, x: number, y: number) => { x: number; y: number }): boolean {
  for (let i = from; i < to; i++) {
    const code = groups[i].code;
    if (xCodes.has(code - 10)) return false;
    if (!xCodes.has(code)) continue;
    if (i + 1 >= to || groups[i + 1].code !== code + 10) return false;
    const x = realOf(groups[i]);
    const y = realOf(groups[i + 1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const moved = map(code, x, y);
    if (!Number.isFinite(moved.x) || !Number.isFinite(moved.y)) return false;
    groups[i] = group(code, moved.x);
    groups[i + 1] = group(code + 10, moved.y);
    i++;
  }
  return true;
}

/** 範囲の中の、あるコードの実数を書き換える */
function mapReals(groups: DxfGroup[], from: number, to: number, codes: ReadonlySet<number>, map: (code: number, value: number) => number): boolean {
  for (let i = from; i < to; i++) {
    if (!codes.has(groups[i].code)) continue;
    const value = realOf(groups[i]);
    if (!Number.isFinite(value)) return false;
    const next = map(groups[i].code, value);
    if (!Number.isFinite(next)) return false;
    groups[i] = group(groups[i].code, next);
  }
  return true;
}

function findReal(groups: readonly DxfGroup[], from: number, to: number, code: number): number | null {
  for (let i = from; i < to; i++) if (groups[i].code === code) return realOf(groups[i]);
  return null;
}

/** 記録の、子の記録(VERTEX など)ごとの範囲 [start, end) */
function subRecordRanges(groups: readonly DxfGroup[]): Array<{ type: string; start: number; end: number }> {
  const ranges: Array<{ type: string; start: number; end: number }> = [];
  for (let i = 0; i < groups.length; i++) {
    if (groups[i].code !== 0) continue;
    if (ranges.length > 0) ranges[ranges.length - 1].end = i;
    ranges.push({ type: groups[i].value, start: i, end: groups.length });
  }
  return ranges;
}

const SET = (...codes: number[]): ReadonlySet<number> => new Set(codes);

/**
 * 記録(グループの並び)に変換を施した、新しいグループの並びを返す。扱えなければ null。
 * 変換は相似変換(移動・回転・一様な拡大縮小・鏡像)だけ
 */
export function transformRecordGroups(original: readonly DxfGroup[], matrix: Affine2D): DxfGroup[] | null {
  if (original.length === 0 || original[0].code !== 0 || !isSimilarity(matrix)) return null;
  const type = original[0].value;
  if (!TRANSFORMABLE_TYPES.has(type)) return null;
  const groups = original.slice();
  const t = transformerOf(matrix);
  const end = mainPartEnd(groups);
  if (!hasDefaultExtrusion(groups, end)) return null;
  const movePoint = (_code: number, x: number, y: number) => t.point(x, y);
  const scaleValue = (_code: number, value: number) => value * t.scale;

  switch (type) {
    case "LINE":
      return mapPairs(groups, 0, end, SET(10, 11), movePoint) ? groups : null;
    case "POINT":
      return mapPairs(groups, 0, end, SET(10), movePoint) ? groups : null;
    case "CIRCLE":
      return mapPairs(groups, 0, end, SET(10), movePoint) && mapReals(groups, 0, end, SET(40), scaleValue) ? groups : null;
    case "ARC": {
      if (!mapPairs(groups, 0, end, SET(10), movePoint) || !mapReals(groups, 0, end, SET(40), scaleValue)) return null;
      const start = findReal(groups, 0, end, 50) ?? 0;
      const finish = findReal(groups, 0, end, 51) ?? 360;
      if (!Number.isFinite(start) || !Number.isFinite(finish)) return null;
      // 鏡像では向きが逆になるので、始点と終点を入れ替える(反時計回りのまま)
      const nextStart = t.reflecting ? t.mapDirectionDegrees(finish) : normalizeDegrees(start + t.turnDegrees);
      const nextEnd = t.reflecting ? t.mapDirectionDegrees(start) : normalizeDegrees(finish + t.turnDegrees);
      return setReal(setReal(groups, 0, end, 50, nextStart), 0, mainPartEnd(groups), 51, nextEnd);
    }
    case "LWPOLYLINE": {
      if (!mapPairs(groups, 0, end, SET(10), movePoint)) return null;
      if (!mapReals(groups, 0, end, SET(40, 41, 43), scaleValue)) return null;
      if (t.reflecting && !mapReals(groups, 0, end, SET(42), (_code, bulge) => -bulge)) return null;
      return groups;
    }
    case "POLYLINE": {
      const flags = findReal(groups, 0, end, 70) ?? 0;
      // ポリフェース・メッシュは、扱わない(頂点の意味が違う)
      if ((flags & 16) !== 0 || (flags & 64) !== 0) return null;
      if (!mapReals(groups, 0, end, SET(40, 41), scaleValue)) return null;
      for (const range of subRecordRanges(groups)) {
        if (range.type !== "VERTEX") continue;
        if (!hasDefaultExtrusion(groups.slice(range.start, range.end))) return null;
        if (!mapPairs(groups, range.start, range.end, SET(10), movePoint)) return null;
        if (!mapReals(groups, range.start, range.end, SET(40, 41), scaleValue)) return null;
        if (t.reflecting && !mapReals(groups, range.start, range.end, SET(42), (_code, bulge) => -bulge)) return null;
      }
      return groups;
    }
    case "ELLIPSE": {
      if (!mapPairs(groups, 0, end, SET(10), movePoint)) return null;
      if (!mapPairs(groups, 0, end, SET(11), (_code, x, y) => t.vector(x, y))) return null;
      if (!t.reflecting) return groups;
      // 鏡像では、楕円の向き(長軸から短軸への回り方)が逆になるので、角度の範囲 [s, e] は [-e, -s] になる
      const start = findReal(groups, 0, end, 41) ?? 0;
      const finish = findReal(groups, 0, end, 42) ?? 2 * Math.PI;
      if (!Number.isFinite(start) || !Number.isFinite(finish)) return null;
      if (Math.abs(finish - start) >= 2 * Math.PI - 1e-12) return groups;
      const nextStart = normalizeRadians(-finish);
      let nextEnd = normalizeRadians(-start);
      if (nextEnd <= nextStart) nextEnd += 2 * Math.PI;
      return setReal(setReal(groups, 0, end, 41, nextStart), 0, end, 42, nextEnd);
    }
    case "SPLINE":
      if (!mapPairs(groups, 0, end, SET(10, 11), movePoint)) return null;
      return mapPairs(groups, 0, end, SET(12, 13), (_code, x, y) => t.vector(x, y)) ? groups : null;
    case "TEXT": {
      if (!mapPairs(groups, 0, end, SET(10, 11), movePoint) || !mapReals(groups, 0, end, SET(40), scaleValue)) return null;
      // 文字は反転させない。鏡像のときは、向きを変えない(この アプリの文字の変換と同じ)
      if (t.reflecting) return groups;
      const rotation = findReal(groups, 0, end, 50);
      if (rotation === null) return t.turnDegrees === 0 ? groups : insertAfterText(groups, end, group(50, normalizeDegrees(t.turnDegrees)));
      return setReal(groups, 0, end, 50, normalizeDegrees(rotation + t.turnDegrees));
    }
    case "MTEXT": {
      if (!mapPairs(groups, 0, end, SET(10), movePoint) || !mapReals(groups, 0, end, SET(40, 41, 42, 43, 46), scaleValue)) return null;
      if (t.reflecting) return groups;
      if (!mapPairs(groups, 0, end, SET(11), (_code, x, y) => t.vector(x / t.scale, y / t.scale))) return null;
      const rotation = findReal(groups, 0, end, 50);
      const hasDirection = groups.slice(0, end).some((item) => item.code === 11);
      if (rotation !== null) return setReal(groups, 0, end, 50, normalizeDegrees(rotation + t.turnDegrees));
      if (!hasDirection && t.turnDegrees !== 0) return insertAfterText(groups, end, group(50, normalizeDegrees(t.turnDegrees)));
      return groups;
    }
  }
  return null;
}

function setReal(groups: DxfGroup[], from: number, to: number, code: number, value: number): DxfGroup[] {
  for (let i = from; i < to; i++) {
    if (groups[i].code === code) {
      groups[i] = group(code, value);
      return groups;
    }
  }
  groups.splice(to, 0, group(code, value));
  return groups;
}

/** 回転(50)を足す位置。本文(1)の後ろ(無ければ、文字の高さ 40 の後ろ、それも無ければ本体の最後。AutoCAD の並びと同じ) */
function insertAfterText(groups: DxfGroup[], end: number, item: DxfGroup): DxfGroup[] {
  let afterText = -1;
  let afterHeight = -1;
  for (let i = 0; i < end; i++) {
    if (groups[i].code === 1) afterText = i + 1;
    else if (groups[i].code === 40) afterHeight = i + 1;
  }
  groups.splice(afterText >= 0 ? afterText : afterHeight >= 0 ? afterHeight : end, 0, item);
  return groups;
}
