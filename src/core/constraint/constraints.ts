// 拘束(要件 35。第 1 段 = Phase 34: 水平・垂直・平行・直交。第 2 段 = Phase 35: 同心・接線・一致。第 3 段 = Phase 36: 駆動寸法)の決まり。
// 画面にも保存先にも依存しない。
//
// 拘束は、図面に 1 つの表(CadDocument.constraints)で持つ。第 1 段は線(LINE)の「向き」の決まり、
// 第 2 段は円・円弧・線の「位置」の決まり、第 3 段は寸法の値(drivingDimension.ts)。
// 解き方は constraintSolve.ts、満たしているかの確かめは constraintCheck.ts。
import { resolveAnchor } from "../dimension/dimensionRefs";
import { drivingSpecOf, isValidAngle } from "./drivingDimension";
import type { CadConstraint, CadConstraintKind, CadConstraintPoint, CadEntity, Point2D } from "../../types/cad";

/** 拘束の数の上限(図面ごと) */
export const MAX_CONSTRAINTS = 100_000;

export const CONSTRAINT_KINDS: readonly CadConstraintKind[] = ["horizontal", "vertical", "parallel", "perpendicular", "concentric", "tangent", "coincident", "dimension"];

/** 向きの拘束(第 1 段。線だけ) */
export const DIRECTION_KINDS: ReadonlySet<CadConstraintKind> = new Set(["horizontal", "vertical", "parallel", "perpendicular"]);

export const CONSTRAINT_KIND_LABELS: Readonly<Record<CadConstraintKind, string>> = {
  horizontal: "水平",
  vertical: "垂直",
  parallel: "平行",
  perpendicular: "直交",
  concentric: "同心",
  tangent: "接線",
  coincident: "一致",
  dimension: "寸法",
};

/** 図面の上の記号 */
export const CONSTRAINT_SYMBOLS: Readonly<Record<CadConstraintKind, string>> = {
  horizontal: "―",
  vertical: "|",
  parallel: "∥",
  perpendicular: "⊥",
  concentric: "◎",
  tangent: "T",
  coincident: "●",
  dimension: "D",
};

export const CONSTRAINT_POINT_LABELS: Readonly<Record<CadConstraintPoint, string>> = { start: "始点", end: "終点", center: "中心" };

/** 拘束が指す図形の数(水平・垂直は 1 本、ほかは 2 つ。駆動寸法は、寸法と、関連付いた図形 1〜2 つ) */
export function constraintArity(kind: CadConstraintKind): 1 | 2 {
  return kind === "horizontal" || kind === "vertical" ? 1 : 2;
}

const arityOk = (kind: CadConstraintKind, count: number): boolean => (kind === "dimension" ? count === 2 || count === 3 : count === constraintArity(kind));

const isCircular = (entity: CadEntity): boolean => entity.type === "CIRCLE" || entity.type === "ARC";

/** 図形の種類が、その拘束に使えるか(2 つの図形の組み合わせも含めて)。使えなければ理由 */
export function constraintTypesProblem(kind: CadConstraintKind, entities: readonly CadEntity[]): string | null {
  if (kind === "dimension") {
    if (entities[0]?.type !== "DIMENSION") return "1 つ目は、寸法でなければなりません";
    return entities.slice(1).every((entity) => entity.type === "LINE" || isCircular(entity)) ? null : "線・円・円弧に関連付いた寸法だけを、駆動寸法にできます";
  }
  if (DIRECTION_KINDS.has(kind)) return entities.every((entity) => entity.type === "LINE") ? null : "線(LINE)にだけ付けられます";
  if (kind === "concentric") return entities.every(isCircular) ? null : "円・円弧にだけ付けられます";
  if (kind === "tangent") {
    if (!entities.every((entity) => entity.type === "LINE" || isCircular(entity))) return "線・円・円弧にだけ付けられます";
    return entities.some(isCircular) ? null : "線どうしには付けられません(線と円・円弧、または円・円弧どうし)";
  }
  return entities.every((entity) => entity.type === "LINE" || isCircular(entity)) ? null : "線・円・円弧にだけ付けられます";
}

