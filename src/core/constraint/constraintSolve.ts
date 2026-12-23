// 拘束(Phase 34)を満たすように、線の向きを直す。画面にも保存先にも依存しない。
//
// 水平・垂直・平行・直交は、どれも線の向き(180° の違いは同じ向き)の決まり。拘束でつながった線のまとまりでは、
// 線ごとの向きは「基準の向き r」か「r を 90° 回した向き」のどちらか(どちらかは、つながり方で決まる)。
// 水平・垂直の拘束は、まとまりを地面(横の向き)につなぐ。だから、まとまりごとに r を 1 つ決めれば、すべての線の向きが決まる。
//
// r の決め方(まとまりごと):
//  1. 水平・垂直の拘束があれば、それで決まる
//  2. 無ければ、向きを変えてはいけない線(fixed: 両端とも動かした線など)の向き。食い違えば、満たせない
//  3. 無ければ、片方の端だけ動かした線(movedEnd)の向き
//  4. 無ければ、最初の線の向き
// 向きが合わない線の直し方:
//  - fixed の線 → 満たせない(呼び出し側が、編集を断る)
//  - 長さ 0 の線 → 満たせない(向きが無い)
//  - movedEnd の線 → 動かした端はそのままにして、反対の端を、決まった向きの直線の上へ(垂直に)移す
//  - そのほかの線 → 始点を中心に回す(長さは変えない。向きは、いまの向きに近い方)
import type { CadConstraint, CadEntity, CadLine, Point2D } from "../../types/cad";
import { CONSTRAINT_KIND_LABELS, constraintIndexOf } from "./constraints";

/** 向きが合っているとみなす、ずれ(単位ベクトルの外積。ラジアンとほぼ同じ) */
export const DIRECTION_TOLERANCE = 1e-9;

type Vector = { x: number; y: number };

export type SolveInput = {
  constraints: readonly CadConstraint[];
  /** いまの図形(ID から)。無い・線でない図形は、拘束を満たすかを調べない */
  lookup: (id: string) => CadEntity | undefined;
  /** このまとまりを解く起点の線 */
  seeds: Iterable<string>;
  /** 向きを変えてはいけない線 */
  fixed?: ReadonlySet<string>;
  /** 片方の端だけを動かした線(動かした端) */
  movedEnd?: ReadonlyMap<string, "start" | "end">;
};

export type SolveResult =
  /** lines = 向きを直した線(直す線が無ければ空) */
  | { ok: true; lines: CadLine[] }
  /** cause: conflict = 拘束どうしが矛盾・fixed = 向きを変えられない線が合わない・zeroLength = 長さ 0 の線がある */
  | { ok: false; error: string; cause: "conflict" | "fixed" | "zeroLength" };

const GROUND = "\u0000ground";

function unit(line: CadLine): Vector | null {
  const dx = line.end.x - line.start.x;
  const dy = line.end.y - line.start.y;
  const length = Math.hypot(dx, dy);
  if (!(length > 0) || !Number.isFinite(length)) return null;
  return { x: dx / length, y: dy / length };
}

/** 90° 回した向き */
const perp = (v: Vector): Vector => ({ x: -v.y, y: v.x });
/** 線の向き d から、基準の向き r を戻す(pot = 1 なら、d = perp(r) なので、r は d を -90° 回した向き) */
const baseOf = (d: Vector, pot: number): Vector => (pot === 0 ? d : { x: d.y, y: -d.x });
const cross = (a: Vector, b: Vector): number => a.x * b.y - a.y * b.x;
const aligned = (a: Vector, b: Vector): boolean => Math.abs(cross(a, b)) <= DIRECTION_TOLERANCE;

function lineName(id: string): string {
  return `線 ${id}`;
}

/** 線についた拘束の説明(「水平・平行」など)。知らせの文に使う */
function kindsOf(constraints: readonly CadConstraint[]): string {
  return [...new Set(constraints.map((constraint) => CONSTRAINT_KIND_LABELS[constraint.kind]))].join("・");
}

/**
 * 起点の線を含むまとまりの拘束を満たすように、線の向きを直す。
 * 拘束どうしが矛盾する(例: 同じ線に水平と垂直)・向きを変えてはいけない線どうしが食い違う、ときは満たせない
 */
