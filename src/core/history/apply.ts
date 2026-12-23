// 変更の内容(ChangeSet)をドキュメントへ適用する。元のドキュメントは書き換えず、新しいドキュメントを返す。
// 全部成功するか、全部しないか(原子的): 1つでも合わなければ、何も変えずに理由を返す。
import type { CadDocument } from "../model/document";
import { parseNewEntityCounter } from "../model/ids";
import type { EntityId } from "../model/ids";
import type { CadBlock, CadConstraint, CadEntity, CadGroup, CadLayer, CadLayout, CadMachine, CadReference, CadRevision, EquipmentListSettings, PrintStyle, ProjectInfo } from "../../types/cad";
import { equipmentListProblem } from "../equipment/equipmentList";
import { machinesProblem } from "../machine/machineRules";
import type { Change, ChangeSet } from "./changeSet";
import { MAX_LAYOUT_COORDINATE, MAX_VIEWPORTS, viewportProblem } from "../layout/layoutRules";
import { titleBlockProblem } from "../layout/paperContent";
import { revisionTableProblem } from "../layout/revisionTable";
import { revisionsProblem } from "../revision/revisions";
import { constraintIndexOf, constraintsProblem } from "../constraint/constraints";
import { attributeValuesError } from "../block/blockAttributes";
import { insertParametersProblem, parametricProblem } from "../block/parametric";
import { projectInfoProblem, sheetInfoProblem } from "../project/projectInfo";
import { findPrintStyle, MAX_PRINT_STYLES, printStyleProblem, validatePrintStyleName } from "../print/printStyle";

export type ApplyResult = { ok: true; document: CadDocument } | { ok: false; error: string };

/** layers・ltScale・groups・blocks・references・layouts・printStyles は、この変更でレイヤー表・線種尺度・グループ表・ブロック表・外部参照の表・レイアウトの表・印刷スタイルの表が変わったときだけ入る */
type Applied =
  | { ok: true; entities: CadEntity[]; nextNewId: number; layers?: CadLayer[]; ltScale?: number; groups?: CadGroup[]; blocks?: CadBlock[]; references?: CadReference[]; layouts?: CadLayout[]; printStyles?: PrintStyle[]; projectInfo?: ProjectInfo; machines?: readonly CadMachine[]; equipmentList?: EquipmentListSettings; revisions?: readonly CadRevision[]; constraints?: readonly CadConstraint[] }
  | { ok: false; error: string };

/** レイヤーの定義(名前・色・線種・線の太さ・ロック)が同じか。表示・非表示は履歴の対象外なので、比べない */
export function sameLayerDefinition(a: CadLayer, b: CadLayer): boolean {
  return a.name === b.name && a.color === b.color && a.lineType === b.lineType && a.lineWeight === b.lineWeight && (a.locked === true) === (b.locked === true);
}

/** グループが同じか(名前と、図形の一覧が、同じ順で同じ) */
export function sameGroup(a: CadGroup, b: CadGroup): boolean {
  if (a.name !== b.name || a.ids.length !== b.ids.length) return false;
  for (let i = 0; i < a.ids.length; i++) if (a.ids[i] !== b.ids[i]) return false;
  return true;
}

/**
 * 拘束の表の整合を確かめる(Phase 34): どの拘束の線も、図面にある線(LINE)であること。
 * 拘束の表が変わったときは表全体を、図形が削除・置き換えられたときは、その図形に付いた拘束だけを確かめる
 */
function checkConstraints(original: CadDocument, result: ApplyResult, changes: readonly Change[]): ApplyResult {
  if (!result.ok) return result;
  const document = result.document;
  if (document.constraints.length === 0) return result;
  const lookup = (id: EntityId): CadEntity | undefined => {
    const at = document.indexById.get(id);
    return at === undefined ? undefined : document.entities[at];
  };
  if (document.constraints !== original.constraints) {
    const problem = constraintsProblem(document.constraints, lookup);
    return problem === null ? result : fail(problem);
  }
  const index = constraintIndexOf(document.constraints);
  // 変わった図形に付いた拘束を、1 回ずつだけ確かめる(同じ図形が何度も変わる・拘束の多い図形でも、確かめが増えすぎないように)
  const seenIds = new Set<EntityId>();
  const touched = new Set<CadConstraint>();
  for (const change of changes) {
    const id = change.kind === "remove" ? change.entity.id : change.kind === "replace" ? change.after.id : null;
    if (id === null || seenIds.has(id) || !index.has(id)) continue;
    seenIds.add(id);
    if (lookup(id) === undefined) return fail(`拘束の付いた図形 ${id} が、図面に無くなります(拘束を外してから削除してください)`);
    for (const constraint of index.get(id) ?? []) touched.add(constraint);
  }
  if (touched.size > 0) {
    // 種類が変わって、付いた拘束に使えなくなっていないか(一致の点も含めて)
    const problem = constraintsProblem([...touched], lookup);
    if (problem !== null) return fail(`拘束の付いた図形が、拘束に使えない形になります(${problem})`);
  }
  return result;
}

/**
 * グループ表の整合を確かめる(Phase 19): どのグループの図形も、図面にあること。グループ表が変わったときは、
 * 1つの図形が2つのグループに入っていないことも。グループ表が変わった・図形が削除された変更のときだけ、確かめる。
 */
function checkGroups(original: CadDocument, result: ApplyResult, changes: readonly Change[]): ApplyResult {
  if (!result.ok) return result;
  const document = result.document;
  if (document.groups.length === 0) return result;
  const groupsChanged = document.groups !== original.groups;
  if (!groupsChanged && !changes.some((c) => c.kind === "remove")) return result;
  const seen = new Set<string>();
  for (const group of document.groups) {
    for (const id of group.ids) {
      if (!document.indexById.has(id)) return fail(`グループ「${group.name}」の図形 ${id} が、図面に無くなります`);
      if (groupsChanged) {
        if (seen.has(id)) return fail(`図形 ${id} が、2つのグループに入ることになります`);
        seen.add(id);
      }
    }
  }
  return result;
}

