// 駆動寸法(Phase 36。要件 35 の第 3 段: 寸法拘束)の決まり。画面にも保存先にも依存しない。
//
// 図形に関連付いた寸法(連動寸法。refs のある DIMENSION)の、測る値を保つ拘束。寸法そのものは、ふつうの寸法のまま
// (描き方・印刷・DXF は変わらない)。拘束は、寸法が関連付いた図形の位置・形を決める。
// - 水平・垂直(linear): p1・p2 の点の、寸法線の向き(rotation)の距離
// - 平行(aligned): p1・p2 の点の距離
// - 半径・直径: 円・円弧の半径(直径は 2 倍)
// - 角度: 2 本の線の間の角(寸法の弧の回る向き side を付けたときに決め、1 本目の線から side の向きへ value 回すと、2 本目の線の向き。180° の違いは同じ向き)
// 測る点は、寸法の refs から決める(寸法の p1・p2 は、追従で後から直るため、解くときには使わない)。
import { intersectionOfLines } from "../dimension/dimensionConstruct";
import { resolveAnchor } from "../dimension/dimensionRefs";
import type { CadConstraint, CadDimension, CadEntity, CadLine, DimensionAnchor, DimensionRefSlot, Point2D } from "../../types/cad";

type Circular = Extract<CadEntity, { type: "CIRCLE" | "ARC" }>;
export type DrivingPoint = { entity: CadEntity; anchor: DimensionAnchor; at: Point2D };

export type DrivingSpec =
  | { kind: "distance"; dimension: CadDimension; aligned: boolean; rotation: number; p1: DrivingPoint; p2: DrivingPoint }
  | { kind: "radius"; dimension: CadDimension; diameter: boolean; figure: Circular }
  | { kind: "angle"; dimension: CadDimension; line1: CadLine; line2: CadLine };

const isCircular = (entity: CadEntity): entity is Circular => entity.type === "CIRCLE" || entity.type === "ARC";

/** 寸法の種類ごとの、関連付いていなければならない参照(この順で、拘束の図形になる) */
const SLOTS_OF: Readonly<Record<CadDimension["kind"], readonly DimensionRefSlot[]>> = {
  linear: ["p1", "p2"],
  aligned: ["p1", "p2"],
  radius: ["figure"],
  diameter: ["figure"],
  angular: ["line1", "line2"],
};

/** 寸法の種類の名前(知らせの文) */
export const DIMENSION_KIND_NAMES: Readonly<Record<CadDimension["kind"], string>> = {
  linear: "長さ",
  aligned: "平行",
  radius: "半径",
  diameter: "直径",
  angular: "角度",
};

/**
 * 駆動寸法にできる寸法なら、拘束の図形の並び([寸法, 図形...])。できなければ理由。
 * lookup を渡すと、関連付いた図形が図面にあり、線・円・円弧であることも確かめる
 */
export function drivingEntitiesOf(dimension: CadDimension, lookup?: (id: string) => CadEntity | undefined): string[] | string {
  const refs = dimension.refs ?? [];
  if (refs.length === 0) return "図形に関連付いていない寸法です(端点・中心にスナップして描くか、DIMREASSOC で関連付けてください)";
  const ids: string[] = [dimension.id];
  for (const slot of SLOTS_OF[dimension.kind] ?? []) {
    const ref = refs.find((candidate) => candidate.slot === slot);
    if (ref === undefined) return "測る点の一部が、図形に関連付いていません(DIMREASSOC で関連付けてください)";
    if (ref.broken === true) return "図形との関連付けが切れています(DIMREASSOC で関連付け直してください)";
    if (lookup !== undefined) {
      const entity = lookup(ref.id);
      if (entity === undefined) return `関連付いた図形 ${ref.id} が、図面にありません`;
      if (entity.type !== "LINE" && !isCircular(entity)) return "線・円・円弧に関連付いた寸法だけを、駆動寸法にできます(折れ線などは対象外)";
      if (slot === "figure" && !isCircular(entity)) return "半径・直径の寸法が、円・円弧に関連付いていません";
      if ((slot === "line1" || slot === "line2") && entity.type !== "LINE") return "角度の寸法が、線に関連付いていません";
      if ((slot === "p1" || slot === "p2") && resolveAnchor(entity, ref.anchor) === null) return `関連付いた図形 ${ref.id} に、測る点がありません`;
    }
    if (!ids.includes(ref.id)) ids.push(ref.id);
  }
  if (ids.length === 1) return "この種類の寸法は、駆動寸法にできません";
  // 1 つの図形の 2 点を測る長さは、線の始点・終点のときだけ(線の端を伸び縮みさせて値を変える。円弧の 2 点・線の中点などは、値を変えられない)
  if ((dimension.kind === "linear" || dimension.kind === "aligned") && ids.length === 2) {
    const anchors = refs.filter((ref) => ref.slot === "p1" || ref.slot === "p2").map((ref) => ref.anchor.kind).sort();
    const figure = lookup?.(ids[1]);
    const lineEnds = anchors[0] === "end" && anchors[1] === "start";
    if (!lineEnds || (figure !== undefined && figure.type !== "LINE")) return "1 つの図形の 2 点を測る寸法は、線の始点と終点を測るときだけ駆動寸法にできます";
  }
  return ids;
}

