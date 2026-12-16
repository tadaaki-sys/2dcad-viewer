// パラメトリックなブロックの参照のグリップ(Phase 27c): パラメータ(L・W など)ごとに 1 つ、形の端に出る。
// ドラッグした位置を、パラメータの新しい値にする。画面にもファイル形式にも依存しない純粋な処理。図形は書き換えず、新しい図形を返す。
//
// - 位置: 伸び縮みした形(定義の座標)の、パラメータの方向(+X・+Y)の端で、直角の方向は中央。参照の回転・倍率・鏡像に従って図面の座標にする。
//   両側へ伸びるパラメータ(W など)も、+側の 1 つだけ。
// - 値: いまの値 + (カーソルの動き。定義の座標に戻して、方向の成分だけ)。両側は、片側ずつ半分ずつ伸びるので、動きの 2 倍。
//   範囲(最小〜最大)を超える分は、端に収める(数値入力は、収めずに断る。app/document/gripEditing.ts)。
import type { CadBlockParameter, CadEntity, CadInsert, Point2D } from "../../types/cad";
import { definitionPoint, insertPoint, leafCountOf } from "../block/blockGeometry";
import { effectiveBlock, parameterValues, roundParameter } from "../block/parametric";
import { BOUNDS_STRIDE, computeAllEntityBounds } from "../spatial/entityBounds";

/** パラメータのグリップの番号の始まり(図形の中のほかのグリップの番号と、重ならない。番号 = これ + 定義でのパラメータの順番) */
export const PARAMETER_GRIP_BASE = 1000;
/** 形の端を調べる中身の数の上限(これを超えるブロックの参照には、パラメータのグリップを出さない。カーソルを動かすたびの計算が重くなるため) */
const MAX_GRIP_LEAVES = 4_000;

export type ParameterGrip = { index: number; point: Point2D; parameter: CadBlockParameter };

const along = (point: Point2D, axis: "x" | "y"): number => (axis === "x" ? point.x : point.y);

/** パラメータの順番から、グリップの番号 */
export const parameterGripIndex = (order: number): number => PARAMETER_GRIP_BASE + order;

type Extent = { minX: number; minY: number; maxX: number; maxY: number };
// 伸ばした定義(effectiveBlock は、定義と値の組ごとに同じオブジェクト)ごとに覚える(カーソルを動かすたびに、範囲を求め直さない)
const extentCache = new WeakMap<object, Extent | null>();

/** 定義の座標での、伸び縮みした形の範囲(中身が無い・範囲が決まらないときは null) */
function definitionExtent(insert: CadInsert): Extent | null {
  const block = effectiveBlock(insert);
  const cached = extentCache.get(block);
  if (cached !== undefined) return cached;
  let extent: Extent | null = null;
  try {
    extent = computeExtent(block.entities);
  } catch {
    // 範囲を求められない定義には、グリップを出さない(図面のデータは変えない)
  }
  extentCache.set(block, extent);
  return extent;
}

function computeExtent(entities: readonly CadEntity[]): Extent | null {
  if (entities.length === 0 || leafCountOf(entities) > MAX_GRIP_LEAVES) return null;
  const bounds = computeAllEntityBounds(entities);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < entities.length; i++) {
    const at = i * BOUNDS_STRIDE;
    if (!Number.isFinite(bounds[at]) || !Number.isFinite(bounds[at + 2])) continue;
    minX = Math.min(minX, bounds[at]);
    minY = Math.min(minY, bounds[at + 1]);
    maxX = Math.max(maxX, bounds[at + 2]);
    maxY = Math.max(maxY, bounds[at + 3]);
  }
  return Number.isFinite(minX) && Number.isFinite(minY) && Number.isFinite(maxX) && Number.isFinite(maxY) ? { minX, minY, maxX, maxY } : null;
}

/** 定義の座標での、パラメータのグリップの位置 */
function gripInDefinition(extent: Extent, parameter: CadBlockParameter): Point2D {
  return parameter.axis === "x" ? { x: extent.maxX, y: (extent.minY + extent.maxY) / 2 } : { x: (extent.minX + extent.maxX) / 2, y: extent.maxY };
}

