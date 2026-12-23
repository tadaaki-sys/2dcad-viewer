// 拘束(Phase 34〜36)を満たすように、図形を直す。画面にも保存先にも依存しない。
//
// 水平・垂直・平行・直交と、角度の駆動寸法(Phase 36)は、どれも線の向き(180° の違いは同じ向き)の決まり。拘束でつながった線のまとまりでは、
// 線ごとの向きは「基準の向き r」を、つながり方で決まる角(平行 0°・直交 90°・角度の駆動寸法はその角)だけ回した向き。
// 角度の駆動寸法の相手の線は、寸法の弧の側へ回す(線を逆向きにしない)。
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
import { constraintProblem, DIRECTION_TOLERANCE, entityName, lineUnit, signedDistance, tangentDistance } from "./constraintCheck";
import { CONSTRAINT_KIND_LABELS, constraintIndexOf, constraintPointAt, DIRECTION_KINDS } from "./constraints";
import { angularRaysOf, drivingSpecOf, isAngularDriving, normalizeHalfTurn, rotateVector } from "./drivingDimension";
import type { DrivingPoint } from "./drivingDimension";

export { DIRECTION_TOLERANCE };

type Vector = { x: number; y: number };

/** 向きの拘束だけを解く(第 1 段)ときの入力。constraints は向きの拘束だけ */
export type DirectionInput = {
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

/** cause: conflict = 拘束どうしが矛盾・fixed = 動かせない図形が合わない・zeroLength = 長さ 0 の線がある・unsolved = 繰り返しても満たせない */
export type SolveFailure = { ok: false; error: string; cause: "conflict" | "fixed" | "zeroLength" | "unsolved" };
export type DirectionResult =
  /** lines = 向きを直した線(直す線が無ければ空) */
  | { ok: true; lines: CadLine[] }
  | SolveFailure;

const GROUND = "\u0000ground";

const unit = lineUnit;

const cross = (a: Vector, b: Vector): number => a.x * b.y - a.y * b.x;
const aligned = (a: Vector, b: Vector): boolean => Math.abs(cross(a, b)) <= DIRECTION_TOLERANCE;
/** 2 つの向きの角([0, π))が同じか */
const sameTurn = (a: number, b: number): boolean => {
  const diff = normalizeHalfTurn(a - b);
  return Math.min(diff, Math.PI - diff) <= DIRECTION_TOLERANCE;
};

function lineName(id: string): string {
  return `線 ${id}`;
}

/** 線についた拘束の説明(「水平・平行」など)。知らせの文に使う */
function kindsOf(constraints: readonly CadConstraint[]): string {
  return [...new Set(constraints.map((constraint) => CONSTRAINT_KIND_LABELS[constraint.kind]))].join("・");
}

/** 向きの拘束のつながり: 相手の線(または地面)の向き = 自分の向きを offset 回した向き(180° の違いは同じ) */
type DirectionEdge = {
  other: string;
  offset: number;
  /** 角度の駆動寸法: 自分の(直したあとの)向きから、相手の線の、寸法の弧の側の向き(線を逆向きに回さないため) */
  orient?: (from: Vector) => Vector;
};

/** 向きの拘束か(水平・垂直・平行・直交と、角度の駆動寸法) */
export function isDirectionalConstraint(constraint: CadConstraint, lookup: (id: string) => CadEntity | undefined): boolean {
  return DIRECTION_KINDS.has(constraint.kind) || isAngularDriving(constraint, lookup);
}

/**
 * 起点の線を含むまとまりの、向きの拘束(第 1 段と、角度の駆動寸法)を満たすように、線の向きを直す。
 * 拘束どうしが矛盾する(例: 同じ線に水平と垂直)・向きを変えてはいけない線どうしが食い違う、ときは満たせない。
 * 向きの拘束だけを使う(位置の拘束が混ざっていても、ここでは見ない)
 */
export function solveDirections(input: DirectionInput): DirectionResult {
  const fixed = input.fixed ?? new Set<string>();
  const movedEnd = input.movedEnd ?? new Map<string, "start" | "end">();
  const lineOf = (id: string): CadLine | null => {
    const entity = input.lookup(id);
    return entity !== undefined && entity.type === "LINE" ? entity : null;
  };

  // つながり(線 → 相手の線・地面)と、線ごとの拘束(知らせの文)
  const edges = new Map<string, DirectionEdge[]>();
  const constraintsOf = new Map<string, CadConstraint[]>();
  const link = (from: string, edge: DirectionEdge, constraint: CadConstraint) => {
    const list = edges.get(from);
    if (list === undefined) edges.set(from, [edge]);
    else list.push(edge);
    const mine = constraintsOf.get(from);
    if (mine === undefined) constraintsOf.set(from, [constraint]);
    else if (!mine.includes(constraint)) mine.push(constraint);
  };
  for (const constraint of input.constraints) {
    if (constraint.kind === "horizontal" || constraint.kind === "vertical") {
      link(constraint.entities[0], { other: GROUND, offset: constraint.kind === "horizontal" ? 0 : Math.PI / 2 }, constraint);
    } else if (constraint.kind === "parallel" || constraint.kind === "perpendicular") {
      const offset = constraint.kind === "parallel" ? 0 : Math.PI / 2;
      const [a, b] = constraint.entities;
      link(a, { other: b, offset }, constraint);
      link(b, { other: a, offset }, constraint);
    } else if (isAngularDriving(constraint, input.lookup)) {
      const spec = drivingSpecOf(constraint, input.lookup);
      const side = constraint.side;
      const value = constraint.value;
      if (typeof spec === "string" || spec.kind !== "angle" || side === undefined || value === undefined) continue;
      const line1 = spec.line1.id;
      const line2 = spec.line2.id;
      const turn = side * value;
      // 寸法の腕の向き(線と同じか逆か)。値を変えたとき、2 本目の線を、寸法の弧の側へ回す
      const rays = angularRaysOf(spec.dimension, spec.line1, spec.line2);
      const toSecond = rays === null ? undefined : (from: Vector): Vector => {
        const b = rotateVector({ x: rays[0] * from.x, y: rays[0] * from.y }, turn);
        return { x: rays[1] * b.x, y: rays[1] * b.y };
      };
      const toFirst = rays === null ? undefined : (from: Vector): Vector => {
        const a = rotateVector({ x: rays[1] * from.x, y: rays[1] * from.y }, -turn);
        return { x: rays[0] * a.x, y: rays[0] * a.y };
      };
      link(line1, { other: line2, offset: turn, orient: toSecond }, constraint);
      link(line2, { other: line1, offset: -turn, orient: toFirst }, constraint);
    }
  }

  const visited = new Set<string>();
  const result: CadLine[] = [];

  for (const seed of input.seeds) {
    if (visited.has(seed) || !edges.has(seed)) continue;
    // まとまりを集め、線ごとの向きの角 pot(基準の向き r から回した角、[0, π))を決める。地面は、pot の向きが横
    const pot = new Map<string, number>([[seed, 0]]);
    const parent = new Map<string, { from: string; edge: DirectionEdge }>();
    const order: string[] = [seed];
    visited.add(seed);
    let hasGround = false;
    for (let head = 0; head < order.length; head++) {
      const id = order[head];
      if (id === GROUND) continue;
      for (const edge of edges.get(id) ?? []) {
        const other = edge.other;
        if (other === GROUND) hasGround = true;
        const expected = normalizeHalfTurn(pot.get(id)! + edge.offset);
        const known = pot.get(other);
        if (known === undefined) {
          pot.set(other, expected);
          order.push(other);
          parent.set(other, { from: id, edge });
          if (other !== GROUND) visited.add(other);
        } else if (!sameTurn(known, expected)) {
          const diff = normalizeHalfTurn(known - expected);
          const quarter = Math.abs(Math.min(diff, Math.PI - diff) - Math.PI / 2) <= DIRECTION_TOLERANCE;
          const what = quarter ? "同じ線が、横と縦の両方を向くことになります" : "同じ線が、2 つの違う向きを向くことになります";
          return { ok: false, cause: "conflict", error: `拘束が矛盾しています(${lineName(id)} の${kindsOf(constraintsOf.get(id) ?? [])}。${what})` };
        }
      }
    }
    const lines = order.filter((id) => id !== GROUND);

    // 基準の向き r を決める
    let base: Vector | null = null;
    if (hasGround) {
      base = rotateVector({ x: 1, y: 0 }, -pot.get(GROUND)!);
    } else {
      let from: string | null = null;
      for (const id of lines) {
        if (!fixed.has(id)) continue;
        const line = lineOf(id);
        const d = line === null ? null : unit(line);
        if (d === null) continue;
        const r = rotateVector(d, -pot.get(id)!);
        if (base === null) {
          base = r;
          from = id;
        } else if (!aligned(base, r)) {
          return { ok: false, cause: "fixed", error: `拘束を満たせません: ${lineName(from!)} と ${lineName(id)} の向きが、拘束(${kindsOf(constraintsOf.get(id) ?? [])})と食い違います` };
        }
      }
      if (base === null) {
        for (const id of [...lines.filter((id) => movedEnd.has(id)), ...lines]) {
          const line = lineOf(id);
          const d = line === null ? null : unit(line);
          if (d === null) continue;
          base = rotateVector(d, -pot.get(id)!);
          break;
        }
      }
    }
    if (base === null) continue;

    // 向きが合わない線を直す(つながった順。角度の駆動寸法の相手は、直したあとの向きから、回す側を決める)
    const finalDirection = new Map<string, Vector>();
    for (const id of lines) {
      const line = lineOf(id);
      if (line === null) continue;
      const d = unit(line);
      // 長さ 0 の線は向きを持たず、拘束を満たしているか決められない
      if (d === null) return { ok: false, cause: "zeroLength", error: `${lineName(id)} の長さが 0 になるため、${kindsOf(constraintsOf.get(id) ?? [])}の拘束を保てません` };
      const u = rotateVector(base, pot.get(id)!);
      if (aligned(d, u)) {
        finalDirection.set(id, d);
        continue;
      }
      if (fixed.has(id)) {
        return { ok: false, cause: "fixed", error: `${lineName(id)} の向きは変えられないため、${kindsOf(constraintsOf.get(id) ?? [])}の拘束を満たせません` };
      }
      const end = movedEnd.get(id);
      if (end !== undefined) {
        const kept = end === "start" ? line.start : line.end;
        const other = end === "start" ? line.end : line.start;
        const t = (other.x - kept.x) * u.x + (other.y - kept.y) * u.y;
        const moved: Point2D = { x: kept.x + t * u.x, y: kept.y + t * u.y };
        if (!(Math.abs(t) > 0)) return { ok: false, cause: "zeroLength", error: `${lineName(id)} の長さが 0 になるため、${kindsOf(constraintsOf.get(id) ?? [])}の拘束を保てません` };
        const next = end === "start" ? { ...line, end: moved } : { ...line, start: moved };
        result.push(next);
        finalDirection.set(id, unit(next) ?? u);
        continue;
      }
      const via = parent.get(id);
      const fromDirection = via === undefined ? undefined : finalDirection.get(via.from);
      const preferred = via?.edge.orient !== undefined && fromDirection !== undefined ? via.edge.orient(fromDirection) : d;
      const length = Math.hypot(line.end.x - line.start.x, line.end.y - line.start.y);
      const sign = preferred.x * u.x + preferred.y * u.y >= 0 ? 1 : -1;
      result.push({ ...line, end: { x: line.start.x + sign * length * u.x, y: line.start.y + sign * length * u.y } });
      finalDirection.set(id, { x: sign * u.x, y: sign * u.y });
    }
  }
  return { ok: true, lines: result };
}


// ───────────── 位置の拘束(第 2 段: 同心・接線・一致)と、向きの拘束をあわせて解く ─────────────
//
// 編集した図形を起点に、拘束でつながった図形のまとまりを集め、次を 1 サイクルとして繰り返す(数値の連立方程式は解かない)。
//  1. 位置の拘束を、決まった順(起点からの近さ・ID)に見て、満たしていなければ相手を直す
//     - 同心: 相手の円・円弧を平行移動して、中心を合わせる
//     - 接線: 相手を、線の法線の向き(円どうしなら中心を結ぶ向き)へ平行移動する(半径は変えない。接し方は付けたときのまま)
//     - 一致: 相手の点が線の端なら、その端だけを動かす(線が伸び縮みする)。円・円弧なら、まるごと平行移動する
//     どちらを動かすか: 動かせる方(動かさない図形・編集で動かした線の端は動かさない)。両方動かせるなら、このサイクルで
//     まだ置いていない方、起点から遠い方、2 つ目の図形、の順
//  2. 向きの拘束を解く(solveDirections)。編集で動かした線の端と、このサイクルで一致のために置いた線の端は、保つ
//  3. すべての拘束を確かめる(constraintCheck.ts)。満たしていれば終わり
// 50 サイクル(または、直した回数が上限)を超える・1 サイクルで何も変わらないのに満たしていない、ときは満たせない(断る)。
// これは「解が無い」証明ではない(このやり方では見つけられなかった)。

/** サイクルの上限 */
export const MAX_SOLVE_CYCLES = 50;

export type SolveInput = {
  constraints: readonly CadConstraint[];
  /** いまの図形(ID から) */
  lookup: (id: string) => CadEntity | undefined;
  /** このまとまりを解く起点の図形 */
  seeds: Iterable<string>;
  /** 動かさない図形(位置も形も。両端とも動かした線・行列で動かした線・編集した円や円弧・ロックされたレイヤーの図形・付けた拘束の 1 つ目) */
  fixed?: ReadonlySet<string>;
  /** 片方の端だけを動かした線(動かした端。その位置を保つ) */
  movedEnd?: ReadonlyMap<string, "start" | "end">;
};

export type SolveResult =
  /** entities = 直した図形(直す図形が無ければ空) */
  | { ok: true; entities: CadEntity[] }
  | SolveFailure;

type Circular = Extract<CadEntity, { type: "CIRCLE" | "ARC" }>;
const isCircular = (entity: CadEntity): entity is Circular => entity.type === "CIRCLE" || entity.type === "ARC";

function translated<T extends CadEntity>(entity: T, dx: number, dy: number): T {
  if (entity.type === "LINE") return { ...entity, start: { x: entity.start.x + dx, y: entity.start.y + dy }, end: { x: entity.end.x + dx, y: entity.end.y + dy } };
  if (isCircular(entity)) return { ...entity, center: { x: entity.center.x + dx, y: entity.center.y + dy } };
  return entity;
}

/** 拘束でつながった図形と拘束を解く(向きの拘束だけなら、solveDirections と同じ結果) */
export function solveConstraints(input: SolveInput): SolveResult {
  const index = constraintIndexOf(input.constraints);
  const fixed = input.fixed ?? new Set<string>();
  const movedEnd = input.movedEnd ?? new Map<string, "start" | "end">();

  // 起点からのまとまり(起点からの近さ = 拘束をたどった数)
  const distance = new Map<string, number>();
  const members: CadConstraint[] = [];
  const seen = new Set<CadConstraint>();
  const queue: string[] = [];
  for (const seed of input.seeds) {
    if (distance.has(seed) || !index.has(seed)) continue;
    distance.set(seed, 0);
    queue.push(seed);
  }
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head];
    for (const constraint of index.get(id) ?? []) {
      if (!seen.has(constraint)) {
        seen.add(constraint);
        members.push(constraint);
      }
      for (const other of constraint.entities) {
        if (distance.has(other)) continue;
        distance.set(other, distance.get(id)! + 1);
        queue.push(other);
      }
    }
  }
  const directional = members.filter((constraint) => isDirectionalConstraint(constraint, input.lookup));
  // 所属は Set で調べる(拘束の多いまとまりでも、比べる回数が拘束の数の 2 乗にならないように)
  const directionalSet = new Set(directional);
  const positional = members.filter((constraint) => !directionalSet.has(constraint));

  // 位置の拘束が無ければ、向きだけを一度で解く(Phase 34 と同じ)
  if (positional.length === 0) {
    const solved = solveDirections({ constraints: directional, lookup: input.lookup, seeds: queue, fixed, movedEnd });
    if (!solved.ok) return solved;
    // 最後の確かめ(基準の向きを決められない = どの線も長さ 0、などを通さない)。
    // 図形が無い拘束は、第 1 段と同じく、ここでは触れない(図面からの外しは、編集の側で行う)
    const changed = new Map(solved.lines.map((line) => [line.id, line]));
    const after = (id: string): CadEntity | undefined => changed.get(id) ?? input.lookup(id);
    for (const constraint of directional) {
      if (constraint.entities.some((id) => after(id) === undefined)) continue;
      const problem = constraintProblem(constraint, after);
      if (problem !== null) return { ok: false, cause: problem.includes("長さが 0") ? "zeroLength" : "unsolved", error: problem };
    }
    return { ok: true, entities: solved.lines };
  }

  const working = new Map<string, CadEntity>();
  const lookup = (id: string): CadEntity | undefined => working.get(id) ?? input.lookup(id);
  const idNumber = (constraint: CadConstraint) => Number(constraint.id.slice(1)) || 0;
  const near = (constraint: CadConstraint) => Math.min(...constraint.entities.map((id) => distance.get(id) ?? Infinity));
  positional.sort((a, b) => near(a) - near(b) || idNumber(a) - idNumber(b));
  const maxMoves = Math.max(100, 50 * members.length);
  let moves = 0;

  for (let cycle = 1; cycle <= MAX_SOLVE_CYCLES; cycle++) {
    let changed = false;
    // このサイクルで、一致のために置いた線の端
    const placed = new Map<string, Set<"start" | "end">>();
    const place = (id: string, end: "start" | "end") => {
      const set = placed.get(id);
      if (set === undefined) placed.set(id, new Set([end]));
      else set.add(end);
    };
    const update = (entity: CadEntity) => {
      working.set(entity.id, entity);
      changed = true;
      moves++;
    };

    for (const constraint of positional) {
      if (constraintProblem(constraint, lookup) === null) continue;
      const fixedResult = fixPositional(constraint, lookup, { fixed, movedEnd, placed, distance, place, update });
      if (fixedResult !== null) return fixedResult;
      if (moves > maxMoves) return unsolved(constraint, moves);
    }

    if (directional.length > 0) {
      const held = (id: string): Set<"start" | "end"> => {
        const set = new Set(placed.get(id) ?? []);
        const end = movedEnd.get(id);
        if (end !== undefined) set.add(end);
        return set;
      };
      const lineIds = new Set(directional.flatMap((constraint) => constraint.entities));
      const fixedLines = new Set<string>();
      const keptEnds = new Map<string, "start" | "end">();
      for (const id of lineIds) {
        if (fixed.has(id)) {
          fixedLines.add(id);
          continue;
        }
        const ends = held(id);
        if (ends.size === 2) fixedLines.add(id);
        else if (ends.size === 1) keptEnds.set(id, [...ends][0]);
      }
      const solved = solveDirections({ constraints: directional, lookup, seeds: lineIds, fixed: fixedLines, movedEnd: keptEnds });
      if (!solved.ok) return solved;
      for (const line of solved.lines) update(line);
      if (moves > maxMoves) return unsolved(directional[0], moves);
    }

    if (members.every((constraint) => constraintProblem(constraint, lookup) === null)) {
      const result: CadEntity[] = [];
      for (const [id, entity] of working) if (entity !== input.lookup(id)) result.push(entity);
      return { ok: true, entities: result };
    }
    if (!changed) {
      const stuck = members.find((constraint) => constraintProblem(constraint, lookup) !== null)!;
      return { ok: false, cause: "unsolved", error: `拘束を満たす形が見つかりませんでした(拘束 ${stuck.id}(${CONSTRAINT_KIND_LABELS[stuck.kind]})を満たすように直せません)` };
    }
  }
  const stuck = members.find((constraint) => constraintProblem(constraint, lookup) !== null) ?? members[0];
  return unsolved(stuck, moves);
}