/** 駆動寸法の拘束から、測るための図形と点。決められなければ理由(寸法・図形が無い・関連付けが拘束と合わない) */
export function drivingSpecOf(constraint: CadConstraint, lookup: (id: string) => CadEntity | undefined): DrivingSpec | string {
  const dimension = lookup(constraint.entities[0]);
  if (dimension === undefined) return `寸法 ${constraint.entities[0]} が、図面にありません`;
  if (dimension.type !== "DIMENSION") return `${constraint.entities[0]} は、寸法ではありません`;
  const ids = drivingEntitiesOf(dimension, lookup);
  if (typeof ids === "string" || ids.length !== constraint.entities.length || ids.some((id, i) => id !== constraint.entities[i])) {
    const why = typeof ids === "string" ? `${ids}。` : "";
    return `寸法 ${dimension.id} の関連付けが、拘束の図形と合いません(${why}駆動寸法は、図形と別には動かせません。DELCONSTRAINT で外してから編集してください)`;
  }
  const refOf = (slot: DimensionRefSlot) => dimension.refs!.find((ref) => ref.slot === slot)!;
  const entityOf = (slot: DimensionRefSlot) => lookup(refOf(slot).id)!;
  switch (dimension.kind) {
    case "linear":
    case "aligned": {
      const point = (slot: "p1" | "p2"): DrivingPoint => {
        const entity = entityOf(slot);
        const anchor = refOf(slot).anchor;
        return { entity, anchor, at: resolveAnchor(entity, anchor)! };
      };
      return { kind: "distance", dimension, aligned: dimension.kind === "aligned", rotation: dimension.rotation ?? 0, p1: point("p1"), p2: point("p2") };
    }
    case "radius":
    case "diameter":
      return { kind: "radius", dimension, diameter: dimension.kind === "diameter", figure: entityOf("figure") as Circular };
    case "angular":
      return { kind: "angle", dimension, line1: entityOf("line1") as CadLine, line2: entityOf("line2") as CadLine };
  }
}

/** 寸法の種類が角度か(角度の駆動寸法は、線の向きの拘束として解く) */
export function isAngularDriving(constraint: CadConstraint, lookup: (id: string) => CadEntity | undefined): boolean {
  if (constraint.kind !== "dimension") return false;
  const dimension = lookup(constraint.entities[0]);
  return dimension !== undefined && dimension.type === "DIMENSION" && dimension.kind === "angular";
}

/** 角度を [0, π) にそろえる(180° の違いは同じ向き) */
export function normalizeHalfTurn(angle: number): number {
  let r = angle % Math.PI;
  if (r < 0) r += Math.PI;
  if (Math.PI - r < 1e-12) r = 0;
  return r;
}

/** 線の向き u1 から u2 への、向き付きの角(-π〜π) */
function directedAngle(u1: Point2D, u2: Point2D): number {
  return Math.atan2(u1.x * u2.y - u1.y * u2.x, u1.x * u2.x + u1.y * u2.y);
}

const unitOf = (line: CadLine): Point2D | null => {
  const dx = line.end.x - line.start.x;
  const dy = line.end.y - line.start.y;
  const length = Math.hypot(dx, dy);
  return length > 0 && Number.isFinite(length) ? { x: dx / length, y: dy / length } : null;
};

/** 角度の駆動寸法で、1 本目の線から 2 本目の線への、向き(180° の違いは同じ)の角の目標([0, π)) */
export function angleTarget(side: 1 | -1, value: number): number {
  return normalizeHalfTurn(side * value);
}

/**
 * いまの図形で測った値(長さ = mm、角度 = ラジアン)。角度は、side の向きに測った 1 本目から 2 本目への角(0〜π)。
 * 測れない(長さ 0 の線・平行な線など)ときは null
 */
export function measureDriving(spec: DrivingSpec, side: 1 | -1 | undefined): number | null {
  switch (spec.kind) {
    case "distance": {
      const dx = spec.p2.at.x - spec.p1.at.x;
      const dy = spec.p2.at.y - spec.p1.at.y;
      const value = spec.aligned ? Math.hypot(dx, dy) : Math.abs(dx * Math.cos(spec.rotation) + dy * Math.sin(spec.rotation));
      return Number.isFinite(value) ? value : null;
    }
    case "radius":
      return Number.isFinite(spec.figure.radius) ? (spec.diameter ? 2 : 1) * spec.figure.radius : null;
    case "angle": {
      const u1 = unitOf(spec.line1);
      const u2 = unitOf(spec.line2);
      if (u1 === null || u2 === null || side === undefined) return null;
      // side の向きに 1 本目から 2 本目まで回った角(180° の違いは同じ向きなので、0〜π)
      return normalizeHalfTurn(side * directedAngle(u1, u2));
    }
  }
}

