// 拘束(要件 35。第 1 段 = Phase 34: 水平・垂直・平行・直交。第 2 段 = Phase 35: 同心・接線・一致。第 3 段 = Phase 36: 駆動寸法)。
// React にも画面にも依存しない。
//
// どの編集も DocumentSession.apply を通る。そこで、拘束の付いた図形が変わる変更には、拘束を保つための直しを、
// 同じ変更の後ろに足す(連動寸法と同じ作り。Undo は 1 回で、直しごと戻る)。直したあとに、連動寸法が追従する。
// - 編集した図形は、そのまま(両端とも動かした線・行列で動かした線・形や位置を変えた円や円弧は動かさない。片方の端だけ動かした線は、動かした端を保つ)
// - 拘束でつながった、ほかの図形を直す(core/constraint/constraintSolve.ts)
// - 保てないときは、編集を断る(途中まで当てない)。そのとき、食い違う最小の拘束の組を探して知らせる(Phase 37。core/constraint/constraintConflict.ts)
// - 図形が無くなった(削除・その拘束に使えない種類になった)拘束は、同じ変更で外す
import { CONSTRAINT_KIND_LABELS, CONSTRAINT_POINT_LABELS, constraintArity, constraintIndexOf, constraintPointsOf, constraintTypesProblem, DIRECTION_KINDS, nextConstraintId, sameConstraint } from "../../core/constraint/constraints";
import { solveConstraints } from "../../core/constraint/constraintSolve";
import { findConstraintConflict } from "../../core/constraint/constraintConflict";
import type { ConflictOptions } from "../../core/constraint/constraintConflict";
import { applyChangeSet } from "../../core/history";
import type { Change, ChangeSet } from "../../core/history";
import type { CadDocument, EntityId } from "../../core/model";
import { entityName, signedDistance, tangentDistance } from "../../core/constraint/constraintCheck";
import { angularPositionFor, angularSideOf, drivingEntitiesOf, drivingSpecOf, isValidAngle, measureDriving } from "../../core/constraint/drivingDimension";
import { formatDimensionAngle, formatDimensionDiameter, formatDimensionLength, formatDimensionRadius } from "../../core/dimension/dimensionFormat";
import type { CadConstraint, CadConstraintKind, CadConstraintPoint, CadDimension, CadEntity, CadLine, Point2D } from "../../types/cad";
import { resolveEditTargets } from "./editability";
import type { Editability } from "./editability";
import { reshapedSourceRecord } from "./editing";
import type { EditOutcome } from "./editing";
import type { DocumentSession } from "./documentSession";

/** 食い違う拘束の組(Phase 37)。画面の強調に使う */
export type ConstraintConflictReport = {
  /** 食い違う拘束の番号(図面にまだ無い、付けようとした拘束の番号を含むことがある) */
  constraintIds: readonly string[];
  /** 食い違いの原因になっている、動かさない図形 */
  entityIds: readonly string[];
  /** 時間の上限で打ち切った */
  partial: boolean;
};

export type ConstraintPlan = { ok: true; changeSet: ChangeSet; notice: string | null } | { ok: false; error: string; conflict?: ConstraintConflictReport };

/** 矛盾を探す時間の上限など(テストで差し替える) */
let conflictOptions: ConflictOptions = {};
export function setConflictOptionsForTest(options: ConflictOptions): void {
  conflictOptions = options;
}

const samePoint = (a: Point2D, b: Point2D): boolean => a.x === b.x && a.y === b.y;

/** 変更の中の、拘束の表の最後の状態(拘束の表を変えない変更なら null) */
function constraintsAfter(changeSet: ChangeSet): readonly CadConstraint[] | null {
  let table: readonly CadConstraint[] | null = null;
  for (const change of changeSet.changes) if (change.kind === "constraints") table = change.after;
  return table;
}

/**
 * 変更に、拘束を保つための線の直しと、線が無くなった拘束の削除を足す。足すものが無ければ、渡した変更そのもの。
 * 保てないときは ok: false(変更は適用しない)
 */