function unsolved(constraint: CadConstraint, moves: number): SolveFailure {
  return { ok: false, cause: "unsolved", error: `拘束を満たす形が見つかりませんでした(${moves} 回直しても、拘束 ${constraint.id}(${CONSTRAINT_KIND_LABELS[constraint.kind]})が満たせません)` };
}

type FixContext = {
  fixed: ReadonlySet<string>;
  movedEnd: ReadonlyMap<string, "start" | "end">;
  placed: ReadonlyMap<string, ReadonlySet<"start" | "end">>;
  distance: ReadonlyMap<string, number>;
  place: (id: string, end: "start" | "end") => void;
  update: (entity: CadEntity) => void;
};

/** 位置の拘束を 1 つ、相手を動かして満たす。満たせない(どちらも動かせない・向きが決まらない)ときは理由 */
function fixPositional(constraint: CadConstraint, lookup: (id: string) => CadEntity | undefined, context: FixContext): SolveFailure | null {
  const label = CONSTRAINT_KIND_LABELS[constraint.kind];
  const entities = constraint.entities.map((id) => lookup(id));
  if (entities.some((entity) => entity === undefined)) return null;
  const [a, b] = entities as CadEntity[];
  const points = constraint.points;

  /** 動かせるか: 動かさない図形でない。線の端を動かすなら、その端が編集で動かした端でない。線をまるごと動かすなら、どちらの端も編集で動かしていない */
  const movable = (entity: CadEntity, end: "start" | "end" | "whole"): boolean => {
    if (context.fixed.has(entity.id)) return false;
    if (entity.type !== "LINE") return true;
    const moved = context.movedEnd.get(entity.id);
    return end === "whole" ? moved === undefined : moved !== end;
  };
  const wasPlaced = (entity: CadEntity, end: "start" | "end" | "whole"): boolean => {
    const set = context.placed.get(entity.id);
    if (set === undefined) return false;
    return end === "whole" ? set.size > 0 : set.has(end);
  };
  /** どちらを動かすか(0 = a、1 = b)。どちらも動かせなければ null */
  const choose = (endA: "start" | "end" | "whole", endB: "start" | "end" | "whole"): 0 | 1 | null => {
    const canA = movable(a, endA);
    const canB = movable(b, endB);
    if (!canA && !canB) return null;
    if (canA !== canB) return canA ? 0 : 1;
    const placedA = wasPlaced(a, endA);
    const placedB = wasPlaced(b, endB);
    if (placedA !== placedB) return placedA ? 1 : 0;
    const da = context.distance.get(a.id) ?? 0;
    const db = context.distance.get(b.id) ?? 0;
    if (da !== db) return da > db ? 0 : 1;
    return 1;
  };
  const neither = (): SolveFailure => ({ ok: false, cause: "fixed", error: `${entityName(a)} と ${entityName(b)} は、どちらも動かせないため、${label}の拘束(${constraint.id})を満たせません` });

  switch (constraint.kind) {
    case "concentric": {
      if (!isCircular(a) || !isCircular(b)) return null;
      const who = choose("whole", "whole");
      if (who === null) return neither();
      const [mover, target] = who === 0 ? [a, b] : [b, a];
      context.update(translated(mover, target.center.x - mover.center.x, target.center.y - mover.center.y));
      return null;
    }
    case "tangent": {
      const side = constraint.side;
      if (side !== 1 && side !== -1) return null;
      if (isCircular(a) && isCircular(b)) {
        const who = choose("whole", "whole");
        if (who === null) return neither();
        const [mover, target] = who === 0 ? [a, b] : [b, a];
        const dx = mover.center.x - target.center.x;
        const dy = mover.center.y - target.center.y;
        const d = Math.hypot(dx, dy);
        const want = tangentDistance(a.radius, b.radius, side);
        if (side === -1 && a.radius === b.radius) {
          return { ok: false, cause: "unsolved", error: `${entityName(a)} と ${entityName(b)} が同じ半径になるため、内側で接する拘束(${constraint.id})を保てません` };
        }
        if (!(d > 0)) {
          return { ok: false, cause: "unsolved", error: `${entityName(a)} と ${entityName(b)} の中心が重なっているため、接する向きが決まりません(拘束 ${constraint.id})` };
        }
        context.update(translated(mover, target.center.x + (dx / d) * want - mover.center.x, target.center.y + (dy / d) * want - mover.center.y));
        return null;
      }
      const line = a.type === "LINE" ? a : b.type === "LINE" ? b : null;
      const circle = isCircular(a) ? a : isCircular(b) ? b : null;
      if (line === null || circle === null) return null;
      const u = lineUnit(line);
      if (u === null) return { ok: false, cause: "zeroLength", error: `${entityName(line)} の長さが 0 のため、${label}の拘束(${constraint.id})を保てません` };
      const normal = { x: -u.y, y: u.x };
      const s = signedDistance(line, circle.center)!;
      const gap = side * circle.radius - s;
      const lineIsA = line === a;
      const who = choose(lineIsA ? "whole" : "whole", "whole");
      if (who === null) return neither();
      const moveLine = (who === 0) === lineIsA;
      if (moveLine) context.update(translated(line, -gap * normal.x, -gap * normal.y));
      else context.update(translated(circle, gap * normal.x, gap * normal.y));
      return null;
    }
    case "coincident": {
      if (points === undefined || points.length !== 2) return null;
      const p = constraintPointAt(a, points[0]);
      const q = constraintPointAt(b, points[1]);
      if (p === null || q === null) return null;
      const endOf = (entity: CadEntity, point: "start" | "end" | "center"): "start" | "end" | "whole" => (entity.type === "LINE" && point !== "center" ? point : "whole");
      const endA = endOf(a, points[0]);
      const endB = endOf(b, points[1]);
      const who = choose(endA, endB);
      if (who === null) return neither();
      const [mover, moverEnd, from, to] = who === 0 ? [a, endA, p, q] : [b, endB, q, p];
      if (mover.type === "LINE" && moverEnd !== "whole") {
        context.update(moverEnd === "start" ? { ...mover, start: { x: to.x, y: to.y } } : { ...mover, end: { x: to.x, y: to.y } });
        context.place(mover.id, moverEnd);
      } else {
        context.update(translated(mover, to.x - from.x, to.y - from.y));
      }
      return null;
    }
    case "dimension": {
      const spec = drivingSpecOf(constraint, lookup);
      const value = constraint.value;
      if (typeof spec === "string" || value === undefined) return null;
      if (spec.kind === "radius") {
        // 半径・直径: 円・円弧の半径を変える(中心と、円弧の角度は変えない)
        const figure = spec.figure;
        if (context.fixed.has(figure.id)) {
          return { ok: false, cause: "fixed", error: `${entityName(figure)} は動かせないため、寸法 ${spec.dimension.id} の値(拘束 ${constraint.id})を保てません` };
        }
        context.update({ ...figure, radius: spec.diameter ? value / 2 : value });
        return null;
      }
      if (spec.kind !== "distance") return null;
      // 長さ(水平・垂直・平行): どちらかの点を、測る向きに動かす。線の端なら、その端だけ(伸び縮み)。ほかは、図形をまるごと平行移動
      const p = spec.p1.at;
      const q = spec.p2.at;
      let direction: Vector;
      let gap: number;
      if (spec.aligned) {
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const d = Math.hypot(dx, dy);
        if (!(d > 0)) return { ok: false, cause: "unsolved", error: `寸法 ${spec.dimension.id} の 2 つの点が重なっているため、測る向きが決まりません(拘束 ${constraint.id})` };
        direction = { x: dx / d, y: dy / d };
        gap = value - d;
      } else {
        direction = { x: Math.cos(spec.rotation), y: Math.sin(spec.rotation) };
        const along = (q.x - p.x) * direction.x + (q.y - p.y) * direction.y;
        // 測る向きの、いまの側を保つ(重なっているときは、正の側)
        const sign = along < 0 ? -1 : 1;
        gap = sign * value - along;
      }
      const endOf = (point: DrivingPoint): "start" | "end" | "whole" => (point.entity.type === "LINE" && (point.anchor.kind === "start" || point.anchor.kind === "end") ? point.anchor.kind : "whole");
      const endA = endOf(spec.p1);
      const endB = endOf(spec.p2);
      const sameFigure = spec.p1.entity.id === spec.p2.entity.id;
      let who: 0 | 1 | null;
      if (sameFigure) {
        // 1 つの図形の 2 点(線の長さなど): 図形をまるごと動かしても変わらないので、端を動かす
        const canA = endA !== "whole" && movable(spec.p1.entity, endA);
        const canB = endB !== "whole" && movable(spec.p2.entity, endB);
        who = canB ? 1 : canA ? 0 : null;
        if (who === null) {
          return { ok: false, cause: "fixed", error: `${entityName(spec.p1.entity)} の端を動かせないため、寸法 ${spec.dimension.id} の値(拘束 ${constraint.id})を保てません` };
        }
      } else {
        const first = spec.p1.entity;
        const second = spec.p2.entity;
        const canA = movable(first, endA);
        const canB = movable(second, endB);
        if (!canA && !canB) {
          return { ok: false, cause: "fixed", error: `${entityName(first)} と ${entityName(second)} は、どちらも動かせないため、寸法 ${spec.dimension.id} の値(拘束 ${constraint.id})を保てません` };
        }
        if (canA !== canB) who = canA ? 0 : 1;
        else {
          const placedA = wasPlaced(first, endA);
          const placedB = wasPlaced(second, endB);
          if (placedA !== placedB) who = placedA ? 1 : 0;
          else {
            const da = context.distance.get(first.id) ?? 0;
            const db = context.distance.get(second.id) ?? 0;
            who = da !== db ? (da > db ? 0 : 1) : 1;
          }
        }
      }
      // 2 つ目の点を動かすなら +gap、1 つ目の点なら -gap(測る向きに)
      const [point, end, shift] = who === 1 ? [spec.p2, endB, gap] : [spec.p1, endA, -gap];
      const mover = lookup(point.entity.id)!;
      const dx = direction.x * shift;
      const dy = direction.y * shift;
      if (mover.type === "LINE" && end !== "whole") {
        const at = end === "start" ? mover.start : mover.end;
        const moved = { x: at.x + dx, y: at.y + dy };
        context.update(end === "start" ? { ...mover, start: moved } : { ...mover, end: moved });
        context.place(mover.id, end);
      } else {
        context.update(translated(mover, dx, dy));
      }
      return null;
    }
    default:
      return null;
  }
}
