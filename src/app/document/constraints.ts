// 拘束(Phase 34。要件 35 の第 1 段: 水平・垂直・平行・直交)。React にも画面にも依存しない。
//
// どの編集も DocumentSession.apply を通る。そこで、拘束の付いた線が変わる変更には、拘束を保つための線の直しを、
// 同じ変更の後ろに足す(連動寸法と同じ作り。Undo は 1 回で、直しごと戻る)。直したあとに、連動寸法が追従する。
// - 編集した線は、そのまま(両端とも動かした線は、向きを変えない。片方の端だけ動かした線は、動かした端を保つ)
// - 拘束でつながった、ほかの線を直す(core/constraint/constraintSolve.ts)
// - 保てないときは、編集を断る(途中まで当てない)
// - 線が無くなった(削除・線でなくなった)拘束は、同じ変更で外す
import { CONSTRAINT_KIND_LABELS, constraintArity, constraintIndexOf, nextConstraintId, sameConstraint } from "../../core/constraint/constraints";
import { solveConstraints } from "../../core/constraint/constraintSolve";
import { applyChangeSet } from "../../core/history";
import type { Change, ChangeSet } from "../../core/history";
import type { CadDocument, EntityId } from "../../core/model";
import type { CadConstraint, CadConstraintKind, CadEntity, CadLine, Point2D } from "../../types/cad";
import { resolveEditTargets } from "./editability";
import type { Editability } from "./editability";
import { reshapedSourceRecord } from "./editing";
import type { EditOutcome } from "./editing";
import type { DocumentSession } from "./documentSession";

export type ConstraintPlan = { ok: true; changeSet: ChangeSet; notice: string | null } | { ok: false; error: string };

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
  // 新しく付けた拘束の線も、起点にする。平行・直交の 1 本目(基準の線)は動かさない(2 本目を合わせる)
  const addedBases = new Set<EntityId>();
  let adds = false;
  if (ownTable !== null) {
    const existing = new Set(document.constraints);
    for (const constraint of table) {
      if (existing.has(constraint)) continue;
      adds = true;
      seeds.push(...constraint.entities);
      if (constraint.entities.length === 2) addedBases.add(constraint.entities[0]);
    }
  }
  if (seeds.length === 0) return unchanged;

  // 線が無くなった(削除された・線でなくなった)拘束を外す。変更の中身だけで決める(外さずに試しに当てると、適用の確かめで断られるため)
  const gone = (id: EntityId): boolean => {
    if (!last.has(id)) return false;
    const entity = last.get(id);
    return entity === null || entity === undefined || entity.type !== "LINE";
  };
  const pruned = table.filter((constraint) => !constraint.entities.some(gone));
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

  // 編集した線: 両端とも動かした線・行列で動かした線(片方の端を中心にした回転を含む)は向きを変えない、
  // 片方の端だけ動かした線(グリップ・ストレッチ・プロパティの座標)は動かした端を保つ。ロックされたレイヤーの線・付けた拘束の基準の線も、向きを変えない
  const fixed = new Set<EntityId>(addedBases);
  const movedEnd = new Map<EntityId, "start" | "end">();
  for (const id of touched) {
    const now = lookup(id);
    const was = before.get(id);
    if (now?.type !== "LINE") continue;
    if (was === null || was === undefined || was.type !== "LINE") {
      fixed.add(id);
      continue;
    }
    const startMoved = !samePoint(was.start, now.start);
    const endMoved = !samePoint(was.end, now.end);
    if ((startMoved && endMoved) || (changeSet.rigid === true && (startMoved || endMoved))) fixed.add(id);
    else if (startMoved) movedEnd.set(id, "start");
    else if (endMoved) movedEnd.set(id, "end");
  }
  const lockedLayers = new Set(after.layers.filter((layer) => layer.locked === true).map((layer) => layer.name));
  if (lockedLayers.size > 0) {
    const pinIndex = constraintIndexOf(pruned);
    for (const id of pinIndex.keys()) {
      const line = lookup(id);
      if (line !== undefined && lockedLayers.has(line.layer)) fixed.add(id);
    }
  }

  const solved = solveConstraints({ constraints: pruned, lookup, seeds, fixed, movedEnd });
  if (!solved.ok) {
    if (!adds) return { ok: false, error: `${solved.error}(DELCONSTRAINT で拘束を外してから編集してください)` };
    const hint = solved.cause === "fixed" ? "(1 本目に選んだ基準の線と、ロックされたレイヤーの線は動かしません。2 本の順を入れ替えると付けられることがあります)" : "";
    return { ok: false, error: `${solved.error}${hint}` };
  }

  const extra: Change[] = [...pruneChange];
  for (const line of solved.lines) {
    const current = lookup(line.id) as CadLine;
    const sourceRecord = reshapedSourceRecord(current);
    const adjusted: CadEntity = sourceRecord === undefined ? line : { ...line, sourceRecord };
    extra.push({ kind: "replace", before: current, after: adjusted, index: after.indexById.get(line.id)! });
  }
  if (extra.length === 0) return unchanged;
  const notes: string[] = [];
  if (solved.lines.length > 0) notes.push(`拘束を保つため、線 ${solved.lines.length} 本の向きを直しました`);
  if (removedCount > 0) notes.push(`線が無くなったため、拘束 ${removedCount} 個を外しました`);
  return { ok: true, changeSet: { ...changeSet, changes: [...changeSet.changes, ...extra] }, notice: notes.length > 0 ? notes.join("。") : null };
}