export function planConstraints(document: CadDocument, changeSet: ChangeSet): ConstraintPlan {
  const unchanged: ConstraintPlan = { ok: true, changeSet, notice: null };
  const ownTable = constraintsAfter(changeSet);
  if (document.constraints.length === 0 && ownTable === null) return unchanged;
  const table = ownTable ?? document.constraints;
  if (table.length === 0) return unchanged;
  const index = constraintIndexOf(table);

  // 変わった図形(同じ図形が何度も出るときは、最初の前と最後の後。last = null は削除されたまま)
  const before = new Map<EntityId, CadEntity | null>();
  const last = new Map<EntityId, CadEntity | null>();
  for (const change of changeSet.changes) {
    if (change.kind === "replace") {
      if (!before.has(change.after.id)) before.set(change.after.id, change.before);
      last.set(change.after.id, change.after);
    } else if (change.kind === "remove") {
      if (!before.has(change.entity.id)) before.set(change.entity.id, change.entity);
      last.set(change.entity.id, null);
    } else if (change.kind === "add") {
      if (!before.has(change.entity.id)) before.set(change.entity.id, null);
      last.set(change.entity.id, change.entity);
    }
  }
  const touched = new Set(last.keys());
  const seeds: EntityId[] = [];
  for (const id of touched) if (index.has(id)) seeds.push(id);
  // 新しく付けた(値を変えた駆動寸法を含む)拘束の図形も、起点にする。2 つの図形を指す拘束の 1 つ目(基準)は動かさない(2 つ目を合わせる)。
  // 駆動寸法は、2 つの図形に関連付いていれば、1 つ目の点(角度は 1 本目の線)の図形を動かさない
  const addedBases = new Set<EntityId>();
  const existing = new Set(document.constraints);
  let adds = false;
  let addsDimension = false;
  if (ownTable !== null) {
    for (const constraint of table) {
      if (existing.has(constraint)) continue;
      adds = true;
      seeds.push(...constraint.entities);
      if (constraint.kind === "dimension") {
        addsDimension = true;
        if (constraint.entities.length === 3) addedBases.add(constraint.entities[1]);
      } else if (constraint.entities.length === 2) addedBases.add(constraint.entities[0]);
    }
  }
  if (seeds.length === 0) return unchanged;

  // 図形が無くなった(削除された・その拘束に使えない種類になった)拘束を外す。変更の中身だけで決める
  // (外さずに試しに当てると、適用の確かめで断られるため)
  const currentOf = (id: EntityId): CadEntity | null => {
    if (last.has(id)) return last.get(id) ?? null;
    const at = document.indexById.get(id);
    return at === undefined ? null : document.entities[at];
  };
  const gone = (constraint: CadConstraint): boolean => {
    if (!constraint.entities.some((id) => last.has(id))) return false;
    const entities = constraint.entities.map(currentOf);
    if (entities.some((entity) => entity === null)) return true;
    const found = entities as CadEntity[];
    if (constraintTypesProblem(constraint.kind, found) !== null) return true;
    return constraint.kind === "coincident" && found.some((entity, i) => !constraintPointsOf(entity).includes(constraint.points?.[i] ?? "center"));
  };
  const pruned = table.filter((constraint) => !gone(constraint));
  const removedCount = table.length - pruned.length;
  const pruneChange: Change[] = removedCount > 0 ? [{ kind: "constraints", before: table, after: pruned }] : [];

  const next = applyChangeSet(document, { label: changeSet.label, changes: [...changeSet.changes, ...pruneChange] });
  // 適用できない変更は、そのまま返す(適用の側が、理由を返す)
  if (!next.ok) return unchanged;
  const after = next.document;
  const lookup = (id: EntityId): CadEntity | undefined => {
    const at = after.indexById.get(id);
    return at === undefined ? undefined : after.entities[at];
  };

  // 編集した図形は動かさない: 両端とも動かした線・行列で動かした線(片方の端を中心にした回転を含む)・形や位置を変えた円や円弧・新しい図形。
  // 片方の端だけ動かした線(グリップ・ストレッチ・プロパティの座標)は、動かした端を保つ。ロックされたレイヤーの図形・付けた拘束の基準も、動かさない
  const fixed = new Set<EntityId>(addedBases);
  const movedEnd = new Map<EntityId, "start" | "end">();
  // 動かさない理由(矛盾の知らせに使う)
  const pinReason = new Map<EntityId, string>();
  for (const id of addedBases) pinReason.set(id, addsDimension ? "寸法の 1 つ目の点の図形" : "基準の図形");
  for (const id of touched) {
    const now = lookup(id);
    const was = before.get(id);
    if (now === undefined) continue;
    if (was === null || was === undefined || was.type !== now.type) {
      fixed.add(id);
      pinReason.set(id, "編集した図形");
      continue;
    }
    if (now.type === "CIRCLE" || now.type === "ARC") {
      const old = was as typeof now;
      const same = samePoint(old.center, now.center) && old.radius === now.radius && (now.type === "CIRCLE" || (old.type === "ARC" && old.startAngle === now.startAngle && old.endAngle === now.endAngle));
      if (!same) {
        fixed.add(id);
        pinReason.set(id, "編集した図形");
      }
      continue;
    }
    if (now.type !== "LINE" || was.type !== "LINE") continue;
    const startMoved = !samePoint(was.start, now.start);
    const endMoved = !samePoint(was.end, now.end);
    if ((startMoved && endMoved) || (changeSet.rigid === true && (startMoved || endMoved))) {
      fixed.add(id);
      pinReason.set(id, "編集した図形");
    } else if (startMoved || endMoved) {
      movedEnd.set(id, startMoved ? "start" : "end");
      pinReason.set(id, startMoved ? "動かした始点" : "動かした終点");
    }
  }
  const lockedLayers = new Set(after.layers.filter((layer) => layer.locked === true).map((layer) => layer.name));
  if (lockedLayers.size > 0) {
    const pinIndex = constraintIndexOf(pruned);
    for (const id of pinIndex.keys()) {
      const entity = lookup(id);
      if (entity !== undefined && lockedLayers.has(entity.layer)) {
        fixed.add(id);
        pinReason.set(id, "ロックされたレイヤーの図形");
      }
    }
  }

  const solved = solveConstraints({ constraints: pruned, lookup, seeds, fixed, movedEnd });
  if (!solved.ok) {
    // 食い違う最小の組を探す(Phase 37)
    const found = findConstraintConflict({ constraints: pruned, lookup, seeds, fixed, movedEnd }, { knownToFail: true, ...conflictOptions });
    const conflict: ConstraintConflictReport | undefined =
      found === null ? undefined : { constraintIds: found.constraints.map((constraint) => constraint.id), entityIds: found.pinned, partial: found.partial };
    const conflictText = found === null ? "" : conflictMessage(found.constraints, found.pinned, found.partial, document, lookup, pinReason);
    if (!adds) return { ok: false, error: `${solved.error}(DELCONSTRAINT で拘束を外してから編集してください)${conflictText}`, conflict };
    const hint =
      solved.cause !== "fixed"
        ? ""
        : addsDimension
          ? "(寸法の 1 つ目の点の図形と、ロックされたレイヤーの図形は動かしません)"
          : "(1 つ目に選んだ基準の図形と、ロックされたレイヤーの図形は動かしません。2 つの順を入れ替えると付けられることがあります)";
    return { ok: false, error: `${solved.error}${hint}${conflictText}`, conflict };
  }

  const extra: Change[] = [...pruneChange];
  for (const entity of solved.entities) {
    const current = lookup(entity.id)!;
    const sourceRecord = reshapedSourceRecord(current);
    const adjusted: CadEntity = sourceRecord === undefined ? entity : { ...entity, sourceRecord };
    extra.push({ kind: "replace", before: current, after: adjusted, index: after.indexById.get(entity.id)! });
  }
  // 角度の駆動寸法: 線が回ったら、寸法の弧が通る点を、寸法の弧の側に置き直す(このあと、連動寸法の追従で、定義点が線に合う)
  const solvedById = new Map(solved.entities.map((entity) => [entity.id, entity]));
  const originalOf = (id: EntityId): CadEntity | undefined => {
    const at = document.indexById.get(id);
    return at === undefined ? undefined : document.entities[at];
  };
  // 見るのは、直した・編集した図形に付いた拘束と、新しく付けた(値を変えた)拘束だけ(図面の拘束をすべては見ない)
  const prunedIndex = constraintIndexOf(pruned);
  const candidates = new Set<CadConstraint>();
  for (const id of [...solvedById.keys(), ...touched]) for (const constraint of prunedIndex.get(id) ?? []) candidates.add(constraint);
  if (ownTable !== null) for (const constraint of pruned) if (!existing.has(constraint)) candidates.add(constraint);
  for (const constraint of candidates) {
    if (constraint.kind !== "dimension" || constraint.side === undefined || constraint.value === undefined || constraint.entities.length !== 3) continue;
    const [dimensionId, id1, id2] = constraint.entities;
    if (existing.has(constraint) && !solvedById.has(id1) && !solvedById.has(id2) && !touched.has(id1) && !touched.has(id2)) continue;
    const dimension = lookup(dimensionId);
    const line1 = solvedById.get(id1) ?? lookup(id1);
    const line2 = solvedById.get(id2) ?? lookup(id2);
    const old1 = originalOf(id1) ?? line1;
    const old2 = originalOf(id2) ?? line2;
    if (dimension?.type !== "DIMENSION" || dimension.kind !== "angular" || line1?.type !== "LINE" || line2?.type !== "LINE" || old1?.type !== "LINE" || old2?.type !== "LINE") continue;
    // 寸法の定義点は、元の図面の線に合っている(この変更で寸法を編集していれば、その形のまま)
    const position = angularPositionFor(dimension, old1, old2, line1, line2, constraint.side, constraint.value);
    if (position !== null) extra.push({ kind: "replace", before: dimension, after: { ...dimension, position }, index: after.indexById.get(dimensionId)! });
  }
  if (extra.length === 0) return unchanged;
  const notes: string[] = [];
  const count = solved.entities.length;
  if (count > 0) {
    const directionOnly = pruned.every((constraint) => DIRECTION_KINDS.has(constraint.kind));
    notes.push(directionOnly ? `拘束を保つため、線 ${count} 本の向きを直しました` : `拘束を保つため、図形 ${count} 個を直しました`);
  }
  if (removedCount > 0) notes.push(`図形が無くなったため、拘束 ${removedCount} 個を外しました`);
  return { ok: true, changeSet: { ...changeSet, changes: [...changeSet.changes, ...extra] }, notice: notes.length > 0 ? notes.join("。") : null };
}

