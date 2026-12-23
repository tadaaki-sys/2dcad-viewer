// 拘束(要件 35)を、いまの図形が満たしているかを確かめる。図形は動かさない(解き方 constraintSolve.ts とは別に持つ)。
// ファイルを読むとき・拘束を直したあとの最後の確かめに使う。
import type { CadConstraint, CadEntity, CadLine, Point2D } from "../../types/cad";
import { CONSTRAINT_KIND_LABELS, constraintPointAt } from "./constraints";
import { drivingSpecOf, measureDriving, normalizeHalfTurn } from "./drivingDimension";

/** 解くときに、向きが合っているとみなすずれ(単位ベクトルの外積。ラジアンとほぼ同じ) */
export const DIRECTION_TOLERANCE = 1e-9;
/** 確かめるときの向きのずれ。解いたあとの線どうし(それぞれ DIRECTION_TOLERANCE までずれてよい)を比べるため、少し広い */
export const CHECK_DIRECTION_TOLERANCE = 1e-8;

/**
 * 位置の許すずれ: 浮動小数の丸め(座標の大きさの数ケタ下)だけを許す。ただし 1e-8 より小さくしない。
 * 原点から遠い図形でも、ずれが図面の上で見えるほど大きくならないよう、比例の係数は小さく(1e9 の座標で 1e-4)
 */
export function positionTolerance(values: readonly number[]): number {
  let scale = 0;
  for (const value of values) if (Number.isFinite(value)) scale = Math.max(scale, Math.abs(value));
  return Math.max(1e-8, 1e-13 * scale);
}

type Vector = { x: number; y: number };

export function lineUnit(line: CadLine): Vector | null {
  const dx = line.end.x - line.start.x;
  const dy = line.end.y - line.start.y;
  const length = Math.hypot(dx, dy);
  if (!(length > 0) || !Number.isFinite(length)) return null;
  // 実際上 0 の長さ(座標に比べて小さすぎる)も、向きが無いとみなす
  if (length <= positionTolerance([line.start.x, line.start.y, line.end.x, line.end.y])) return null;
  return { x: dx / length, y: dy / length };
}

const cross = (a: Vector, b: Vector): number => a.x * b.y - a.y * b.x;
const isCircular = (entity: CadEntity): entity is Extract<CadEntity, { type: "CIRCLE" | "ARC" }> => entity.type === "CIRCLE" || entity.type === "ARC";

export function entityName(entity: CadEntity): string {
  return `${entity.type === "LINE" ? "線" : entity.type === "CIRCLE" ? "円" : entity.type === "ARC" ? "円弧" : entity.type === "DIMENSION" ? "寸法" : "図形"} ${entity.id}`;
}

/** 線と円の接し方: 円の中心が、線の向きの左なら正(線からの符号付きの距離)。線の長さが 0 なら null */
export function signedDistance(line: CadLine, point: Point2D): number | null {
  const u = lineUnit(line);
  return u === null ? null : cross(u, { x: point.x - line.start.x, y: point.y - line.start.y });
}

/** 円どうしが接するときの、中心の距離(外側 = 半径の和、内側 = 半径の差) */
export function tangentDistance(r1: number, r2: number, side: 1 | -1): number {
  return side === 1 ? r1 + r2 : Math.abs(r1 - r2);
}

/**
 * 1 つの拘束を満たしているか。満たしていれば null、満たしていなければ理由。
 * 図形が無い・種類が合わない・長さ 0 の線・半径 0 以下の円も「満たしていない」(確かめられないものを、通さない)
 */
