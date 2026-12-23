// 拘束(Phase 34。要件 35 の第 1 段: 水平・垂直・平行・直交)の決まり。画面にも保存先にも依存しない。
//
// 拘束は、図面に 1 つの表(CadDocument.constraints)で持つ。どれも線(LINE)の「向き」だけの決まりなので、
// 拘束でつながった線のまとまりごとに、向きは 1 つの基準から決まる(constraintSolve.ts)。
import type { CadConstraint, CadConstraintKind, CadEntity } from "../../types/cad";

/** 拘束の数の上限(図面ごと) */
export const MAX_CONSTRAINTS = 100_000;

export const CONSTRAINT_KINDS: readonly CadConstraintKind[] = ["horizontal", "vertical", "parallel", "perpendicular"];

export const CONSTRAINT_KIND_LABELS: Readonly<Record<CadConstraintKind, string>> = {
  horizontal: "水平",
  vertical: "垂直",
  parallel: "平行",
  perpendicular: "直交",
};

/** 図面の上の記号 */
export const CONSTRAINT_SYMBOLS: Readonly<Record<CadConstraintKind, string>> = {
  horizontal: "―",
  vertical: "|",
  parallel: "∥",
  perpendicular: "⊥",
};

/** 拘束が指す線の数(水平・垂直は 1 本、平行・直交は 2 本) */
export function constraintArity(kind: CadConstraintKind): 1 | 2 {
  return kind === "horizontal" || kind === "vertical" ? 1 : 2;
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

/** 同じ決まりか(種類と線が同じ。平行・直交は、2 本の順を問わない) */
export function sameConstraint(a: Pick<CadConstraint, "kind" | "entities">, b: Pick<CadConstraint, "kind" | "entities">): boolean {
  if (a.kind !== b.kind || a.entities.length !== b.entities.length) return false;
  if (a.entities.length === 1) return a.entities[0] === b.entities[0];
  return (a.entities[0] === b.entities[0] && a.entities[1] === b.entities[1]) || (a.entities[0] === b.entities[1] && a.entities[1] === b.entities[0]);
}

/**
 * 拘束の表の形を確かめる(図面に適用するとき・ファイルを読むとき)。lookup を渡すと、指す図形が線であることも確かめる。問題が無ければ null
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
    const label = CONSTRAINT_KIND_LABELS[constraint.kind as CadConstraintKind];
    const entities = constraint.entities;
    if (!Array.isArray(entities) || entities.length !== constraintArity(constraint.kind) || entities.some((id) => typeof id !== "string" || id === "")) {
      return `${where}(${label})の線の指定が正しくありません`;
    }
    if (entities.length === 2 && entities[0] === entities[1]) return `${where}(${label})は、同じ線どうしには付けられません`;
    // ID に区切りの文字が入っていても取り違えないよう、JSON の配列にする
    const key = JSON.stringify([constraint.kind, ...[...entities].sort()]);
    if (keys.has(key)) return `同じ拘束が 2 つあります(${constraint.id})`;
    keys.add(key);
    if (lookup !== undefined) {
      for (const id of entities) {
        const entity = lookup(id);
        if (entity === undefined) return `拘束 ${constraint.id} の線 ${id} が、図面にありません`;
        if (entity.type !== "LINE") return `拘束 ${constraint.id} の図形 ${id} は、線ではありません`;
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