/** 拘束に使う図形を探し、編集できるか・形が正しいかを確かめる(理由。使えるなら図形) */
function targetOf(document: CadDocument, editability: Editability, id: EntityId): CadEntity | string {
  const at = document.indexById.get(id);
  const entity = at === undefined ? undefined : document.entities[at];
  if (entity === undefined) return "図形が見つかりません";
  const targets = resolveEditTargets(editability, [id]);
  if (targets.editable.length === 0) return targets.reason ?? "編集できない図形です";
  if (entity.type === "LINE" && !(Math.hypot(entity.end.x - entity.start.x, entity.end.y - entity.start.y) > 0)) return "長さが 0 の線には、拘束を付けられません";
  if ((entity.type === "CIRCLE" || entity.type === "ARC") && !(entity.radius > 0)) return "半径が 0 の円には、拘束を付けられません";
  return entity;
}

/** 接線の接し方を、いまの形から決める(近い方)。決められなければ理由 */
function tangentSide(a: CadEntity, b: CadEntity): 1 | -1 | string {
  const circular = (entity: CadEntity) => entity.type === "CIRCLE" || entity.type === "ARC";
  if (circular(a) && circular(b)) {
    const p = a as Extract<CadEntity, { type: "CIRCLE" | "ARC" }>;
    const q = b as Extract<CadEntity, { type: "CIRCLE" | "ARC" }>;
    const d = Math.hypot(p.center.x - q.center.x, p.center.y - q.center.y);
    if (!(d > 0)) return "中心が重なる円どうしは、接する向きが決まりません";
    const outside = Math.abs(d - tangentDistance(p.radius, q.radius, 1));
    const inside = Math.abs(d - tangentDistance(p.radius, q.radius, -1));
    if (outside <= inside) return 1;
    if (p.radius === q.radius) return "同じ半径の円どうしは、内側では接せません";
    return -1;
  }
  const line = (a.type === "LINE" ? a : b) as CadLine;
  const circle = (a.type === "LINE" ? b : a) as Extract<CadEntity, { type: "CIRCLE" | "ARC" }>;
  const s = signedDistance(line, circle.center);
  if (s === null) return "長さが 0 の線には、拘束を付けられません";
  return s >= 0 ? 1 : -1;
}

