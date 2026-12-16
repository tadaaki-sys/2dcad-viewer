// 機械(Phase 28。要件 43・44): 1台のコンベヤを、平面・正面・側面の 3 つの図(ブロックの参照)として置き、L・W を連動させる。
// React にも画面にも依存しない。どれも、DocumentSession.apply を通る1つの変更(Undo は1段階)。
//
// - 置く(placeMachine): 3 つの図の参照・足りない内蔵ブロックの定義・機械の表・3 つをまとめるグループを、1つの変更で。
// - 連動(planMachines。DocumentSession.apply が呼ぶ): 機械の図の L・W などを変える変更(プロパティ欄・グリップ・数値入力、どの入口でも)に、
//   ほかの図の同じ名前の値の変更と、配置の規則による位置のずれ(core/machine/machineRules)を足して、1つの変更にする。
// - 整合(planMachines): 図が削除された(分解を含む)ら、機械から外す。図が無くなった機械は、表から消す。
import { planGroupMaintenance } from "./grouping";
import { initialAttributes } from "../../core/block/blockAttributes";
import { insertMatrix } from "../../core/block/blockGeometry";
import { withParameters } from "../../core/block/insertParameters";
import { formatParameter, parameterValueProblem, parameterValues, roundParameter } from "../../core/block/parametric";
import { createStandardConveyor, STANDARD_CONVEYOR_NAME } from "../../core/block/standardConveyor";
import { CONVEYOR_FRONT_NAME, CONVEYOR_SIDE_NAME, createConveyorFront, createConveyorSide } from "../../core/block/threeViewBlocks";
import { nextAnonymousName, validateGroupName } from "../../core/group/groups";
import { applyChangeSet } from "../../core/history";
import type { Change, ChangeSet } from "../../core/history";
import { MACHINE_VIEW_KINDS, MACHINE_VIEW_LABELS, machineViewIndex, machineViewPositions, machineViewShift, MAX_MACHINE_GAP, MAX_MACHINES, pruneMachines } from "../../core/machine/machineRules";
import type { MachineSize } from "../../core/machine/machineRules";
import { getBlock, getEntity } from "../../core/model";
import type { CadDocument, EntityId } from "../../core/model";
import type { CadBlock, CadInsert, CadMachine, CadMachineViewKind, Point2D } from "../../types/cad";
import type { InsertStyle } from "./blocks";
import type { DocumentSession } from "./documentSession";
import type { Editability } from "./editability";
import type { EditOutcome } from "./editing";

const fail = (message: string): EditOutcome => ({ ok: false, message });

/** 機械の図ごとの、内蔵ブロックの名前・作り方・必要なパラメータ */
const VIEW_BLOCKS: Readonly<Record<CadMachineViewKind, { name: string; create: () => CadBlock; parameters: readonly string[] }>> = {
  top: { name: STANDARD_CONVEYOR_NAME, create: createStandardConveyor, parameters: ["L", "W"] },
  front: { name: CONVEYOR_FRONT_NAME, create: createConveyorFront, parameters: ["L"] },
  side: { name: CONVEYOR_SIDE_NAME, create: createConveyorSide, parameters: ["W"] },
};

/** 機械の図としての参照(ID から)。機械の図でなければ null */
export function machineViewOf(document: CadDocument, id: EntityId): { machine: CadMachine; kind: CadMachineViewKind } | null {
  if (document.machines.length === 0) return null;
  const found = machineViewIndex(document.machines).get(id);
  return found === undefined ? null : { machine: document.machines[found.index], kind: found.kind };
}

/**
 * 参照 id のパラメータを変えるとき、同じ機械のほかの図が編集できるか(連動して変わるので、ロック・編集できない図があれば、断る)。
 * 問題が無ければ(機械の図でないときも)null、あれば理由
 */
export function machineSiblingProblem(document: CadDocument, editability: Editability, id: EntityId): string | null {
  const view = machineViewOf(document, id);
  if (view === null) return null;
  for (const kind of MACHINE_VIEW_KINDS) {
    const other = view.machine.views[kind];
    if (other === undefined || other === id) continue;
    const reason = editability.reasonFor(other);
    if (reason !== null) return `機械「${view.machine.name}」の${MACHINE_VIEW_LABELS[kind]}が編集できないため、連動して変えられません(${reason})`;
  }
  return null;
}