/** 参照のパラメータのグリップ(位置は図面の座標)。パラメトリックでない・位置が決まらない参照では空 */
export function parameterGripsOf(insert: CadInsert): ParameterGrip[] {
  const parametric = insert.block.parametric;
  if (parametric === undefined || insert.xref !== undefined) return [];
  const extent = definitionExtent(insert);
  if (extent === null) return [];
  const grips: ParameterGrip[] = [];
  parametric.parameters.forEach((parameter, order) => {
    const at = insertPoint(insert, gripInDefinition(extent, parameter));
    if (Number.isFinite(at.x) && Number.isFinite(at.y)) grips.push({ index: parameterGripIndex(order), point: at, parameter });
  });
  return grips;
}

/** 番号のグリップがパラメータのグリップか(中身は、参照ごとに調べる) */
export const isParameterGripIndex = (index: number): boolean => index >= PARAMETER_GRIP_BASE;

/** 参照の、番号のパラメータのグリップ。無ければ null */
export function parameterGripOf(insert: CadInsert, index: number): ParameterGrip | null {
  return parameterGripsOf(insert).find((grip) => grip.index === index) ?? null;
}

export type ParameterGripValue = { ok: true; grip: ParameterGrip; value: number; clamped: boolean } | { ok: false; error: string };

/**
 * パラメータのグリップを、図面の座標の点 cursor へ動かしたときの、新しい値(小数 3 桁に丸め、範囲に収める)。
 * いまの値と同じになるとき(範囲の端で動かせないときも)は、理由を返す
 */
export function parameterGripValue(insert: CadInsert, index: number, cursor: Point2D): ParameterGripValue {
  const grip = parameterGripOf(insert, index);
  if (grip === null) return { ok: false, error: "そのグリップは、この図形にありません" };
  const from = definitionPoint(insert, grip.point);
  const to = definitionPoint(insert, cursor);
  if (from === null || to === null) return { ok: false, error: "この参照の倍率では、グリップで寸法を変えられません" };
  const { parameter } = grip;
  const current = parameterValues(insert)[parameter.name];
  const raw = current + (parameter.mode === "both" ? 2 : 1) * (along(to, parameter.axis) - along(from, parameter.axis));
  if (!Number.isFinite(raw)) return { ok: false, error: "位置が正しくありません" };
  // 範囲の端が 3 桁に丸まらない値(ファイルから読んだ設定)でも、丸めたあとの値が範囲に収まるように、端を内側の 3 桁の値にする
  const inner = (bound: number, toward: "up" | "down"): number => (Math.abs(bound - roundParameter(bound)) < 1e-9 ? roundParameter(bound) : (toward === "up" ? Math.ceil(bound * 1000) : Math.floor(bound * 1000)) / 1000);
  const low = inner(parameter.min, "up");
  const high = inner(parameter.max, "down");
  if (low > high) return { ok: false, error: `${parameter.name} の範囲が狭すぎて、グリップでは変えられません` };
  const bounded = Math.min(high, Math.max(low, raw));
  const value = roundParameter(bounded);
  if (value === current) return { ok: false, error: bounded !== raw ? `${parameter.name} は、これ以上変えられません(範囲の端です)` : `${parameter.name} の値が変わりません` };
  return { ok: true, grip, value, clamped: bounded !== raw };
}

/** 値を、参照のパラメータにした、新しい参照(作図した長さと同じ値は書かない。仮表示用。属性の値は、確定のときに合わせる) */
export function withParameterValue(insert: CadInsert, name: string, value: number): CadInsert {
  const parametric = insert.block.parametric;
  const values = { ...parameterValues(insert), [name]: value };
  const stored: Record<string, number> = {};
  for (const parameter of parametric?.parameters ?? []) if (values[parameter.name] !== parameter.base) stored[parameter.name] = values[parameter.name];
  const { parameters: _old, ...rest } = insert;
  void _old;
  return Object.keys(stored).length === 0 ? rest : { ...rest, parameters: stored };
}