export function constraintProblem(constraint: CadConstraint, lookup: (id: string) => CadEntity | undefined): string | null {
  const label = CONSTRAINT_KIND_LABELS[constraint.kind];
  const entities: CadEntity[] = [];
  for (const id of constraint.entities) {
    const entity = lookup(id);
    if (entity === undefined) return `拘束 ${constraint.id}(${label})の図形 ${id} が、図面にありません`;
    entities.push(entity);
  }
  const names = entities.map(entityName).join(" と ");
  const unsatisfied = `拘束 ${constraint.id}(${label})を満たしていません(${names})`;
  for (const entity of entities) {
    if (entity.type === "LINE" && lineUnit(entity) === null) return `${entityName(entity)} の長さが 0 のため、拘束 ${constraint.id}(${label})を満たせません`;
    if (isCircular(entity) && !(entity.radius > 0 && Number.isFinite(entity.radius))) return `${entityName(entity)} の半径が正しくないため、拘束 ${constraint.id}(${label})を満たせません`;
  }
  switch (constraint.kind) {
    case "horizontal":
    case "vertical":
    case "parallel":
    case "perpendicular": {
      if (!entities.every((entity) => entity.type === "LINE")) return `拘束 ${constraint.id}(${label})は、線にだけ付けられます`;
      const units = entities.map((entity) => lineUnit(entity as CadLine)!);
      const reference = constraint.kind === "horizontal" ? { x: 1, y: 0 } : constraint.kind === "vertical" ? { x: 0, y: 1 } : units[1];
      const value = constraint.kind === "perpendicular" ? units[0].x * reference.x + units[0].y * reference.y : cross(units[0], reference);
      return Math.abs(value) <= CHECK_DIRECTION_TOLERANCE ? null : unsatisfied;
    }
    case "concentric": {
      const [a, b] = entities;
      if (!isCircular(a) || !isCircular(b)) return `拘束 ${constraint.id}(${label})は、円・円弧にだけ付けられます`;
      const tolerance = positionTolerance([a.center.x, a.center.y, b.center.x, b.center.y]);
      return Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y) <= tolerance ? null : unsatisfied;
    }
    case "tangent": {
      const side = constraint.side;
      if (side !== 1 && side !== -1) return `拘束 ${constraint.id}(${label})の接し方が正しくありません`;
      const [a, b] = entities;
      if (isCircular(a) && isCircular(b)) {
        const tolerance = positionTolerance([a.center.x, a.center.y, b.center.x, b.center.y, a.radius, b.radius]);
        // 同じ半径の円の「内側で接する」は、2 つの円が重なるだけで、接するとは言えない(付けるときと同じく、通さない)
        if (side === -1 && Math.abs(a.radius - b.radius) <= tolerance) return `${entityName(a)} と ${entityName(b)} が同じ半径になるため、内側で接する拘束 ${constraint.id} を保てません`;
        const distance = Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y);
        return Math.abs(distance - tangentDistance(a.radius, b.radius, side)) <= tolerance ? null : unsatisfied;
      }
      const line = a.type === "LINE" ? a : b.type === "LINE" ? b : null;
      const circle = isCircular(a) ? a : isCircular(b) ? b : null;
      if (line === null || circle === null) return `拘束 ${constraint.id}(${label})は、線と円・円弧、または円・円弧どうしに付けられます`;
      const tolerance = positionTolerance([line.start.x, line.start.y, line.end.x, line.end.y, circle.center.x, circle.center.y, circle.radius]);
      const distance = signedDistance(line, circle.center)!;
      return Math.abs(distance - side * circle.radius) <= tolerance ? null : unsatisfied;
    }
    case "coincident": {
      const points = constraint.points;
      if (points === undefined || points.length !== 2) return `拘束 ${constraint.id}(${label})の点の指定が正しくありません`;
      const p = constraintPointAt(entities[0], points[0]);
      const q = constraintPointAt(entities[1], points[1]);
      if (p === null || q === null) return `拘束 ${constraint.id}(${label})の点が、図形にありません`;
      const tolerance = positionTolerance([p.x, p.y, q.x, q.y]);
      return Math.hypot(p.x - q.x, p.y - q.y) <= tolerance ? null : unsatisfied;
    }
    case "dimension": {
      const spec = drivingSpecOf(constraint, lookup);
      if (typeof spec === "string") return `拘束 ${constraint.id}(${label}): ${spec}`;
      const value = constraint.value;
      if (value === undefined || !Number.isFinite(value)) return `拘束 ${constraint.id}(${label})の値が正しくありません`;
      const measured = measureDriving(spec, constraint.side);
      if (measured === null) return `拘束 ${constraint.id}(${label})の寸法を測れません(${names})`;
      if (spec.kind === "angle") {
        // 180° の違いは同じ向き(0° と 180° の近くでも、ずれを正しく測る)
        const diff = normalizeHalfTurn(measured - value);
        return Math.min(diff, Math.PI - diff) <= CHECK_DIRECTION_TOLERANCE ? null : unsatisfied;
      }
      const coordinates =
        spec.kind === "distance" ? [spec.p1.at.x, spec.p1.at.y, spec.p2.at.x, spec.p2.at.y, value] : [spec.figure.center.x, spec.figure.center.y, spec.figure.radius, value];
      return Math.abs(measured - value) <= positionTolerance(coordinates) ? null : unsatisfied;
    }
  }
}

/** 表のすべての拘束を満たしているか(最初に見つかった理由。満たしていれば null) */
export function constraintsUnsatisfied(constraints: readonly CadConstraint[], lookup: (id: string) => CadEntity | undefined): string | null {
  for (const constraint of constraints) {
    const problem = constraintProblem(constraint, lookup);
    if (problem !== null) return problem;
  }
  return null;
}