/** 図形で使える点(一致の拘束) */
export function constraintPointsOf(entity: CadEntity): readonly CadConstraintPoint[] {
  if (entity.type === "LINE") return ["start", "end"];
  if (entity.type === "ARC") return ["start", "end", "center"];
  if (entity.type === "CIRCLE") return ["center"];
  return [];
}

/** 図形の点の位置(使えない点・有限でない位置は null) */
export function constraintPointAt(entity: CadEntity, point: CadConstraintPoint): Point2D | null {
  if (!constraintPointsOf(entity).includes(point)) return null;
  return resolveAnchor(entity, { kind: point });
}

/** 拘束の ID の形(K と 1 以上の整数) */
const ID_PATTERN = /^K[1-9][0-9]{0,8}$/;

/** ID の番号の上限(ID_PATTERN の 9 桁) */
const MAX_ID_NUMBER = 999_999_999;

/** 新しい拘束の ID(いま使っている番号の最大 + 1。上限を超えるときは、空いている最小の番号) */
export function nextConstraintId(constraints: readonly CadConstraint[]): string {
  let max = 0;
  const used = new Set<number>();
  for (const constraint of constraints) {
    const n = Number(constraint.id.slice(1));
    if (!Number.isInteger(n)) continue;
    used.add(n);
    if (n > max) max = n;
  }
  if (max < MAX_ID_NUMBER) return `K${max + 1}`;
  // 拘束は MAX_CONSTRAINTS 個までなので、空きは必ず見つかる
  let n = 1;
  while (used.has(n)) n++;
  return `K${n}`;
}

/** 同じ決まりか(種類と図形(一致は点も)が同じ。2 つの図形を指す拘束は、順を問わない。接線の接し方は問わない) */
export function sameConstraint(a: Pick<CadConstraint, "kind" | "entities" | "points">, b: Pick<CadConstraint, "kind" | "entities" | "points">): boolean {
  return a.kind === b.kind && constraintKey(a) === constraintKey(b);
}

/** 拘束の中身を表す文字列(重なりの確かめ)。ID に区切りの文字が入っていても取り違えないよう、JSON の配列にする */
function constraintKey(constraint: Pick<CadConstraint, "kind" | "entities" | "points">): string {
  // 駆動寸法は、寸法ごとに 1 つ
  if (constraint.kind === "dimension") return JSON.stringify([constraint.kind, constraint.entities[0]]);
  const parts = constraint.entities.map((id, i) => (constraint.kind === "coincident" ? JSON.stringify([id, constraint.points?.[i] ?? null]) : JSON.stringify([id])));
  return JSON.stringify([constraint.kind, ...parts.sort()]);
}

/**
 * 拘束の表の形を確かめる(図面に適用するとき・ファイルを読むとき)。lookup を渡すと、指す図形があり、その拘束に使える種類で、
 * 一致の点がその図形にあることも確かめる。問題が無ければ null(図形の形が拘束を満たしているかは、constraintCheck.ts)
 */