/** 機械の図の位置のずれを、機械の座標(正面図の向き)から、図面の座標にするための行列の線形部分 */
export function frameOf(document: CadDocument, machine: CadMachine): readonly [number, number, number, number] {
  for (const kind of ["front", "top", "side"] as const) {
    const id = machine.views[kind];
    const entity = id === undefined ? undefined : getEntity(document, id);
    if (entity !== undefined && entity.type === "INSERT") {
      const [a, b, c, d] = insertMatrix(entity);
      return [a, b, c, d];
    }
  }
  return [1, 0, 0, 1];
}

const sameValues = (a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): boolean => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) if (a[key] !== b[key]) return false;
  return true;
};

export type PlannedMachines = { ok: true; changeSet: ChangeSet } | { ok: false; error: string };

/**
 * 複製(コピー・配列・貼り付けなど)で足される参照の、非表示の目印(machineHidden)を外す。機械の図でない参照が、見えないまま残らないように
 * (機械の図は、機械の表にある ID だけ。複製は、機械の図にならない)
 */
function stripCopiedHidden(document: CadDocument, changeSet: ChangeSet): ChangeSet {
  let owners: Set<string> | null = null;
  let changes: Change[] | null = null;
  changeSet.changes.forEach((change, at) => {
    if (change.kind !== "add" || change.entity.type !== "INSERT" || change.entity.machineHidden !== true) return;
    if (owners === null) {
      owners = new Set();
      for (const table of [document.machines, ...changeSet.changes.flatMap((item) => (item.kind === "machines" ? [item.after] : []))]) {
        for (const machine of table) for (const id of Object.values(machine.views)) if (id !== undefined) owners.add(id);
      }
    }
    if (owners.has(change.entity.id)) return;
    const { machineHidden: _hidden, ...rest } = change.entity;
    void _hidden;
    changes ??= [...changeSet.changes];
    changes[at] = { ...change, entity: rest };
  });
  return changes === null ? changeSet : { ...changeSet, changes };
}

/**
 * 機械の連動と整合を、変更の後ろに足す(DocumentSession.apply が、連動寸法の追従のあとに呼ぶ)。
 *  - 機械の図のパラメータの値が変わったら、ほかの図の同じ名前の値と、規則による位置のずれを足す。
 *    (図が 2 つ以上、同じ名前を別の値に変えたときは、どちらか決められないので断る)
 *  - 図が削除された(同じ変更の中で、追加し直されていない)ら、機械から外す。
 * 機械の表を自分で変える変更(機械を置く)は、その変更が責任を持つので、足さない。足すものが無ければ、渡した変更そのもの。
 */