/**
 * 非表示の目印(machineHidden。Phase 28)は、機械の図だけが持てる。changes = 追加・置き換えた図形だけを確かめる。null なら、図面全体を確かめる。
 * (図面の中の現在の図形で確かめる: あとで取り除かれた図形は、確かめない)
 */
function machineHiddenProblem(document: CadDocument, changes: readonly Change[] | null): string | null {
  const ids = new Set<string>();
  for (const machine of document.machines) for (const id of Object.values(machine.views)) if (id !== undefined) ids.add(id);
  const check = (entity: CadEntity): string | null => {
    const at = document.indexById.get(entity.id);
    const current = at === undefined ? undefined : document.entities[at];
    if (current === undefined || current.type !== "INSERT" || current.machineHidden !== true || ids.has(current.id)) return null;
    return `図形 ${current.id} は、機械の図ではないので、非表示にできません`;
  };
  if (changes === null) {
    for (const entity of document.entities) {
      if (entity.type !== "INSERT" || entity.machineHidden !== true) continue;
      const problem = check(entity);
      if (problem !== null) return problem;
    }
    return null;
  }
  for (const change of changes) {
    // ブロックの定義の中に、非表示の目印を持つ参照を入れない(見えない参照が、ブロックの中に残らないように)
    const block = change.kind === "blockAdd" ? change.block : change.kind === "blockReplace" ? change.after : null;
    if (block !== null && block.entities.some((child) => child.type === "INSERT" && child.machineHidden === true)) return `ブロック「${block.name}」の中に、非表示の機械の図は入れられません`;
    const entity = change.kind === "add" ? change.entity : change.kind === "replace" ? change.after : null;
    if (entity === null || entity.type !== "INSERT" || entity.machineHidden !== true) continue;
    const problem = check(entity);
    if (problem !== null) return problem;
  }
  return null;
}

/**
 * 機械の表の整合を確かめる(Phase 28): どの機械の図の ID も、図面にあるブロックの参照(INSERT。外部参照ではない)を指すこと。
 * 機械の表が空なら、何もしない(機械を使わない図面の適用を遅くしない)。
 */
function checkMachines(original: CadDocument, result: ApplyResult, changes: readonly Change[]): ApplyResult {
  if (!result.ok) return result;
  const document = result.document;
  // 非表示の目印(machineHidden)は、機械の図だけが持てる(機械の表に無い参照が、見えないまま残らないように)。
  // 追加・置き換えた参照を確かめる。機械の表が変わったときは、図面全体を確かめる
  const hiddenProblem = machineHiddenProblem(document, original.machines !== document.machines ? null : changes);
  if (hiddenProblem !== null) return fail(hiddenProblem);
  if (document.machines.length === 0) return result;
  for (const machine of document.machines) {
    for (const id of Object.values(machine.views)) {
      const at = id === undefined ? undefined : document.indexById.get(id);
      const entity = at === undefined ? undefined : document.entities[at];
      if (entity === undefined) return fail(`機械「${machine.name}」の図 ${id} が、図面に無くなります`);
      if (entity.type !== "INSERT" || entity.xref !== undefined) return fail(`機械「${machine.name}」の図 ${id} が、ブロックの参照ではなくなります`);
    }
  }
  return result;
}

/**
 * ブロック表の整合を確かめる(Phase 20):
 *  - ブロック表が変わったとき: 図面のどの参照も、表にある定義そのもの(同じオブジェクト)を指すこと。どの定義の中の参照も、表の定義を指すこと。
 *    定義が、自分自身を(入れ子を含めて)参照しないこと。定義の中の図形のレイヤーが、存在すること。
 *  - ブロック表が変わらないとき: 追加・置き換えた参照が、表の定義を指すこと。
 *  - レイヤー表の構造(名前)が変わったとき: 定義の中の図形のレイヤーが、存在すること(使用中のレイヤーを、定義の中も含めて守る)。
 */