export function constraintsProblem(constraints: readonly CadConstraint[], lookup?: (id: string) => CadEntity | undefined): string | null {
  if (!Array.isArray(constraints)) return "拘束の表が正しくありません";
  if (constraints.length > MAX_CONSTRAINTS) return `拘束が多すぎます(${MAX_CONSTRAINTS} 個まで)`;
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (let i = 0; i < constraints.length; i++) {
    const constraint = constraints[i];
    const where = `${i + 1} 番目の拘束`;
    if (typeof constraint !== "object" || constraint === null) return `${where}が正しくありません`;
    if (typeof constraint.id !== "string" || !ID_PATTERN.test(constraint.id)) return `${where}の ID が正しくありません`;
    if (ids.has(constraint.id)) return `拘束の ID が重なります: ${constraint.id}`;
    ids.add(constraint.id);
    if (!CONSTRAINT_KINDS.includes(constraint.kind)) return `${where}の種類が正しくありません`;
    const kind = constraint.kind as CadConstraintKind;
    const label = CONSTRAINT_KIND_LABELS[kind];
    const entities = constraint.entities;
    if (!Array.isArray(entities) || !arityOk(kind, entities.length) || entities.some((id) => typeof id !== "string" || id === "")) {
      return `${where}(${label})の図形の指定が正しくありません`;
    }
    if (new Set(entities).size !== entities.length) return `${where}(${label})は、同じ図形どうしには付けられません`;
    const points = constraint.points;
    if (kind === "coincident") {
      if (!Array.isArray(points) || points.length !== 2 || points.some((point) => point !== "start" && point !== "end" && point !== "center")) return `${where}(${label})の点の指定が正しくありません`;
    } else if (points !== undefined) {
      return `${where}(${label})には、点を指定できません`;
    }
    if (kind === "tangent") {
      if (constraint.side !== 1 && constraint.side !== -1) return `${where}(${label})の接し方が正しくありません`;
    } else if (kind === "dimension") {
      // 角度だけが向きを持つ(寸法の種類は、lookup で確かめる)
      if (constraint.side !== undefined && constraint.side !== 1 && constraint.side !== -1) return `${where}(${label})の角度の向きが正しくありません`;
    } else if (constraint.side !== undefined) {
      return `${where}(${label})には、接し方を指定できません`;
    }
    if (kind === "dimension") {
      if (typeof constraint.value !== "number" || !Number.isFinite(constraint.value) || !(constraint.value > 0)) return `${where}(${label})の値が正しくありません(0 より大きい数)`;
    } else if (constraint.value !== undefined) {
      return `${where}(${label})には、値を指定できません`;
    }
    const key = constraintKey(constraint);
    if (keys.has(key)) return `同じ拘束が 2 つあります(${constraint.id})`;
    keys.add(key);
    if (lookup !== undefined) {
      const found: CadEntity[] = [];
      for (const id of entities) {
        const entity = lookup(id);
        if (entity === undefined) return `拘束 ${constraint.id} の図形 ${id} が、図面にありません`;
        found.push(entity);
      }
      const types = constraintTypesProblem(kind, found);
      if (types !== null) return `拘束 ${constraint.id}(${label})の図形の種類が合いません: ${types}`;
      if (kind === "dimension") {
        const spec = drivingSpecOf(constraint, lookup);
        if (typeof spec === "string") return `拘束 ${constraint.id}(${label}): ${spec}`;
        const angular = spec.kind === "angle";
        if (angular !== (constraint.side !== undefined)) return `拘束 ${constraint.id}(${label})の角度の向きが正しくありません`;
        if (angular && !isValidAngle(constraint.value!)) return `拘束 ${constraint.id}(${label})の角度は、0° より大きく 180° より小さくしてください`;
      }
      if (kind === "coincident") {
        const chosen = points as readonly CadConstraintPoint[];
        for (let j = 0; j < found.length; j++) {
          if (!constraintPointsOf(found[j]).includes(chosen[j])) return `拘束 ${constraint.id}(${label})の図形 ${found[j].id} には、${CONSTRAINT_POINT_LABELS[chosen[j]]}がありません`;
        }
      }
    }
  }
  return null;
}

/** 図形の ID → それに付いた拘束(表の並びの順)。表ごとに 1 回だけ作る */
const indexCache = new WeakMap<readonly CadConstraint[], ReadonlyMap<string, readonly CadConstraint[]>>();

export function constraintIndexOf(constraints: readonly CadConstraint[]): ReadonlyMap<string, readonly CadConstraint[]> {
  const cached = indexCache.get(constraints);
  if (cached !== undefined) return cached;
  const index = new Map<string, CadConstraint[]>();
  for (const constraint of constraints) {
    for (const id of new Set(constraint.entities)) {
      const list = index.get(id);
      if (list === undefined) index.set(id, [constraint]);
      else list.push(constraint);
    }
  }
  indexCache.set(constraints, index);
  return index;
}