export type AddConstraintOptions = {
  /** 一致: それぞれの図形の点 */
  points?: readonly CadConstraintPoint[];
};

/**
 * 拘束を付ける(GCHORIZONTAL・GCVERTICAL・GCPARALLEL・GCPERPENDICULAR・GCCONCENTRIC・GCTANGENT・GCCOINCIDENT)。
 * 付けたときに、拘束を満たすように図形を直す(水平・垂直は始点を中心に回す。2 つの図形を指す拘束は 2 つ目を合わせる)。
 * 付けることと直すことで、Undo は 1 回
 */
export function addConstraint(session: DocumentSession, editability: Editability, kind: CadConstraintKind, ids: readonly EntityId[], options: AddConstraintOptions = {}): EditOutcome {
  const label = CONSTRAINT_KIND_LABELS[kind];
  const refuse = (why: string): EditOutcome => ({ ok: false, message: `${label}の拘束を付けられません: ${why}` });
  const document = session.document;
  if (ids.length !== constraintArity(kind)) return refuse("図形の数が正しくありません");
  if (ids.length === 2 && ids[0] === ids[1]) return refuse("同じ図形どうしには付けられません。別の図形を選んでください");
  const entities: CadEntity[] = [];
  for (const id of ids) {
    const found = targetOf(document, editability, id);
    if (typeof found === "string") return refuse(found);
    entities.push(found);
  }
  const types = constraintTypesProblem(kind, entities);
  if (types !== null) return refuse(`拘束は、${types}`);
  let constraint: CadConstraint = { id: nextConstraintId(document.constraints), kind, entities: [...ids] };
  if (kind === "coincident") {
    const points = options.points;
    if (points === undefined || points.length !== 2) return refuse("点の指定が正しくありません");
    for (let i = 0; i < 2; i++) {
      if (!constraintPointsOf(entities[i]).includes(points[i])) return refuse(`${entities[i].id} には、${CONSTRAINT_POINT_LABELS[points[i]]}がありません`);
    }
    constraint = { ...constraint, points: [...points] };
  } else if (kind === "tangent") {
    const side = tangentSide(entities[0], entities[1]);
    if (typeof side === "string") return refuse(side);
    constraint = { ...constraint, side };
  }
  if (document.constraints.some((existing) => sameConstraint(existing, constraint))) return { ok: false, message: `${label}の拘束は、すでに付いています` };
  const outcome = session.apply({ label: `拘束(${label})`, changes: [{ kind: "constraints", before: document.constraints, after: [...document.constraints, constraint] }] });
  if (!outcome.ok) return refuse(outcome.error);
  return { ok: true, message: `${label}の拘束を付けました(${constraint.id})` };
}