function checkBlocks(original: CadDocument, result: ApplyResult, changes: readonly Change[]): ApplyResult {
  if (!result.ok) return result;
  const document = result.document;
  const blocksChanged = document.blocks !== original.blocks;
  const referencesChanged = document.references !== original.references;
  const layersChanged = document.layers !== original.layers;
  // 名前(大文字) → 表の定義。必要になったときに1回だけ作る(参照ごとに表を探さない)
  let byKey: Map<string, CadBlock> | null = null;
  const tableOf = (name: string): CadBlock | undefined => {
    if (byKey === null) {
      byKey = new Map();
      for (const block of document.blocks) {
        const key = block.name.toUpperCase();
        if (!byKey.has(key)) byKey.set(key, block);
      }
    }
    return byKey.get(name.toUpperCase());
  };
  // 外部参照(Phase 23): 名前(大文字) → 表の定義の中身
  let referenceByKey: Map<string, CadBlock> | null = null;
  const referenceOf = (name: string): CadBlock | undefined => {
    if (referenceByKey === null) {
      referenceByKey = new Map();
      for (const reference of document.references) {
        const key = reference.name.toUpperCase();
        if (!referenceByKey.has(key)) referenceByKey.set(key, reference.block);
      }
    }
    return referenceByKey.get(name.toUpperCase());
  };
  const pointsAtTable = (entity: CadEntity): boolean =>
    entity.type !== "INSERT" || (entity.xref !== undefined ? referenceOf(entity.block.name) === entity.block : tableOf(entity.block.name) === entity.block);
  if (blocksChanged || referencesChanged) {
    const names = new Set<string>();
    for (const block of document.blocks) {
      const key = block.name.toUpperCase();
      if (names.has(key)) return fail(`ブロック名「${block.name}」が重なります`);
      names.add(key);
    }
    for (const reference of document.references) {
      const key = reference.name.toUpperCase();
      if (names.has(key)) return fail(`外部参照の名前「${reference.name}」が、ほかの外部参照・ブロックと重なります`);
      if (reference.block.name !== reference.name) return fail(`外部参照「${reference.name}」の中身の名前が、外部参照の名前と違います`);
      names.add(key);
    }
    for (const entity of document.entities) {
      if (!pointsAtTable(entity)) {
        const kind = entity.type === "INSERT" && entity.xref !== undefined ? "外部参照の表" : "ブロック表";
        return fail(`図形 ${entity.id} が、${kind}に無い(古い)定義「${(entity as { block: CadBlock }).block.name}」を指すことになります`);
      }
      // パラメトリックなブロック(Phase 27)の参照の値が、定義のパラメータ・範囲に合うか(定義を直したときも)
      const parameters = entity.type === "INSERT" ? insertParametersProblem(entity) : null;
      if (parameters !== null) return fail(`図形 ${entity.id}: ${parameters}`);
    }
    for (const block of document.blocks) {
      if (block.parametric !== undefined) {
        const problem = parametricProblem(block.parametric, new Set(block.entities.map((entity) => entity.id)));
        if (problem !== null) return fail(`ブロック「${block.name}」: ${problem}`);
      }
      for (const entity of block.entities) {
        const parameters = entity.type === "INSERT" ? insertParametersProblem(entity) : null;
        if (parameters !== null) return fail(`ブロック「${block.name}」の中の参照: ${parameters}`);
        if (entity.type === "INSERT" && entity.xref !== undefined) return fail(`ブロック「${block.name}」の中に、外部参照は入れられません`);
        if (!pointsAtTable(entity)) return fail(`ブロック「${block.name}」の中の参照が、ブロック表に無い(古い)定義を指すことになります`);
      }
    }
    const cyclic = findCycle(document.blocks, tableOf);
    if (cyclic !== null) return fail(`ブロック「${cyclic.name}」が、自分自身を参照することになります`);
  } else {
    for (const change of changes) {
      const entity = change.kind === "add" ? change.entity : change.kind === "replace" ? change.after : null;
      if (entity !== null && !pointsAtTable(entity)) return fail(`図形 ${entity.id} が、${entity.type === "INSERT" && entity.xref !== undefined ? "外部参照の表" : "ブロック表"}に無い(古い)定義を指しています`);
      const parameters = entity !== null && entity.type === "INSERT" ? insertParametersProblem(entity) : null;
      if (parameters !== null) return fail(`図形 ${entity!.id}: ${parameters}`);
    }
  }
  if ((blocksChanged || layersChanged) && document.blocks.length > 0) {
    for (const block of document.blocks) {
      for (const entity of block.entities) {
        if (!document.layerIndexByName.has(entity.layer)) return fail(`ブロック「${block.name}」の中の図形が、存在しないレイヤーを参照することになります: ${entity.layer}`);
      }
    }
  }
  return result;
}

/**
 * 入れ子をたどって、自分自身に戻る定義(循環)を探す(表の定義でたどる)。全部の定義を、1回の深さ優先の走査で調べる(定義ごとに、たどり直さない)。
 * 循環があれば、その中の定義を1つ返す。無ければ null。
 */
function findCycle(blocks: readonly CadBlock[], tableOf: (name: string) => CadBlock | undefined): CadBlock | null {
  // 1 = たどっている途中、2 = 調べ終わった(循環なし)
  const state = new Map<CadBlock, 1 | 2>();
  for (const root of blocks) {
    if (state.has(root)) continue;
    // 再帰を使わず、スタックで深さ優先にたどる(深い入れ子でも、呼び出しの深さがあふれない)
    const stack: Array<{ block: CadBlock; next: number }> = [{ block: root, next: 0 }];
    state.set(root, 1);
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top.next >= top.block.entities.length) {
        state.set(top.block, 2);
        stack.pop();
        continue;
      }
      const entity = top.block.entities[top.next++];
      if (entity.type !== "INSERT") continue;
      const inner = tableOf(entity.block.name);
      if (inner === undefined) continue;
      const seen = state.get(inner);
      if (seen === 1) return inner;
      if (seen === undefined) {
        state.set(inner, 1);
        stack.push({ block: inner, next: 0 });
      }
    }
  }
  return null;
}

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

/**
 * 変更を適用する。確かめること:
 *  - 位置(index)が範囲内であること
 *  - 削除・置き換えの対象が、その位置に、実際にある図形(同じオブジェクト)であること
 *  - 追加する図形のIDが、まだ使われていないこと、レイヤーが存在すること
 *  - 置き換えで、IDが変わらないこと
 * 触っていない図形は、同じオブジェクトのまま引き継ぐ。
 *
 * 削除だけ・追加だけの大きな変更(多数の図形の削除と、その Undo)は、1回の走査で適用する(applyBulk)。
 * それ以外、または、その条件に合わない変更は、1件ずつ順に適用する(applySequentially。エラーの文言もこちらが出す)。
 */
export function applyChangeSet(document: CadDocument, changeSet: ChangeSet): ApplyResult {
  if (changeSet.changes.length === 0) return fail("変更がありません");
  const bulk = applyBulk(document, changeSet.changes);
  const result = bulk !== null ? finish(document, bulk) : (applyStructured(document, changeSet.changes) ?? finish(document, applySequentially(document, changeSet.changes)));
  return checkConstraints(document, checkMachines(document, checkBlocks(document, checkGroups(document, result, changeSet.changes), changeSet.changes), changeSet.changes), changeSet.changes);
}