export function solveConstraints(input: SolveInput): SolveResult {
  const index = constraintIndexOf(input.constraints);
  const fixed = input.fixed ?? new Set<string>();
  const movedEnd = input.movedEnd ?? new Map<string, "start" | "end">();
  const lineOf = (id: string): CadLine | null => {
    const entity = input.lookup(id);
    return entity !== undefined && entity.type === "LINE" ? entity : null;
  };
  const visited = new Set<string>();
  const result: CadLine[] = [];

  for (const seed of input.seeds) {
    if (visited.has(seed) || !index.has(seed)) continue;
    // まとまりを集め、線ごとの pot(0 = r の向き、1 = r を 90° 回した向き)を決める。地面は pot 0 = 横の向き
    const pot = new Map<string, number>([[seed, 0]]);
    const order: string[] = [seed];
    visited.add(seed);
    let hasGround = false;
    for (let head = 0; head < order.length; head++) {
      const id = order[head];
      if (id === GROUND) continue;
      for (const constraint of index.get(id) ?? []) {
        let other: string;
        let offset: number;
        if (constraint.kind === "horizontal" || constraint.kind === "vertical") {
          other = GROUND;
          offset = constraint.kind === "horizontal" ? 0 : 1;
          hasGround = true;
        } else {
          other = constraint.entities[0] === id ? constraint.entities[1] : constraint.entities[0];
          offset = constraint.kind === "parallel" ? 0 : 1;
        }
        const expected = (pot.get(id)! + offset) % 2;
        const known = pot.get(other);
        if (known === undefined) {
          pot.set(other, expected);
          order.push(other);
          if (other !== GROUND) visited.add(other);
        } else if (known !== expected) {
          return { ok: false, cause: "conflict", error: `拘束が矛盾しています(${lineName(id)} の${kindsOf(index.get(id) ?? [])}。同じ線が、横と縦の両方を向くことになります)` };
        }
      }
    }
    const lines = order.filter((id) => id !== GROUND);

    // 基準の向き r を決める
    let base: Vector | null = null;
    if (hasGround) {
      base = pot.get(GROUND) === 0 ? { x: 1, y: 0 } : { x: 0, y: 1 };
    } else {
      let from: string | null = null;
      for (const id of lines) {
        if (!fixed.has(id)) continue;
        const line = lineOf(id);
        const d = line === null ? null : unit(line);
        if (d === null) continue;
        const r = baseOf(d, pot.get(id)!);
        if (base === null) {
          base = r;
          from = id;
        } else if (!aligned(base, r)) {
          return { ok: false, cause: "fixed", error: `拘束を満たせません: ${lineName(from!)} と ${lineName(id)} の向きが、拘束(${kindsOf(index.get(id) ?? [])})と食い違います` };
        }
      }
      if (base === null) {
        for (const id of [...lines.filter((id) => movedEnd.has(id)), ...lines]) {
          const line = lineOf(id);
          const d = line === null ? null : unit(line);
          if (d === null) continue;
          base = baseOf(d, pot.get(id)!);
          break;
        }
      }
    }
    if (base === null) continue;

    // 向きが合わない線を直す
    for (const id of lines) {
      const line = lineOf(id);
      if (line === null) continue;
      const d = unit(line);
      // 長さ 0 の線は向きを持たず、拘束を満たしているか決められない
      if (d === null) return { ok: false, cause: "zeroLength", error: `${lineName(id)} の長さが 0 になるため、${kindsOf(index.get(id) ?? [])}の拘束を保てません` };
      const u = pot.get(id) === 0 ? base : perp(base);
      if (aligned(d, u)) continue;
      if (fixed.has(id)) {
        return { ok: false, cause: "fixed", error: `${lineName(id)} の向きは変えられないため、${kindsOf(index.get(id) ?? [])}の拘束を満たせません` };
      }
      const end = movedEnd.get(id);
      if (end !== undefined) {
        const kept = end === "start" ? line.start : line.end;
        const other = end === "start" ? line.end : line.start;
        const t = (other.x - kept.x) * u.x + (other.y - kept.y) * u.y;
        const moved: Point2D = { x: kept.x + t * u.x, y: kept.y + t * u.y };
        if (!(Math.abs(t) > 0)) return { ok: false, cause: "zeroLength", error: `${lineName(id)} の長さが 0 になるため、${kindsOf(index.get(id) ?? [])}の拘束を保てません` };
        result.push(end === "start" ? { ...line, end: moved } : { ...line, start: moved });
        continue;
      }
      const length = Math.hypot(line.end.x - line.start.x, line.end.y - line.start.y);
      const sign = d.x * u.x + d.y * u.y >= 0 ? 1 : -1;
      result.push({ ...line, end: { x: line.start.x + sign * length * u.x, y: line.start.y + sign * length * u.y } });
    }
  }
  return { ok: true, lines: result };
}

/**
 * 図面の線が、いまの形のまま拘束を満たしているか(ファイルを読むときの確かめ)。どの線も動かさずに確かめる。
 * 満たしていれば null、満たしていなければ理由(矛盾・向きの食い違い・長さ 0)
 */
export function constraintsGeometryProblem(constraints: readonly CadConstraint[], lookup: (id: string) => CadEntity | undefined): string | null {
  if (constraints.length === 0) return null;
  const ids = [...constraintIndexOf(constraints).keys()];
  const solved = solveConstraints({ constraints, lookup, seeds: ids, fixed: new Set(ids) });
  return solved.ok ? null : solved.error;
}