/**
 * 角度の寸法の、いまの弧の回る向き(1 本目の腕から 2 本目の腕へ、反時計回り = 1)。寸法の定義点(頂点 p1、腕の点 p2・p3)から決める。
 * 決められなければ null
 */
export function angularSideOf(dimension: CadDimension): 1 | -1 | null {
  if (dimension.kind !== "angular" || dimension.p3 === undefined) return null;
  const a = { x: dimension.p2.x - dimension.p1.x, y: dimension.p2.y - dimension.p1.y };
  const b = { x: dimension.p3.x - dimension.p1.x, y: dimension.p3.y - dimension.p1.y };
  const cross = a.x * b.y - a.y * b.x;
  if (!(Math.abs(cross) > 0) || !Number.isFinite(cross)) return null;
  return cross > 0 ? 1 : -1;
}

/**
 * 角度の寸法の、腕の向きが、線の向きと同じか逆か(1 = 同じ、-1 = 逆)。寸法の定義点と、そのときの線から決める。
 * 値を変えたときに、線を、寸法の弧の側へ回すために使う(拘束を満たすかどうかには使わない)
 */
export function angularRaysOf(dimension: CadDimension, line1: CadLine, line2: CadLine): [1 | -1, 1 | -1] | null {
  const u1 = unitOf(line1);
  const u2 = unitOf(line2);
  if (u1 === null || u2 === null || dimension.p3 === undefined) return null;
  const a = { x: dimension.p2.x - dimension.p1.x, y: dimension.p2.y - dimension.p1.y };
  const b = { x: dimension.p3.x - dimension.p1.x, y: dimension.p3.y - dimension.p1.y };
  const s1 = a.x * u1.x + a.y * u1.y;
  const s2 = b.x * u2.x + b.y * u2.y;
  if (!Number.isFinite(s1) || !Number.isFinite(s2)) return null;
  return [s1 >= 0 ? 1 : -1, s2 >= 0 ? 1 : -1];
}

/** 向き v を、角 angle(ラジアン)回す。90° の倍数は、ちょうどに回す(丸めの誤差で、縦・横の線がずれないように) */
export function rotateVector(v: Point2D, angle: number): Point2D {
  const quarter = angle / (Math.PI / 2);
  const k = Math.round(quarter);
  if (Math.abs(quarter - k) < 1e-12) {
    switch (((k % 4) + 4) % 4) {
      case 0:
        return { x: v.x, y: v.y };
      case 1:
        return { x: -v.y, y: v.x };
      case 2:
        return { x: -v.x, y: -v.y };
      default:
        return { x: v.y, y: -v.x };
    }
  }
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

/** 角度の値の範囲(0 より大きく π より小さい) */
export function isValidAngle(value: number): boolean {
  return Number.isFinite(value) && value > 0 && value < Math.PI;
}

/**
 * 角度の駆動寸法の値を変えた・線が回ったあと、寸法の弧が通る点(position)が、寸法の弧の側(1 本目の腕から side の向きに value 回るまで)に
 * 無ければ、その側の真ん中へ置き直す(寸法が、反対側の角(180° - 値)を表示しないように)。置き直さなくてよければ null。
 * oldLine1・oldLine2 = 寸法の定義点が合っている、直す前の線(腕の向きを決める)
 */
export function angularPositionFor(dimension: CadDimension, oldLine1: CadLine, oldLine2: CadLine, line1: CadLine, line2: CadLine, side: 1 | -1, value: number): Point2D | null {
  const rays = angularRaysOf(dimension, oldLine1, oldLine2);
  const u1 = unitOf(line1);
  const u2 = unitOf(line2);
  if (rays === null || u1 === null || u2 === null) return null;
  const vertex = intersectionOfLines(line1, line2);
  if (vertex === null) return null;
  const a = { x: rays[0] * u1.x, y: rays[0] * u1.y };
  const b = rotateVector(a, side * value);
  const p = { x: dimension.position.x - vertex.x, y: dimension.position.y - vertex.y };
  const crossOf = (v: Point2D, w: Point2D) => v.x * w.y - v.y * w.x;
  if (side * crossOf(a, p) >= 0 && side * crossOf(p, b) >= 0) return null;
  const old = Math.hypot(dimension.position.x - dimension.p1.x, dimension.position.y - dimension.p1.y);
  const radius = old > 0 && Number.isFinite(old) ? old : Math.max(Math.hypot(p.x, p.y), dimension.values.textHeight * 3);
  const bisector = rotateVector(a, (side * value) / 2);
  const next = { x: vertex.x + bisector.x * radius, y: vertex.y + bisector.y * radius };
  return Number.isFinite(next.x) && Number.isFinite(next.y) ? next : null;
}