/** 図形の名前(例: 「線 n1」) */
function nameOf(entity: CadEntity | undefined, id: EntityId): string {
  return entity === undefined ? `図形 ${id}` : entityName(entity);
}

/** 拘束の説明(例: 「K2(平行・線 n1・線 n2)」「K5(駆動寸法 d1 = 100.0 mm)」)。図面にまだ無い拘束・値を変えた拘束は、そう添える */
export function describeConstraint(constraint: CadConstraint, lookup: (id: EntityId) => CadEntity | undefined, document?: CadDocument): string {
  const label = CONSTRAINT_KIND_LABELS[constraint.kind];
  let body: string;
  if (constraint.kind === "dimension") {
    const dimension = lookup(constraint.entities[0]);
    const text = dimension?.type === "DIMENSION" && constraint.value !== undefined ? ` = ${drivingValueText(dimension, constraint.value)}` : "";
    body = `駆動寸法 ${constraint.entities[0]}${text}`;
  } else if (constraint.kind === "coincident" && constraint.points !== undefined) {
    const points = constraint.points;
    body = [label, ...constraint.entities.map((id, i) => `${nameOf(lookup(id), id)} の${CONSTRAINT_POINT_LABELS[points[i]]}`)].join("・");
  } else {
    body = [label, ...constraint.entities.map((id) => nameOf(lookup(id), id))].join("・");
  }
  if (document !== undefined && !document.constraints.includes(constraint)) {
    body += document.constraints.some((existing) => existing.id === constraint.id) ? "。今回の値" : "。今回付ける拘束";
  }
  return `${constraint.id}(${body})`;
}