export function planMachines(document: CadDocument, original: ChangeSet): PlannedMachines {
  const changeSet = stripCopiedHidden(document, original);
  const unchanged: PlannedMachines = { ok: true, changeSet };
  if (document.machines.length === 0 || changeSet.changes.some((change) => change.kind === "machines")) return unchanged;
  const index = machineViewIndex(document.machines);

  // 値が変わった図: 図ごとに、同じ変更の中の最初の「前」と最後の「後」(段階的な変更[1000 → 1200 → 1400]は、1つの変更として扱う)
  const ends = new Map<string, { before: CadInsert; after: CadInsert }>();
  const removed = new Set<string>();
  for (const change of changeSet.changes) {
    if (change.kind === "remove") removed.add(change.entity.id);
    else if (change.kind === "add") removed.delete(change.entity.id);
    if (change.kind !== "replace" || change.before.type !== "INSERT" || change.after.type !== "INSERT" || !index.has(change.after.id)) continue;
    const known = ends.get(change.after.id);
    ends.set(change.after.id, { before: known?.before ?? change.before, after: change.after });
  }
  // 機械ごとの、値が変わった名前 → { 前の値, 新しい値 }(定義に無くなった名前は、広げない[パラメータを消したとき])
  const wanted = new Map<number, Map<string, { from: number; to: number }>>();
  for (const [id, { before: first, after: last }] of ends) {
    if (removed.has(id)) continue;
    const view = index.get(id)!;
    const before = parameterValues(first);
    const after = parameterValues(last);
    let byName = wanted.get(view.index);
    for (const name of Object.keys(after).filter((key) => before[key] !== undefined && before[key] !== after[key])) {
      if (byName === undefined) {
        byName = new Map();
        wanted.set(view.index, byName);
      }
      const known = byName.get(name);
      if (known !== undefined && known.to !== after[name]) {
        return { ok: false, error: `機械「${document.machines[view.index].name}」の図で、パラメータ ${name} が別の値(${formatParameter(known.to)}・${formatParameter(after[name])})に変わるため、連動できません` };
      }
      if (known === undefined) byName.set(name, { from: before[name], to: after[name] });
    }
  }

  const changes: Change[] = [...changeSet.changes];
  // 削除された図を、機械から外す(同じ変更の中で追加し直された図は、外さない)。連動の前に足す(連動の確かめ用の仮の適用が、通るように)
  if (removed.size > 0 && [...removed].some((id) => index.has(id))) {
    const pruned = pruneMachines(document.machines, removed);
    if (pruned !== document.machines) changes.push({ kind: "machines", before: document.machines, after: pruned });
  }
  if (wanted.size > 0) {
    // 連動の対象にする図の位置(index)は、「ここまでの変更を適用したあとの図面」での位置
    // (削除された図は、グループからも外した形で確かめる。実際の適用でも、同じ整理が、このあと行われる)
    const middle = applyChangeSet(document, planGroupMaintenance(document, { label: changeSet.label, changes }).changeSet);
    // 適用できない変更は、ここでは触れない(あとの適用が、同じ理由で断る)
    if (!middle.ok) return unchanged;
    const after = middle.document;
    for (const [machineIndex, byName] of wanted) {
      const machine = document.machines[machineIndex];
      const size = (name: "L" | "W"): { from: number; to: number } => byName.get(name) ?? { from: 0, to: 0 };
      const from: MachineSize = { length: size("L").from, width: size("W").from };
      const to: MachineSize = { length: size("L").to, width: size("W").to };
      const [a, b, c, d] = frameOf(after, machine);
      for (const kind of MACHINE_VIEW_KINDS) {
        const id = machine.views[kind];
        const entity = id === undefined ? undefined : getEntity(after, id);
        const at = id === undefined ? undefined : after.indexById.get(id);
        if (entity === undefined || entity.type !== "INSERT" || at === undefined || entity.xref !== undefined) continue;
        const values = parameterValues(entity);
        const next = { ...values };
        for (const [name, { to: value }] of byName) {
          if (next[name] === undefined || next[name] === value) continue;
          // 図ごとに、定義のパラメータの範囲が違うとき(BEDIT で範囲を変えたとき)は、どの図が合わないかを伝えて断る
          const parameter = entity.block.parametric?.parameters.find((item) => item.name === name);
          const problem = parameter === undefined ? null : parameterValueProblem(parameter, value);
          if (problem !== null) return { ok: false, error: `機械「${machine.name}」の${MACHINE_VIEW_LABELS[kind]}で連動できません: ${problem}(図ごとに、パラメータの範囲が違います)` };
          next[name] = value;
        }
        let moved: CadInsert = sameValues(values, next) ? entity : withParameters(entity, next);
        const shift = machineViewShift(kind, from, to);
        if (shift.x !== 0 || shift.y !== 0) {
          const world: Point2D = { x: a * shift.x + c * shift.y, y: b * shift.x + d * shift.y };
          moved = { ...moved, position: { x: moved.position.x + world.x, y: moved.position.y + world.y } };
        }
        if (moved !== entity) changes.push({ kind: "replace", before: entity, after: moved, index: at });
      }
    }
  }
  if (changes.length === changeSet.changes.length) return unchanged;
  return { ok: true, changeSet: { label: changeSet.label, changes } };
}

/** 置く機械: 位置(正面図の基点 = 尾端の床の位置)・長さ L・幅 W・図の間の隙間・名前(省略すると、機械1・機械2 …) */
export type MachinePlacement = { position: Point2D; length: number; width: number; gap: number; name?: string };

/** 図面に、まだ使われていない機械の名前(機械1・機械2 …) */
export function nextMachineName(document: CadDocument): string {
  const used = new Set(document.machines.map((machine) => machine.name.toUpperCase()));
  for (let n = 1; ; n++) {
    const name = `機械${n}`;
    if (!used.has(name.toUpperCase())) return name;
  }
}

/**
 * コンベヤの機械(平面・正面・側面の 3 つの図)を置く。第三角法で、正面図を基準に、真上に平面図、右に側面図を並べる。
 * 図面に内蔵のブロックの定義が無ければ、足す(あれば、図面の定義を使う。BEDIT で直したものも)。
 * 参照の追加・定義の追加・機械の表・グループは、1つの変更(Undo は1段階)。
 */