/** 図形の並びの位置を変えない変更(置き換え・グループ表・ブロック表の変更)。高速経路の前後に、1件ずつ適用してよい */
const isSideChange = (change: Change): boolean =>
  change.kind === "replace" ||
  change.kind === "groupAdd" ||
  change.kind === "groupRemove" ||
  change.kind === "groupReplace" ||
  change.kind === "blockAdd" ||
  change.kind === "blockRemove" ||
  change.kind === "blockReplace" ||
  change.kind === "referenceAdd" ||
  change.kind === "referenceRemove" ||
  change.kind === "referenceReplace" ||
  change.kind === "layoutAdd" ||
  change.kind === "layoutRemove" ||
  change.kind === "layoutReplace" ||
  change.kind === "printStyleAdd" ||
  change.kind === "printStyleRemove" ||
  change.kind === "printStyleReplace" ||
  change.kind === "projectInfo" ||
  change.kind === "machines" ||
  change.kind === "equipmentList" ||
  change.kind === "revisions" ||
  change.kind === "constraints";

/**
 * 「並びの位置を変えない変更 → 削除だけの並び → 追加だけの並び → 並びの位置を変えない変更」の形の変更を、
 * 削除・追加の並びは1回の走査(applyBulk)で、前後は1件ずつ、で適用する(どの部分も省いてよい。ただし削除か追加の並びは1つ以上)。
 * 1件ずつの splice だと「図形数 × 動かす数」の時間になるため。例:
 *  - 多数の図形の削除 + 連動寸法の追従(置き換え)・グループの整理(Phase 16・19)
 *  - 描画順の入れ替え(取り出して、入れ直す。Phase 19)
 *  - ブロックの作成(図形の削除 + 参照の追加 + 定義の追加)と、その Undo(定義の削除が先頭に来る)・分解(Phase 20)
 * 条件に合わない・どこかが失敗するときは null(1件ずつの適用に任せる。エラーの文言もそちらが出す)。
 */
function applyStructured(document: CadDocument, changes: readonly Change[]): ApplyResult | null {
  const n = changes.length;
  let head = 0;
  while (head < n && isSideChange(changes[head])) head++;
  let removeEnd = head;
  while (removeEnd < n && changes[removeEnd].kind === "remove") removeEnd++;
  let addEnd = removeEnd;
  while (addEnd < n && changes[addEnd].kind === "add") addEnd++;
  let tailEnd = addEnd;
  while (tailEnd < n && isSideChange(changes[tailEnd])) tailEnd++;
  if (tailEnd !== n || addEnd === head) return null;
  let current = document;
  const step = (applied: Applied | null): boolean => {
    if (applied === null) return false;
    const next = finish(current, applied);
    if (!next.ok) return false;
    current = next.document;
    return true;
  };
  if (head > 0 && !step(applySequentially(current, changes.slice(0, head)))) return null;
  if (removeEnd > head && !step(applyBulk(current, changes.slice(head, removeEnd)))) return null;
  if (addEnd > removeEnd && !step(applyBulk(current, changes.slice(removeEnd, addEnd)))) return null;
  if (n > addEnd && !step(applySequentially(current, changes.slice(addEnd)))) return null;
  return { ok: true, document: current };
}

/** 1件ずつ順に適用する方法だけで適用する(高速経路を通らない)。高速経路と結果が同じことを、テストで確かめるために使う */
export function applyChangeSetSequentially(document: CadDocument, changeSet: ChangeSet): ApplyResult {
  if (changeSet.changes.length === 0) return fail("変更がありません");
  return checkConstraints(document, checkMachines(document, checkBlocks(document, checkGroups(document, finish(document, applySequentially(document, changeSet.changes)), changeSet.changes), changeSet.changes), changeSet.changes), changeSet.changes);
}

function finish(document: CadDocument, applied: Applied): ApplyResult {
  if (!applied.ok) return applied;
  const { entities, nextNewId } = applied;
  // 図形の並びが同じもの(図形を変えない変更)なら、索引もそのまま使う
  let indexById: ReadonlyMap<EntityId, number> = document.indexById;
  if (entities !== document.entities) {
    const rebuilt = new Map<EntityId, number>();
    for (let i = 0; i < entities.length; i++) rebuilt.set(entities[i].id, i);
    if (rebuilt.size !== entities.length) return fail("適用すると図形IDが重複します");
    indexById = rebuilt;
  }
  const next: CadDocument = { ...document, entities, indexById, nextNewId };
  if (applied.layers === undefined && applied.ltScale === undefined && applied.groups === undefined && applied.blocks === undefined && applied.references === undefined && applied.layouts === undefined && applied.printStyles === undefined && applied.projectInfo === undefined && applied.machines === undefined && applied.equipmentList === undefined && applied.revisions === undefined && applied.constraints === undefined) return { ok: true, document: next };
  return {
    ok: true,
    document: {
      ...next,
      ...(applied.layers === undefined ? {} : { layers: applied.layers, layerIndexByName: layerIndexOf(applied.layers) }),
      ...(applied.ltScale === undefined ? {} : { ltScale: applied.ltScale }),
      ...(applied.groups === undefined ? {} : { groups: applied.groups }),
      ...(applied.blocks === undefined ? {} : { blocks: applied.blocks }),
      ...(applied.references === undefined ? {} : { references: applied.references }),
      ...(applied.layouts === undefined ? {} : { layouts: applied.layouts }),
      ...(applied.printStyles === undefined ? {} : { printStyles: applied.printStyles }),
      ...(applied.projectInfo === undefined ? {} : { projectInfo: applied.projectInfo }),
      ...(applied.machines === undefined ? {} : { machines: applied.machines }),
      ...(applied.equipmentList === undefined ? {} : { equipmentList: applied.equipmentList }),
      ...(applied.revisions === undefined ? {} : { revisions: applied.revisions }),
      ...(applied.constraints === undefined ? {} : { constraints: applied.constraints }),
    },
  };
}

function layerIndexOf(layers: readonly CadLayer[]): Map<string, number> {
  const index = new Map<string, number>();
  layers.forEach((layer, i) => index.set(layer.name, i));
  return index;
}