/** 食い違う組の知らせ(Phase 37)。例: 「。食い違う拘束: K2(水平・線 n1)、K5(駆動寸法 d1 = 100.0 mm)。動かさない図形: 線 n3(編集した図形)」 */
function conflictMessage(
  constraints: readonly CadConstraint[],
  pinned: readonly EntityId[],
  partial: boolean,
  document: CadDocument,
  lookup: (id: EntityId) => CadEntity | undefined,
  pinReason: ReadonlyMap<EntityId, string>,
): string {
  if (constraints.length === 0) return "";
  const parts = [`。食い違う拘束(この解き方では満たせない組): ${constraints.map((constraint) => describeConstraint(constraint, lookup, document)).join("、")}`];
  if (pinned.length > 0) {
    parts.push(`。動かさない図形: ${pinned.map((id) => `${nameOf(lookup(id), id)}(${pinReason.get(id) ?? "動かさない図形"})`).join("、")}`);
  }
  if (partial) parts.push("(調べる時間の上限で打ち切ったため、関係しない拘束が含まれていることがあります)");
  return parts.join("");
}

/**
 * 番号で拘束を 1 つ外す(DELCONSTRAINT で K 番号を入力。Phase 37)。図形は動かさない。
 * 図形を選んで外すときと同じく、拘束の図形のうち、少なくとも 1 つが編集できること(ロックされたレイヤーの図形だけの拘束は外さない)
 */
export function deleteConstraintById(session: DocumentSession, editability: Editability, constraintId: string): EditOutcome {
  const document = session.document;
  const id = constraintId.toUpperCase();
  const target = document.constraints.find((constraint) => constraint.id === id);
  if (target === undefined) return { ok: false, message: `拘束 ${id} は、図面にありません` };
  const targets = resolveEditTargets(editability, target.entities);
  if (targets.editable.length === 0) return { ok: false, message: `拘束 ${id} を外せません: 拘束の図形が、どれも編集できません(${targets.reason ?? "対象がありません"})` };
  const kept = document.constraints.filter((constraint) => constraint !== target);
  const outcome = session.apply({ label: "拘束を外す", changes: [{ kind: "constraints", before: document.constraints, after: kept }] });
  if (!outcome.ok) return { ok: false, message: `拘束を外せません: ${outcome.error}` };
  return { ok: true, message: `拘束 ${id} を外しました` };
}

/** 選んだ線に付いた拘束を、すべて外す(DELCONSTRAINT)。線は動かさない */
export function deleteConstraints(session: DocumentSession, editability: Editability, ids: readonly EntityId[]): EditOutcome {
  const document = session.document;
  const targets = resolveEditTargets(editability, ids);
  const chosen = new Set(targets.editable);
  const kept = document.constraints.filter((constraint) => !constraint.entities.some((id) => chosen.has(id)));
  const removed = document.constraints.length - kept.length;
  if (removed === 0) return { ok: false, message: "選んだ図形には、拘束が付いていません" };
  const outcome = session.apply({ label: "拘束を外す", changes: [{ kind: "constraints", before: document.constraints, after: kept }] });
  if (!outcome.ok) return { ok: false, message: `拘束を外せません: ${outcome.error}` };
  return { ok: true, message: `拘束 ${removed} 個を外しました` };
}

/** 線に付いた拘束 */
export function constraintsOf(document: CadDocument, id: EntityId): readonly CadConstraint[] {
  return constraintIndexOf(document.constraints).get(id) ?? [];
}