/** 拘束を付けられる線か(理由。付けられるなら null) */
function lineProblem(document: CadDocument, editability: Editability, id: EntityId): string | null {
  const at = document.indexById.get(id);
  const entity = at === undefined ? undefined : document.entities[at];
  if (entity === undefined) return "線が見つかりません";
  if (entity.type !== "LINE") return "拘束は、線(LINE)にだけ付けられます";
  const targets = resolveEditTargets(editability, [id]);
  if (targets.editable.length === 0) return targets.reason ?? "編集できない線です";
  if (!(Math.hypot(entity.end.x - entity.start.x, entity.end.y - entity.start.y) > 0)) return "長さが 0 の線には、拘束を付けられません";
  return null;
}

/**
 * 拘束を付ける(GCHORIZONTAL・GCVERTICAL・GCPARALLEL・GCPERPENDICULAR)。付けたときに、拘束を満たすように線の向きを直す
 * (水平・垂直は始点を中心に回す。平行・直交は 2 本目の線を合わせる)。付けることと直すことで、Undo は 1 回
 */
export function addConstraint(session: DocumentSession, editability: Editability, kind: CadConstraintKind, ids: readonly EntityId[]): EditOutcome {
  const label = CONSTRAINT_KIND_LABELS[kind];
  const document = session.document;
  if (ids.length !== constraintArity(kind)) return { ok: false, message: `${label}の拘束を付けられません: 線の数が正しくありません` };
  if (ids.length === 2 && ids[0] === ids[1]) return { ok: false, message: `${label}の拘束を付けられません: 同じ線どうしには付けられません。別の線を選んでください` };
  for (const id of ids) {
    const problem = lineProblem(document, editability, id);
    if (problem !== null) return { ok: false, message: `${label}の拘束を付けられません: ${problem}` };
  }
  const constraint: CadConstraint = { id: nextConstraintId(document.constraints), kind, entities: [...ids] };
  if (document.constraints.some((existing) => sameConstraint(existing, constraint))) return { ok: false, message: `${label}の拘束は、すでに付いています` };
  const outcome = session.apply({ label: `拘束(${label})`, changes: [{ kind: "constraints", before: document.constraints, after: [...document.constraints, constraint] }] });
  if (!outcome.ok) return { ok: false, message: `${label}の拘束を付けられません: ${outcome.error}` };
  return { ok: true, message: `${label}の拘束を付けました(${constraint.id})` };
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
  return list
    .map((constraint) => {
      const label = CONSTRAINT_KIND_LABELS[constraint.kind];
      const other = constraint.entities.find((entity) => entity !== id);
      return other === undefined ? `${label}(${constraint.id})` : `${label}・線 ${other}(${constraint.id})`;
    })
    .join("、");
}