export function placeMachine(session: DocumentSession, placement: MachinePlacement, style: InsertStyle): EditOutcome {
  const NAME = "機械を置";
  const document = session.document;
  const { position } = placement;
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return fail(`${NAME}けませんでした: 位置が正しくありません`);
  if (!Number.isFinite(placement.gap) || placement.gap < 0 || placement.gap > MAX_MACHINE_GAP) return fail(`${NAME}けませんでした: 図の間の隙間は、0〜${MAX_MACHINE_GAP} mm にしてください`);
  if (document.machines.length >= MAX_MACHINES) return fail(`${NAME}けません: 機械が多すぎます(${MAX_MACHINES} 個まで)`);
  if (!document.layerIndexByName.has("0")) return fail(`${NAME}けません: レイヤー「0」がありません(内蔵のブロックは、レイヤー「0」で作ります)`);
  const name = placement.name === undefined ? nextMachineName(document) : placement.name;
  if (document.machines.some((machine) => machine.name.toUpperCase() === name.toUpperCase())) return fail(`${NAME}けません: 機械の名前「${name}」は、すでにあります`);

  // 小数 3 桁に丸めてから確かめる(表示・属性の値と、実際の値を合わせる)
  const length = roundParameter(placement.length);
  const width = roundParameter(placement.width);
  const changes: Change[] = [];
  const blocks = {} as Record<CadMachineViewKind, CadBlock>;
  let addedBlocks = 0;
  for (const kind of MACHINE_VIEW_KINDS) {
    const spec = VIEW_BLOCKS[kind];
    let block = getBlock(document, spec.name);
    if (block === undefined) {
      block = spec.create();
      changes.push({ kind: "blockAdd", block, index: document.blocks.length + addedBlocks });
      addedBlocks++;
    }
    for (const parameterName of spec.parameters) {
      const parameter = block.parametric?.parameters.find((item) => item.name === parameterName);
      if (parameter === undefined) return fail(`${NAME}けません: 図面のブロック「${spec.name}」に、パラメータ ${parameterName} がありません`);
      const problem = parameterValueProblem(parameter, parameterName === "L" ? length : width);
      if (problem !== null) return fail(`${NAME}けません(${MACHINE_VIEW_LABELS[kind]}): ${problem}`);
    }
    blocks[kind] = block;
  }

  const positions = machineViewPositions(position, { length, width }, placement.gap);
  const views: Partial<Record<CadMachineViewKind, string>> = {};
  const ids: string[] = [];
  let index = document.entities.length;
  for (const kind of MACHINE_VIEW_KINDS) {
    const block = blocks[kind];
    const attributes = initialAttributes(block);
    const base: CadInsert = {
      id: session.allocateEntityId(),
      type: "INSERT",
      layer: style.layer,
      color: style.color,
      ...(style.lineDash === undefined ? {} : { lineDash: style.lineDash }),
      ...(style.lineWeight === undefined ? {} : { lineWeight: style.lineWeight }),
      ...(style.byLayer === undefined ? {} : { byLayer: style.byLayer }),
      block,
      position: { ...positions[kind] },
      rotation: 0,
      scale: 1,
      ...(attributes === undefined ? {} : { attributes }),
    };
    const insert = withParameters(base, { ...parameterValues(base), L: length, W: width });
    changes.push({ kind: "add", entity: insert, index: index++ });
    views[kind] = insert.id;
    ids.push(insert.id);
  }
  changes.push({ kind: "machines", before: document.machines, after: [...document.machines, { name, gap: placement.gap, views }] });
  // 3 つの図をグループにする(MOVE・COPY・DELETE などが、機械ごとになる。GROUPEDIT・UNGROUP で外せる)
  const groupName = validateGroupName(`機械:${name}`, document.groups);
  changes.push({ kind: "groupAdd", group: { name: groupName.ok ? groupName.value : nextAnonymousName(document.groups), ids }, index: document.groups.length });

  const label = `機械「${name}」(L=${formatParameter(length)}・W=${formatParameter(width)})を置く`;
  const outcome = session.apply({ label, changes });
  if (!outcome.ok) return fail(`${NAME}けませんでした: ${outcome.error}`);
  const added = addedBlocks > 0 ? `。内蔵のブロックの定義を ${addedBlocks} 個、図面に足しました` : "";
  return { ok: true, message: `機械「${name}」(L=${formatParameter(length)}・W=${formatParameter(width)})を置きました。平面図・正面図・側面図の 3 つは、1 つのグループです${added}。寸法は、どの図のプロパティ欄で変えても、3 つとも変わります` };
}