/** 線に付いた拘束の説明(プロパティ欄。例:「水平(K1)、平行・線 n5(K2)」)。無ければ null */
export function constraintSummary(document: CadDocument, id: EntityId): string | null {
  const list = constraintsOf(document, id);
  if (list.length === 0) return null;
  const nameOf = (other: EntityId): string => {
    const at = document.indexById.get(other);
    const type = at === undefined ? undefined : document.entities[at].type;
    return `${type === "CIRCLE" ? "円" : type === "ARC" ? "円弧" : "線"} ${other}`;
  };
  return list
    .map((constraint) => {
      const label = CONSTRAINT_KIND_LABELS[constraint.kind];
      if (constraint.kind === "dimension") {
        // 駆動寸法: 寸法には値、図形には、どの寸法で決まっているか
        const dimensionId = constraint.entities[0];
        const at = document.indexById.get(dimensionId);
        const dimension = at === undefined ? undefined : document.entities[at];
        const text = dimension?.type === "DIMENSION" && constraint.value !== undefined ? drivingValueText(dimension, constraint.value) : "";
        return dimensionId === id ? `駆動寸法 ${text}(${constraint.id})` : `寸法 ${dimensionId} = ${text}(${constraint.id})`;
      }
      const at = constraint.entities.indexOf(id);
      const other = constraint.entities.find((entity) => entity !== id);
      if (other === undefined) return `${label}(${constraint.id})`;
      if (constraint.kind === "coincident" && constraint.points !== undefined) {
        const mine = CONSTRAINT_POINT_LABELS[constraint.points[at]];
        const theirs = CONSTRAINT_POINT_LABELS[constraint.points[1 - at]];
        return `${label}(${mine})・${nameOf(other)} の${theirs}(${constraint.id})`;
      }
      return `${label}・${nameOf(other)}(${constraint.id})`;
    })
    .join("、");
}

// ───────────── 駆動寸法(Phase 36) ─────────────

/** 駆動寸法の値の文字(寸法の表示と同じ単位・桁) */
export function drivingValueText(dimension: CadDimension, value: number): string {
  switch (dimension.kind) {
    case "radius":
      return formatDimensionRadius(value, dimension.values);
    case "diameter":
      return formatDimensionDiameter(value, dimension.values);
    case "angular":
      return formatDimensionAngle(value, dimension.values);
    default:
      return formatDimensionLength(value, dimension.values);
  }
}

/** 寸法の駆動寸法の拘束(駆動寸法でなければ null) */
export function drivingConstraintOf(document: CadDocument, dimensionId: EntityId): CadConstraint | null {
  return constraintsOf(document, dimensionId).find((constraint) => constraint.kind === "dimension" && constraint.entities[0] === dimensionId) ?? null;
}

const drivingIdsCache = new WeakMap<readonly CadConstraint[], ReadonlySet<string>>();

/** 駆動寸法になっている寸法の ID(画面の印) */
export function drivingDimensionIds(constraints: readonly CadConstraint[]): ReadonlySet<string> {
  const cached = drivingIdsCache.get(constraints);
  if (cached !== undefined) return cached;
  const ids = new Set(constraints.filter((constraint) => constraint.kind === "dimension").map((constraint) => constraint.entities[0]));
  drivingIdsCache.set(constraints, ids);
  return ids;
}

/** 入力の値(寸法の表示の単位。角度は度)を、拘束の値(mm・ラジアン)に直す */
export function drivingValueFromInput(dimension: CadDimension, input: number): number {
  if (dimension.kind === "angular") return (input * Math.PI) / 180;
  const divisor = dimension.values.unit === "cm" ? 10 : dimension.values.unit === "m" ? 1000 : 1;
  return input * divisor;
}

/** 拘束の値(mm・ラジアン)を、入力の値(寸法の表示の単位。角度は度)に直す */
export function drivingValueToInput(dimension: CadDimension, value: number): number {
  if (dimension.kind === "angular") return (value * 180) / Math.PI;
  const divisor = dimension.values.unit === "cm" ? 10 : dimension.values.unit === "m" ? 1000 : 1;
  return value / divisor;
}

/** 拘束の値の範囲を確かめる(理由。正しければ null) */
function drivingValueProblem(dimension: CadDimension, value: number): string | null {
  if (!Number.isFinite(value) || !(value > 0)) return "値は 0 より大きい数にしてください";
  if (dimension.kind === "angular" && !isValidAngle(value)) return "角度は 0° より大きく 180° より小さくしてください";
  if (value > 1e12) return "値が大きすぎます";
  return null;
}