/**
 * 削除だけ(位置が大きい順)、または追加だけ(位置が小さい順)の変更を、1回の走査で適用する。
 * 1件ごとに配列を詰め直す(splice)と、図形が散らばった大量の削除は「図形数 × 削除数」の時間になるため。
 * 条件に合わない(順序が違う・位置や対象が合わない、など)ときは null を返し、1件ずつの適用に任せる。
 * そうすれば、不正な変更のエラーの文言は、1件ずつの適用のものと同じになる。
 */
function applyBulk(document: CadDocument, changes: readonly Change[]): Applied | null {
  const first = changes[0];
  if (first.kind === "remove") return applyBulkRemove(document, changes);
  if (first.kind === "add") return applyBulkAdd(document, changes);
  return null;
}

function applyBulkRemove(document: CadDocument, changes: readonly Change[]): Applied | null {
  const source = document.entities;
  const removed = new Uint8Array(source.length);
  let previous = source.length;
  for (const change of changes) {
    if (change.kind !== "remove") return null;
    const index = change.index;
    // 位置が大きい順に並んでいれば、先に消した図形が、後の位置をずらさない(元の位置のまま照合できる)
    if (!Number.isInteger(index) || index < 0 || index >= previous) return null;
    if (source[index] !== change.entity) return null;
    removed[index] = 1;
    previous = index;
  }
  const entities: CadEntity[] = [];
  for (let i = 0; i < source.length; i++) if (removed[i] === 0) entities.push(source[i]);
  return { ok: true, entities, nextNewId: document.nextNewId };
}

function applyBulkAdd(document: CadDocument, changes: readonly Change[]): Applied | null {
  const source = document.entities;
  const total = source.length + changes.length;
  // 位置が小さい順の追加は、後の追加が先の追加の位置をずらさない。だから、各 index が、そのまま最終的な位置になる
  const added = new Map<number, CadEntity>();
  const addedIds = new Set<EntityId>();
  let previous = -1;
  let nextNewId = document.nextNewId;
  for (let step = 0; step < changes.length; step++) {
    const change = changes[step];
    if (change.kind !== "add") return null;
    const index = change.index;
    // その時点の配列の長さ(元の長さ + これまでの追加数)以下で、前の追加より後ろ
    if (!Number.isInteger(index) || index <= previous || index > source.length + step) return null;
    const id = change.entity.id;
    if (document.indexById.has(id) || addedIds.has(id)) return null;
    if (!document.layerIndexByName.has(change.entity.layer)) return null;
    added.set(index, change.entity);
    addedIds.add(id);
    previous = index;
    const counter = parseNewEntityCounter(id);
    if (counter !== null && counter >= nextNewId) nextNewId = counter + 1;
  }
  const entities: CadEntity[] = new Array<CadEntity>(total);
  let cursor = 0;
  for (let i = 0; i < total; i++) {
    const entity = added.get(i);
    entities[i] = entity !== undefined ? entity : source[cursor++];
  }
  return { ok: true, entities, nextNewId };
}

