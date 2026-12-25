// 拘束の矛盾の検出(Phase 37。要件 35 の最後の段)。画面にも保存先にも依存しない。
//
// 拘束を保てずに編集を断ったとき、「これだけで食い違う」最小の拘束の組を探す。
// - 起点からつながった拘束を候補にして、塊ごと → 1 つずつ外して解き直す。外しても解けないものは外したままにし、
//   外すと解けるものだけを残す(削除による絞り込み)。残った組は、どれか 1 つを外せば解ける
// - 続けて、動かさない図形(編集した図形・ロックされたレイヤーの図形・基準の図形・動かした端)のうち、組に関わるものを 1 つずつ
//   動かせるものとして試す。動かせれば解ける図形だけを残す(この図形が動かないことも、食い違いの原因)
// - 解き方は、図形を順に直すやり方(constraintSolve.ts)なので、「本当に解が無い」の証明ではない。「このやり方では満たせない組」
// - 解き方は外す順で結果が変わることがある(外すほど解けやすい、とは限らない)。最後に、残った組と図形を 1 つずつ外して確かめ直し、
//   外しても解けないものがあれば外す(変わらなくなるまで)
// - 調べる時間には上限がある(既定は約 5 秒)。超えたら、そこまでで絞り込んだ組を partial: true で返す(関係しない拘束が残っていることがある)。
//   時計を見るのは解き直しの合間だけ(1 回の解き直しの途中では止めない)
import type { CadConstraint } from "../../types/cad";
import { constraintIndexOf } from "./constraints";
import { solveConstraints } from "./constraintSolve";
import type { SolveInput } from "./constraintSolve";

export type ConstraintConflict = {
  /** 食い違う拘束の組(番号の順) */
  constraints: readonly CadConstraint[];
  /** 食い違いの原因になっている、動かさない図形(fixed か movedEnd に入っていたもの。無ければ空) */
  pinned: readonly string[];
  /** 時間の上限で打ち切った(組が最小とは限らない) */
  partial: boolean;
};

export type ConflictOptions = {
  /** 調べる時間の上限(ミリ秒)。既定は 5000 */
  budgetMs?: number;
  /** 時計(テスト用) */
  now?: () => number;
  /** 入力が解けないことを、呼び出し側がすでに確かめた(最初の解き直しを省く) */
  knownToFail?: boolean;
};

export const CONFLICT_BUDGET_MS = 5000;

const idNumber = (constraint: CadConstraint): number => Number(constraint.id.slice(1)) || 0;

/** 起点から拘束をたどって届く拘束(解くときのまとまりと同じ) */
function reachable(constraints: readonly CadConstraint[], seeds: Iterable<string>): CadConstraint[] {
  const index = constraintIndexOf(constraints);
  const seen = new Set<string>();
  const found = new Set<CadConstraint>();
  const queue: string[] = [];
  for (const seed of seeds) {
    if (seen.has(seed) || !index.has(seed)) continue;
    seen.add(seed);
    queue.push(seed);
  }
  for (let head = 0; head < queue.length; head++) {
    for (const constraint of index.get(queue[head]) ?? []) {
      found.add(constraint);
      for (const other of constraint.entities) {
        if (seen.has(other)) continue;
        seen.add(other);
        queue.push(other);
      }
    }
  }
  return constraints.filter((constraint) => found.has(constraint));
}

/**
 * 解けない入力から、食い違う最小の組を探す。入力が解けるなら null
 */
export function findConstraintConflict(input: SolveInput, options: ConflictOptions = {}): ConstraintConflict | null {
  // core は ECMAScript だけを使う(ブラウザの performance は使わない)
  const now = options.now ?? (() => Date.now());
  const deadline = now() + (options.budgetMs ?? CONFLICT_BUDGET_MS);
  const fixed = input.fixed ?? new Set<string>();
  const movedEnd = input.movedEnd ?? new Map<string, "start" | "end">();
  const fails = (constraints: readonly CadConstraint[], fixedNow: ReadonlySet<string>, movedNow: ReadonlyMap<string, "start" | "end">): boolean =>
    !solveConstraints({ ...input, constraints, fixed: fixedNow, movedEnd: movedNow }).ok;

  if (options.knownToFail !== true && !fails(input.constraints, fixed, movedEnd)) return null;
  let partial = false;
  const timeUp = (): boolean => {
    if (now() <= deadline) return false;
    partial = true;
    return true;
  };

  // 1. 拘束を絞る(塊の大きさを半分ずつにして、外しても解けない塊を外す)
  let set = reachable(input.constraints, input.seeds);
  // まとまりだけで解けないことを確かめる(届かない拘束が原因のことは無いはずだが、念のため)
  if (!fails(set, fixed, movedEnd)) set = [...input.constraints];
  let size = Math.max(1, Math.floor(set.length / 2));
  search: for (;;) {
    let at = 0;
    while (at < set.length) {
      if (timeUp()) break search;
      const trial = [...set.slice(0, at), ...set.slice(at + size)];
      if (fails(trial, fixed, movedEnd)) set = trial;
      else at += size;
    }
    if (size === 1) break;
    size = Math.max(1, Math.floor(size / 2));
  }

  // 2. 動かさない図形を絞る(組に関わる図形だけを候補にする)
  const involved = new Set(set.flatMap((constraint) => constraint.entities));
  let fixedNow = new Set([...fixed].filter((id) => involved.has(id)));
  let movedNow = new Map([...movedEnd].filter(([id]) => involved.has(id)));
  if (!fails(set, fixedNow, movedNow)) {
    // 組に関わらない図形も効いている(まれ)。絞らずに、そのまま返す
    fixedNow = new Set(fixed);
    movedNow = new Map(movedEnd);
  } else {
    for (const id of [...fixedNow, ...movedNow.keys()]) {
      if (partial || timeUp()) break;
      const tryFixed = new Set(fixedNow);
      tryFixed.delete(id);
      const tryMoved = new Map(movedNow);
      tryMoved.delete(id);
      if (fails(set, tryFixed, tryMoved)) {
        fixedNow = tryFixed;
        movedNow = tryMoved;
      }
    }
  }
  // 3. 確かめ直し: 残った拘束・図形を 1 つずつ外して、それでも解けないものを外す(変わらなくなるまで)
  for (let changed = true; changed && !partial; ) {
    changed = false;
    for (const constraint of [...set]) {
      if (timeUp()) break;
      const trial = set.filter((other) => other !== constraint);
      if (fails(trial, fixedNow, movedNow)) {
        set = trial;
        changed = true;
      }
    }
    for (const id of [...fixedNow, ...movedNow.keys()]) {
      if (partial || timeUp()) break;
      const tryFixed = new Set(fixedNow);
      tryFixed.delete(id);
      const tryMoved = new Map(movedNow);
      tryMoved.delete(id);
      if (fails(set, tryFixed, tryMoved)) {
        fixedNow = tryFixed;
        movedNow = tryMoved;
        changed = true;
      }
    }
  }
  const stillInvolved = new Set(set.flatMap((constraint) => constraint.entities));
  const pinned = [...new Set([...fixedNow, ...movedNow.keys()])].filter((id) => stillInvolved.has(id)).sort();
  return { constraints: [...set].sort((a, b) => idNumber(a) - idNumber(b)), pinned, partial };
}