/** 寸法を探し、駆動寸法にできる寸法か確かめる(理由。できるなら寸法) */
function dimensionTargetOf(document: CadDocument, editability: Editability, id: EntityId): CadDimension | string {
  const found = targetOf(document, editability, id);
  if (typeof found === "string") return found;
  if (found.type !== "DIMENSION") return "寸法をクリックしてください";
  return found;
}

/**
 * 寸法を駆動寸法にする(DIMCONSTRAINT)。value を渡すと、その値にする(図形が動く)。渡さなければ、いまの値のまま。
 * 付けることと図形を動かすことで、Undo は 1 回
 */
export function addDimensionConstraint(session: DocumentSession, editability: Editability, dimensionId: EntityId, value?: number): EditOutcome {
  const refuse = (why: string): EditOutcome => ({ ok: false, message: `駆動寸法にできません: ${why}` });
  const document = session.document;
  const dimension = dimensionTargetOf(document, editability, dimensionId);
  if (typeof dimension === "string") return refuse(dimension);
  if (drivingConstraintOf(document, dimensionId) !== null) return refuse("すでに駆動寸法です");
  const lookup = (id: EntityId): CadEntity | undefined => {
    const at = document.indexById.get(id);
    return at === undefined ? undefined : document.entities[at];
  };
  const entities = drivingEntitiesOf(dimension, lookup);
  if (typeof entities === "string") return refuse(entities);
  const side = dimension.kind === "angular" ? angularSideOf(dimension) : undefined;
  if (side === null) return refuse("角度の寸法の向きが決まりません");
  const draft: CadConstraint = { id: nextConstraintId(document.constraints), kind: "dimension", entities, ...(side !== undefined ? { side } : {}), value: 1 };
  const spec = drivingSpecOf(draft, lookup);
  if (typeof spec === "string") return refuse(spec);
  const measured = measureDriving(spec, side);
  if (measured === null || !(measured > 0)) return refuse("寸法を測れません(長さ 0 の線・重なった点など)");
  const target = value ?? measured;
  const problem = drivingValueProblem(dimension, target);
  if (problem !== null) return refuse(problem);
  const constraint: CadConstraint = { ...draft, value: target };
  const outcome = session.apply({ label: "駆動寸法", changes: [{ kind: "constraints", before: document.constraints, after: [...document.constraints, constraint] }] });
  if (!outcome.ok) return refuse(outcome.error);
  return { ok: true, message: `寸法 ${dimensionId} を駆動寸法にしました(${constraint.id}。値 ${drivingValueText(dimension, target)})` };
}

/** 駆動寸法の値を変える(DIMCONSTRAINT・プロパティ欄)。図形が動く。Undo は 1 回 */
export function setDrivingValue(session: DocumentSession, editability: Editability, dimensionId: EntityId, value: number): EditOutcome {
  const refuse = (why: string): EditOutcome => ({ ok: false, message: `駆動寸法の値を変えられません: ${why}` });
  const document = session.document;
  const dimension = dimensionTargetOf(document, editability, dimensionId);
  if (typeof dimension === "string") return refuse(dimension);
  const constraint = drivingConstraintOf(document, dimensionId);
  if (constraint === null) return refuse("駆動寸法ではありません(DIMCONSTRAINT で駆動寸法にしてください)");
  const problem = drivingValueProblem(dimension, value);
  if (problem !== null) return refuse(problem);
  if (constraint.value === value) return { ok: false, message: `値は、すでに ${drivingValueText(dimension, value)} です` };
  const next: CadConstraint = { ...constraint, value };
  const after = document.constraints.map((existing) => (existing === constraint ? next : existing));
  const outcome = session.apply({ label: "駆動寸法の値", changes: [{ kind: "constraints", before: document.constraints, after }] });
  if (!outcome.ok) return refuse(outcome.error);
  return { ok: true, message: `寸法 ${dimensionId} の値を ${drivingValueText(dimension, value)} にしました(${constraint.id})` };
}