/** 1件ずつ順に適用する。位置は、適用が進むごとに変わる(その時点の配列に対する位置) */
function applySequentially(document: CadDocument, changes: readonly Change[]): Applied {
  // 図形を変えない変更(レイアウト・レイヤー表などだけ)は、図形の並びを写さない(finish が、図形の索引も作り直さない。19 万図形の図面で、
  // ビューポートの表示の変更のたびに、図形の数に比例する処理をしないため)
  const touchesEntities = changes.some((c) => c.kind === "add" || c.kind === "remove" || c.kind === "replace" || c.kind === "move");
  const entities: CadEntity[] = touchesEntities ? document.entities.slice() : (document.entities as CadEntity[]);
  // 適用の途中でIDが存在するかを、元の索引との差分(追加でtrue、削除でfalse)で管理する(位置は変わるので、索引の位置は使わない)
  const presence = new Map<EntityId, boolean>();
  const isPresent = (id: EntityId) => presence.get(id) ?? document.indexById.has(id);
  let nextNewId = document.nextNewId;

  // レイヤー表の変更(Phase 17)。表の構造(名前の集合)が変わる変更のときは、図形のレイヤーが存在するかを、最後にまとめて確かめる
  // (Undo は変更を逆順に適用するので、図形の置き換えが、レイヤー表の変更より先に来ることがある)
  let layers: CadLayer[] | null = null;
  let ltScale: number | undefined;
  let groups: CadGroup[] | null = null;
  let blocks: CadBlock[] | null = null;
  let references: CadReference[] | null = null;
  let layouts: CadLayout[] | null = null;
  let printStyles: PrintStyle[] | null = null;
  let projectInfo: ProjectInfo | null = null;
  let machines: readonly CadMachine[] | null = null;
  let equipmentList: EquipmentListSettings | null = null;
  let revisions: readonly CadRevision[] | null = null;
  let constraints: readonly CadConstraint[] | null = null;
  const structural = changes.some((c) => c.kind === "layerAdd" || c.kind === "layerRemove" || (c.kind === "layerReplace" && c.before.name !== c.after.name));
  const layerExists = (name: string) => document.layerIndexByName.has(name);

  for (let step = 0; step < changes.length; step++) {
    const change = changes[step];
    const where = `${step + 1}番目の変更(${change.kind})`;

    if (change.kind === "layerAdd" || change.kind === "layerRemove" || change.kind === "layerReplace") {
      if (layers === null) layers = document.layers.slice();
      const index = change.index;
      if (!Number.isInteger(index) || index < 0) return fail(`${where}: 位置が正しくありません: ${index}`);
      if (change.kind === "layerAdd") {
        if (index > layers.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (layers.some((l) => l.name === change.layer.name)) return fail(`${where}: レイヤー名がすでに使われています: ${change.layer.name}`);
        layers.splice(index, 0, change.layer);
      } else if (change.kind === "layerRemove") {
        if (index >= layers.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (!sameLayerDefinition(layers[index], change.layer)) return fail(`${where}: その位置のレイヤーが、削除しようとしたレイヤーと一致しません: ${change.layer.name}`);
        layers.splice(index, 1);
      } else {
        if (index >= layers.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (!sameLayerDefinition(layers[index], change.before)) return fail(`${where}: その位置のレイヤーが、置き換えようとしたレイヤーと一致しません: ${change.before.name}`);
        if (change.after.name !== change.before.name && layers.some((l) => l.name === change.after.name)) {
          return fail(`${where}: レイヤー名がすでに使われています: ${change.after.name}`);
        }
        // 表示・非表示は履歴の対象外。いまの表示状態を引き継ぐ
        layers[index] = { ...change.after, visible: layers[index].visible };
      }
      continue;
    }
    if (change.kind === "groupAdd" || change.kind === "groupRemove" || change.kind === "groupReplace") {
      if (groups === null) groups = document.groups.slice();
      const index = change.index;
      if (!Number.isInteger(index) || index < 0) return fail(`${where}: 位置が正しくありません: ${index}`);
      if (change.kind === "groupAdd") {
        if (index > groups.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (change.group.ids.length === 0) return fail(`${where}: 図形の無いグループは作れません: ${change.group.name}`);
        // グループ名は、大文字小文字を区別しない(GROUPEDIT などの名前の検索と、同じ規則)
        if (groups.some((g) => g.name.toUpperCase() === change.group.name.toUpperCase())) return fail(`${where}: グループ名がすでに使われています: ${change.group.name}`);
        groups.splice(index, 0, change.group);
      } else if (change.kind === "groupRemove") {
        if (index >= groups.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (!sameGroup(groups[index], change.group)) return fail(`${where}: その位置のグループが、削除しようとしたグループと一致しません: ${change.group.name}`);
        groups.splice(index, 1);
      } else {
        if (index >= groups.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (!sameGroup(groups[index], change.before)) return fail(`${where}: その位置のグループが、置き換えようとしたグループと一致しません: ${change.before.name}`);
        if (change.after.ids.length === 0) return fail(`${where}: 図形の無いグループにはできません(削除してください): ${change.after.name}`);
        if (change.after.name !== change.before.name && groups.some((g, i) => i !== index && g.name.toUpperCase() === change.after.name.toUpperCase())) return fail(`${where}: グループ名がすでに使われています: ${change.after.name}`);
        groups[index] = change.after;
      }
      continue;
    }
    if (change.kind === "blockAdd" || change.kind === "blockRemove" || change.kind === "blockReplace") {
      if (blocks === null) blocks = document.blocks.slice();
      const index = change.index;
      if (!Number.isInteger(index) || index < 0) return fail(`${where}: 位置が正しくありません: ${index}`);
      if (change.kind === "blockAdd") {
        if (index > blocks.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        // ブロック名は、大文字小文字を区別しない
        if (blocks.some((b) => b.name.toUpperCase() === change.block.name.toUpperCase())) return fail(`${where}: ブロック名がすでに使われています: ${change.block.name}`);
        blocks.splice(index, 0, change.block);
      } else if (change.kind === "blockRemove") {
        if (index >= blocks.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (blocks[index] !== change.block) return fail(`${where}: その位置の定義が、削除しようとした定義と一致しません: ${change.block.name}`);
        blocks.splice(index, 1);
      } else {
        if (index >= blocks.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (blocks[index] !== change.before) return fail(`${where}: その位置の定義が、置き換えようとした定義と一致しません: ${change.before.name}`);
        if (blocks.some((b, i) => i !== index && b.name.toUpperCase() === change.after.name.toUpperCase())) return fail(`${where}: ブロック名がすでに使われています: ${change.after.name}`);
        blocks[index] = change.after;
      }
      continue;
    }
    if (change.kind === "referenceAdd" || change.kind === "referenceRemove" || change.kind === "referenceReplace") {
      if (references === null) references = document.references.slice();
      const index = change.index;
      if (!Number.isInteger(index) || index < 0) return fail(`${where}: 位置が正しくありません: ${index}`);
      if (change.kind === "referenceAdd") {
        if (index > references.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (references.some((r) => r.name.toUpperCase() === change.reference.name.toUpperCase())) return fail(`${where}: 外部参照の名前がすでに使われています: ${change.reference.name}`);
        references.splice(index, 0, change.reference);
      } else if (change.kind === "referenceRemove") {
        if (index >= references.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (references[index] !== change.reference) return fail(`${where}: その位置の外部参照が、削除しようとした外部参照と一致しません: ${change.reference.name}`);
        references.splice(index, 1);
      } else {
        if (index >= references.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (references[index] !== change.before) return fail(`${where}: その位置の外部参照が、置き換えようとした外部参照と一致しません: ${change.before.name}`);
        if (references.some((r, i) => i !== index && r.name.toUpperCase() === change.after.name.toUpperCase())) return fail(`${where}: 外部参照の名前がすでに使われています: ${change.after.name}`);
        references[index] = change.after;
      }
      continue;
    }
    if (change.kind === "printStyleAdd" || change.kind === "printStyleRemove" || change.kind === "printStyleReplace") {
      if (printStyles === null) printStyles = document.printStyles.slice();
      const index = change.index;
      if (!Number.isInteger(index) || index < 0) return fail(`${where}: 位置が正しくありません: ${index}`);
      if (change.kind === "printStyleRemove") {
        if (index >= printStyles.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (printStyles[index] !== change.style) return fail(`${where}: その位置の印刷スタイルが、削除しようとしたスタイルと一致しません: ${change.style.name}`);
        printStyles.splice(index, 1);
        continue;
      }
      const style = change.kind === "printStyleAdd" ? change.style : change.after;
      if (change.kind === "printStyleAdd") {
        if (index > printStyles.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (printStyles.length >= MAX_PRINT_STYLES) return fail(`${where}: 印刷スタイルが多すぎます(${MAX_PRINT_STYLES} 個まで)`);
      } else {
        if (index >= printStyles.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (printStyles[index] !== change.before) return fail(`${where}: その位置の印刷スタイルが、置き換えようとしたスタイルと一致しません: ${change.before.name}`);
      }
      const key = style.name.toUpperCase();
      // 名前は、作る画面・ファイルの読み込みと同じ決まり(前後の空白・長さ・制御文字・内蔵の名前)。整えた名前と同じでなければ断る
      const checkedName = validatePrintStyleName(style.name, []);
      if (!checkedName.ok || checkedName.value !== style.name) return fail(`${where}: 印刷スタイルの名前が正しくありません: ${style.name}`);
      if (printStyles.some((s, i) => (change.kind === "printStyleAdd" || i !== index) && s.name.toUpperCase() === key)) return fail(`${where}: 印刷スタイルの名前がすでに使われています: ${style.name}`);
      const bad = printStyleProblem(style);
      if (bad !== null) return fail(`${where}: ${bad}`);
      if (change.kind === "printStyleAdd") printStyles.splice(index, 0, style);
      else printStyles[index] = style;
      continue;
    }
    if (change.kind === "projectInfo") {
      if (change.before !== (projectInfo ?? document.projectInfo)) return fail(`${where}: 案件情報が、変更の前と一致しません`);
      const bad = projectInfoProblem(change.after);
      if (bad !== null) return fail(`${where}: ${bad}`);
      projectInfo = change.after;
      continue;
    }
    if (change.kind === "machines") {
      if (change.before !== (machines ?? document.machines)) return fail(`${where}: 機械の表が、変更の前と一致しません`);
      const bad = machinesProblem(change.after);
      if (bad !== null) return fail(`${where}: ${bad}`);
      machines = change.after;
      continue;
    }
    if (change.kind === "equipmentList") {
      if (change.before !== (equipmentList ?? document.equipmentList)) return fail(`${where}: 設備一覧の設定が、変更の前と一致しません`);
      const bad = equipmentListProblem(change.after);
      if (bad !== null) return fail(`${where}: ${bad}`);
      equipmentList = change.after;
      continue;
    }
    if (change.kind === "revisions") {
      if (change.before !== (revisions ?? document.revisions)) return fail(`${where}: 改訂の表が、変更の前と一致しません`);
      const bad = revisionsProblem(change.after);
      if (bad !== null) return fail(`${where}: ${bad}`);
      revisions = change.after;
      continue;
    }
    if (change.kind === "constraints") {
      if (change.before !== (constraints ?? document.constraints)) return fail(`${where}: 拘束の表が、変更の前と一致しません`);
      // 形だけを確かめる(線があるかは、すべて適用したあとに checkConstraints で確かめる)
      const bad = constraintsProblem(change.after);
      if (bad !== null) return fail(`${where}: ${bad}`);
      constraints = change.after;
      continue;
    }
    if (change.kind === "layoutAdd" || change.kind === "layoutRemove" || change.kind === "layoutReplace") {
      if (layouts === null) layouts = document.layouts.slice();
      const index = change.index;
      if (!Number.isInteger(index) || index < 0) return fail(`${where}: 位置が正しくありません: ${index}`);
      if (change.kind === "layoutAdd") {
        if (index > layouts.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (layouts.some((l) => l.name.toUpperCase() === change.layout.name.toUpperCase())) return fail(`${where}: レイアウトの名前がすでに使われています: ${change.layout.name}`);
        const bad = layoutProblem(change.layout);
        if (bad !== null) return fail(`${where}: ${bad}`);
        layouts.splice(index, 0, change.layout);
      } else if (change.kind === "layoutRemove") {
        if (index >= layouts.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (layouts[index] !== change.layout) return fail(`${where}: その位置のレイアウトが、削除しようとしたレイアウトと一致しません: ${change.layout.name}`);
        layouts.splice(index, 1);
      } else {
        if (index >= layouts.length) return fail(`${where}: 位置が範囲外です: ${index}`);
        if (layouts[index] !== change.before) return fail(`${where}: その位置のレイアウトが、置き換えようとしたレイアウトと一致しません: ${change.before.name}`);
        if (layouts.some((l, i) => i !== index && l.name.toUpperCase() === change.after.name.toUpperCase())) return fail(`${where}: レイアウトの名前がすでに使われています: ${change.after.name}`);
        const bad = layoutProblem(change.after);
        if (bad !== null) return fail(`${where}: ${bad}`);
        layouts[index] = change.after;
      }
      continue;
    }
    if (change.kind === "ltScale") {
      const current = ltScale ?? document.ltScale;
      if (current !== change.before) return fail(`${where}: 線種尺度が、変更の前の値と一致しません: ${current}`);
      if (!(change.after > 0) || !Number.isFinite(change.after)) return fail(`${where}: 線種尺度が正しくありません: ${change.after}`);
      ltScale = change.after;
      continue;
    }

    if (change.kind === "move") {
      const { from, to } = change;
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0) {
        return fail(`${where}: 位置が正しくありません: ${from} → ${to}`);
      }
      if (from >= entities.length || to >= entities.length) return fail(`${where}: 位置が範囲外です: ${from} → ${to}`);
      if (entities[from] !== change.entity) return fail(`${where}: その位置の図形が、移動しようとした図形と一致しません: ${change.entity.id}`);
      entities.splice(from, 1);
      entities.splice(to, 0, change.entity);
      continue;
    }

    const index = change.index;
    if (!Number.isInteger(index) || index < 0) return fail(`${where}: 位置が正しくありません: ${index}`);

    if (change.kind === "add") {
      if (index > entities.length) return fail(`${where}: 位置が範囲外です: ${index}`);
      const id = change.entity.id;
      if (isPresent(id)) return fail(`${where}: 図形IDがすでに使われています: ${id}`);
      if (!structural && !layerExists(change.entity.layer)) {
        return fail(`${where}: レイヤーが存在しません: ${change.entity.layer}`);
      }
      entities.splice(index, 0, change.entity);
      presence.set(id, true);
      // 新しく作る図形のIDと、今後払い出すIDが重ならないようにする
      const counter = parseNewEntityCounter(id);
      if (counter !== null && counter >= nextNewId) nextNewId = counter + 1;
    } else if (change.kind === "remove") {
      if (index >= entities.length) return fail(`${where}: 位置が範囲外です: ${index}`);
      if (entities[index] !== change.entity) return fail(`${where}: その位置の図形が、削除しようとした図形と一致しません: ${change.entity.id}`);
      entities.splice(index, 1);
      presence.set(change.entity.id, false);
    } else {
      if (index >= entities.length) return fail(`${where}: 位置が範囲外です: ${index}`);
      if (change.before.id !== change.after.id) {
        return fail(`${where}: 置き換えで図形IDは変えられません: ${change.before.id} → ${change.after.id}`);
      }
      if (entities[index] !== change.before) return fail(`${where}: その位置の図形が、置き換えようとした図形と一致しません: ${change.before.id}`);
      if (!structural && change.after.layer !== change.before.layer && !layerExists(change.after.layer)) {
        return fail(`${where}: レイヤーが存在しません: ${change.after.layer}`);
      }
      entities[index] = change.after;
    }
  }

  if (structural && layers !== null) {
    // どの図形も、存在するレイヤーに属していること(使用中のレイヤーの削除・名前変更の食い違いを、ここで止める)
    const names = new Set(layers.map((l) => l.name));
    for (const entity of entities) {
      if (!names.has(entity.layer)) return fail(`図形 ${entity.id} が、存在しないレイヤーを参照することになります: ${entity.layer}`);
    }
  }
  if (printStyles !== null || layouts !== null || (structural && layers !== null)) {
    // 印刷スタイルのレイヤーの上書きは、あるレイヤーを指す。レイアウトの印刷スタイルは、あるスタイル(内蔵を含む)を指す
    // (どちらも、プロジェクトファイルを読むときに確かめる。ここで止めないと、保存したファイルを開けなくなる)
    const finalStyles = printStyles ?? document.printStyles;
    const layerNames = layers === null ? null : new Set(layers.map((l) => l.name));
    const hasLayer = (name: string) => (layerNames === null ? document.layerIndexByName.has(name) : layerNames.has(name));
    for (const style of finalStyles) {
      for (const rule of style.layers) {
        if (!hasLayer(rule.layer)) return fail(`印刷スタイル「${style.name}」が、存在しないレイヤーを参照することになります: ${rule.layer}`);
      }
    }
    for (const layout of layouts ?? document.layouts) {
      if (layout.printStyle !== undefined && findPrintStyle(finalStyles, layout.printStyle) === undefined) {
        return fail(`レイアウト「${layout.name}」が、存在しない印刷スタイルを参照することになります: ${layout.printStyle}`);
      }
    }
  }
  if (layouts !== null || blocks !== null) {
    // 表題欄は、ブロック表にあるブロックを指す(名前の変更・削除で、食い違わないように)
    const blockNames = new Set((blocks ?? document.blocks).map((block) => block.name.toUpperCase()));
    for (const layout of layouts ?? document.layouts) {
      if (layout.titleBlock !== undefined && !blockNames.has(layout.titleBlock.block.toUpperCase())) {
        return fail(`レイアウト「${layout.name}」の表題欄が、存在しないブロックを参照することになります: ${layout.titleBlock.block}`);
      }
    }
  }
  return {
    ok: true,
    entities,
    nextNewId,
    ...(layers === null ? {} : { layers }),
    ...(ltScale === undefined ? {} : { ltScale }),
    ...(groups === null ? {} : { groups }),
    ...(blocks === null ? {} : { blocks }),
    ...(references === null ? {} : { references }),
    ...(layouts === null ? {} : { layouts }),
    ...(printStyles === null ? {} : { printStyles }),
    ...(projectInfo === null ? {} : { projectInfo }),
    ...(machines === null ? {} : { machines }),
    ...(equipmentList === null ? {} : { equipmentList }),
    ...(revisions === null ? {} : { revisions }),
    ...(constraints === null ? {} : { constraints }),
  };
}

/** レイアウトの中身の確かめ(名前が空でない・ビューポートの数・ID が重ならない・位置・大きさ・尺度。プロジェクトファイルを読むときと同じ決まり)。問題が無ければ null */
function layoutProblem(layout: CadLayout): string | null {
  if (layout.name.trim() === "") return "レイアウトの名前が空です";
  if (layout.viewports.length > MAX_VIEWPORTS) return `レイアウト「${layout.name}」のビューポートが多すぎます(${MAX_VIEWPORTS} 個まで)`;
  const ids = new Set<string>();
  for (const viewport of layout.viewports) {
    if (ids.has(viewport.id)) return `レイアウト「${layout.name}」のビューポートの ID が重なります: ${viewport.id}`;
    ids.add(viewport.id);
    const bad = viewportProblem(viewport);
    if (bad !== null) return `レイアウト「${layout.name}」: ${bad}`;
  }
  if (layout.frame !== undefined && (typeof layout.frame !== "object" || layout.frame === null || typeof layout.frame.binding !== "boolean")) return `レイアウト「${layout.name}」の図枠の設定が正しくありません`;
  const titleBlock = titleBlockProblem(layout.titleBlock, MAX_LAYOUT_COORDINATE);
  if (titleBlock !== null) return `レイアウト「${layout.name}」: ${titleBlock}`;
  const values = attributeValuesError(layout.titleBlock?.attributes);
  if (values !== null) return `レイアウト「${layout.name}」の表題欄: ${values}`;
  const revisionTable = revisionTableProblem(layout.revisionTable, MAX_LAYOUT_COORDINATE);
  if (revisionTable !== null) return `レイアウト「${layout.name}」: ${revisionTable}`;
  if (layout.sheetInfo !== undefined) {
    const sheet = sheetInfoProblem(layout.sheetInfo);
    if (sheet !== null) return `レイアウト「${layout.name}」: ${sheet}`;
  }
  return null;
}
