// ブロック(Phase 20a)の作成・挿入・分解・独立化・定義の直し・名前と分類の変更・削除を、図面に適用する。
// React にも画面にも依存しない。どれも、DocumentSession.apply を通る1つの変更(Undo は1段階)。
//
// 定義を直すときは、新しい定義のオブジェクトを作り、ブロック表の定義を置き換え、その名前の参照(図面の参照・ほかの定義の中の入れ子の参照)を、
// すべて新しい定義へ向け直す(cascadeBlocks)。参照は、定義を指すだけなので、定義を直すと、配置済みの参照が、すべて変わる。
import { effectiveBlock, isStretched, prunedParametric, sameRules, syncParameters } from "../../core/block/parametric";
import { blockUses, definitionPoint, expandInsert, inheritFromInsert, insertMatrix, isXref, leafCountOf, MAX_BLOCK_LEAVES } from "../../core/block/blockGeometry";
import {
  findBasePoint,
  MAX_BASE_POINTS,
  uniqueBlockName,
  validateBasePointName,
  validateBlockCategory,
  validateBlockName,
  validateInsertScale,
} from "../../core/block/blockRules";
import { attributeDefinitionsOf, attributeRulesError, attributeShown, initialAttributes, syncAttributes, attributeValuesError } from "../../core/block/blockAttributes";
import type { Change } from "../../core/history";
import { getBlock, getEntity, indexOfEntity } from "../../core/model";
import type { CadDocument, EntityId } from "../../core/model";
import type { CadBlock, CadBlockParametric, CadEntity, CadInsert, CadParametricPartRule, LineDash, Point2D } from "../../types/cad";
import { resolveEditTargets } from "./editability";
import type { Editability } from "./editability";
import type { DocumentSession } from "./documentSession";
import { movedEntity } from "./editing";
import type { EditOutcome } from "./editing";

const fail = (message: string): EditOutcome => ({ ok: false, message });
const keyOf = (name: string): string => name.toUpperCase();

/** 新しい参照の、レイヤー・色・線種・線の太さ(現在のレイヤーに描く図形と同じ。画面の側が、描く先から作る) */
export type InsertStyle = { layer: string; color: string; lineDash?: LineDash; lineWeight?: number; byLayer?: number };

/**
 * 寸法から、関連付け(refs)を除いたもの(定義の中・分解した図形では、参照を追わないため)。
 * 参照から、非表示の機械の図の目印(machineHidden。Phase 28)も除く(ブロックの中に、見えない参照を作らない)
 */
function plain(entity: CadEntity): CadEntity {
  if (entity.type === "INSERT" && entity.machineHidden === true) {
    const { machineHidden: _hidden, ...rest } = entity;
    void _hidden;
    return rest;
  }
  if (entity.type !== "DIMENSION" || entity.refs === undefined) return entity;
  const { refs: _refs, ...rest } = entity;
  void _refs;
  return rest;
}

/** 定義の中身を展開した図形の数が、上限を超えるときの理由(超えなければ null)。入れ子の参照を重ねて、数が掛け算で増える定義を作らせない */
function tooManyLeaves(contents: readonly CadEntity[]): string | null {
  const count = leafCountOf(contents);
  return count > MAX_BLOCK_LEAVES ? `入れ子を展開すると図形が ${count.toLocaleString()} 個になり、上限(${MAX_BLOCK_LEAVES.toLocaleString()} 個)を超えます` : null;
}

/** 定義を、入れ子の内側から順に並べる(中身の参照が指す定義を、先に) */
function innerFirst(blocks: readonly CadBlock[]): CadBlock[] {
  const byKey = new Map(blocks.map((block) => [keyOf(block.name), block]));
  const order: CadBlock[] = [];
  const state = new Map<string, 1 | 2>();
  const visit = (block: CadBlock): void => {
    const key = keyOf(block.name);
    if (state.get(key) !== undefined) return;
    state.set(key, 1);
    for (const entity of block.entities) {
      if (entity.type !== "INSERT") continue;
      const inner = byKey.get(keyOf(entity.block.name));
      if (inner !== undefined && state.get(keyOf(inner.name)) === undefined) visit(inner);
    }
    state.set(key, 2);
    order.push(block);
  };
  for (const block of blocks) visit(block);
  return order;
}

/**
 * 定義を置き換えたとき(replaced: 古い名前[大文字] → 新しい定義)・定義の中身を一律に変えるとき(mapContent)の、ブロック表の変更と、参照の向け直し。
 * 定義を内側から順に見て、中身の参照が指す定義が変わったものも、新しい定義にする(入れ子の連鎖)。
 * 戻り値: changes = ブロック表の置き換え。repoint = 図面の図形を、新しい定義へ向け直す関数(変わらなければ、同じ図形)。updated = 変わった定義。
 */
export function cascadeBlocks(
  document: CadDocument,
  replaced: ReadonlyMap<string, CadBlock>,
  mapContent?: (entity: CadEntity) => CadEntity,
): { changes: Change[]; repoint: (entity: CadEntity) => CadEntity; updated: ReadonlyMap<string, CadBlock> } {
  const updated = new Map<string, CadBlock>();
  const changes: Change[] = [];
  const retarget = (entity: CadEntity): CadEntity => {
    if (entity.type !== "INSERT") return entity;
    const next = updated.get(keyOf(entity.block.name));
    // 属性の値も、新しい定義の属性定義にそろえる(Phase 20d。同じタグの値は残し、新しいタグは既定値、無くなったタグは外す)
    // パラメトリックなブロックの値(Phase 27)も、新しい定義のパラメータにそろえる
    return next === undefined ? entity : syncParameters(syncAttributes({ ...entity, block: next }));
  };
  for (const block of innerFirst(document.blocks)) {
    const start = replaced.get(keyOf(block.name)) ?? block;
    let changed = start !== block;
    const entities = start.entities.map((entity) => {
      const mapped = retarget(mapContent === undefined ? entity : mapContent(entity));
      if (mapped !== entity) changed = true;
      return mapped;
    });
    if (!changed) continue;
    const next: CadBlock = { ...start, entities };
    updated.set(keyOf(block.name), next);
    changes.push({ kind: "blockReplace", before: block, after: next, index: document.blocks.indexOf(block) });
  }
  return { changes, repoint: retarget, updated };
}

/** 図面の図形のうち、定義が変わった参照を、新しい定義へ向け直す置き換え(map を渡すと、それも当てる。変わらない図形は入れない) */
export function replacesForAll(document: CadDocument, map: (entity: CadEntity) => CadEntity): Change[] {
  const changes: Change[] = [];
  const entities = document.entities;
  for (let i = 0; i < entities.length; i++) {
    const before = entities[i];
    const after = map(before);
    if (after !== before) changes.push({ kind: "replace", before, after, index: i });
  }
  return changes;
}

/** ブロック名に使えない名前(ブロック・外部参照の名前。Phase 23: 外部参照と同じ名前のブロックは作れない) */
export function takenBlockNames(document: CadDocument): ReadonlyArray<{ name: string }> {
  return document.references.length === 0 ? document.blocks : [...document.blocks, ...document.references];
}

/** 外部参照を除いた理由(ブロックの操作の対象にしない。Phase 23) */
export const XREF_NOT_BLOCK_REASON = "外部参照は、ブロックの操作の対象にできません";

/** ブロックの参照の数(図面の参照だけ。定義の中の入れ子は、usedIn に名前を集める) */
export function blockUsage(document: CadDocument): Map<string, { references: number; usedIn: string[]; titleBlockOf: string[] }> {
  const usage = new Map<string, { references: number; usedIn: string[]; titleBlockOf: string[] }>();
  for (const block of document.blocks) usage.set(keyOf(block.name), { references: 0, usedIn: [], titleBlockOf: [] });
  // 表題欄として使っているレイアウト(Phase 26)
  for (const layout of document.layouts) if (layout.titleBlock !== undefined) usage.get(keyOf(layout.titleBlock.block))?.titleBlockOf.push(layout.name);
  for (const entity of document.entities) {
    if (entity.type === "INSERT") {
      const entry = usage.get(keyOf(entity.block.name));
      if (entry !== undefined) entry.references++;
    }
  }
  for (const block of document.blocks) {
    const inner = new Set<string>();
    for (const entity of block.entities) if (entity.type === "INSERT") inner.add(keyOf(entity.block.name));
    for (const key of inner) usage.get(key)?.usedIn.push(block.name);
  }
  return usage;
}

/** 選んだ図形を、描画順に並べる(存在しないものは除く) */
function inDrawingOrder(document: CadDocument, ids: readonly EntityId[]): Array<{ entity: CadEntity; index: number }> {
  return [...new Set(ids)]
    .map((id) => ({ entity: getEntity(document, id), index: indexOfEntity(document, id) }))
    .filter((item): item is { entity: CadEntity; index: number } => item.entity !== undefined)
    .sort((a, b) => a.index - b.index);
}

function insertEntity(id: EntityId, block: CadBlock, position: Point2D, scale: number, rotation: number, style: InsertStyle, values?: Readonly<Record<string, string>>): CadInsert {
  const attributes = initialAttributes(block, values);
  return {
    id,
    type: "INSERT",
    layer: style.layer,
    color: style.color,
    ...(style.lineDash === undefined ? {} : { lineDash: style.lineDash }),
    ...(style.lineWeight === undefined ? {} : { lineWeight: style.lineWeight }),
    ...(style.byLayer === undefined ? {} : { byLayer: style.byLayer }),
    block,
    position: { x: position.x, y: position.y },
    rotation,
    scale,
    ...(attributes === undefined ? {} : { attributes }),
  };
}

export type CreateBlockInput = {
  name: string;
  basePoint: Point2D;
  /** 分類(空・null なら、分類なし) */
  category: string | null;
  /** true なら、同じ名前の定義を、選んだ図形で置き換える(再定義)。false で、同じ名前があれば断る */
  redefine: boolean;
  style: InsertStyle;
};

/**
 * 選んだ図形(編集できるもの)で、ブロックを作り、元の図形を、その参照(基準点の位置・倍率1・回転0)に置き換える。
 * 参照は、選んだ図形のうち、いちばん前面の図形の位置に置く。redefine なら、同じ名前の定義を置き換え、その名前の参照をすべて変える。
 */
export function createBlock(session: DocumentSession, editability: Editability, ids: readonly EntityId[], input: CreateBlockInput): EditOutcome {
  const document = session.document;
  if (!Number.isFinite(input.basePoint.x) || !Number.isFinite(input.basePoint.y)) return fail("ブロックを作れませんでした: 基準点が正しくありません");
  const existing = getBlock(document, input.name.trim());
  if (existing !== undefined && !input.redefine) return fail(`ブロックを作れませんでした: ブロック「${existing.name}」は、すでにあります`);
  const name = existing !== undefined ? { ok: true as const, value: existing.name } : validateBlockName(input.name, takenBlockNames(document));
  if (!name.ok) return fail(`ブロックを作れませんでした: ${name.error}`);
  const category = validateBlockCategory(input.category ?? "");
  if (!category.ok) return fail(`ブロックを作れませんでした: ${category.error}`);
  const targets = resolveEditTargets(editability, ids);
  const members = inDrawingOrder(document, targets.editable);
  if (members.length === 0) return fail(`ブロックを作れませんでした: 編集できる図形が選ばれていません${targets.reason === null ? "" : `(${targets.reason})`}`);
  if (members.some((member) => isXref(member.entity))) return fail("ブロックを作れませんでした: 外部参照は、ブロックに入れられません(外部参照を選択から外してください)");
  const contents = members.map((member) => plain(member.entity));
  if (existing !== undefined && blockUses(contents, existing.name)) return fail(`ブロックを作れませんでした: 選んだ図形に、ブロック「${existing.name}」自身の参照が含まれています`);
  const tooMany = tooManyLeaves(contents);
  if (tooMany !== null) return fail(`ブロックを作れませんでした: ${tooMany}`);
  const attributeError = attributeRulesError(contents);
  if (attributeError !== null) return fail(`ブロックを作れませんでした: ${attributeError}`);
  const block: CadBlock = {
    name: name.value,
    ...(category.value === null ? {} : { category: category.value }),
    basePoint: { x: input.basePoint.x, y: input.basePoint.y },
    // 定義し直すときは、名前付きの基準点(Phase 20b。定義の座標)を引き継ぐ(BPOINT で付け直せる)
    ...(existing?.basePoints === undefined ? {} : { basePoints: existing.basePoints }),
    entities: contents,
  };
  // パラメトリックな定義(Phase 27)を定義し直すときは、パラメータを引き継ぐ(中身の図形は新しくなるので、図形ごとのきまりは外れる)
  const parametric = prunedParametric(existing?.parametric, contents);
  if (parametric !== undefined) block.parametric = parametric;
  const removes: Change[] = [];
  for (let k = members.length - 1; k >= 0; k--) removes.push({ kind: "remove", entity: members[k].entity, index: members[k].index });
  const id = session.allocateEntityId();
  let blockChanges: Change[];
  let repoint: (entity: CadEntity) => CadEntity = (entity) => entity;
  let target = block;
  if (existing === undefined) {
    blockChanges = [{ kind: "blockAdd", block, index: document.blocks.length }];
  } else {
    const cascade = cascadeBlocks(document, new Map([[keyOf(existing.name), block]]));
    blockChanges = cascade.changes;
    repoint = cascade.repoint;
    target = cascade.updated.get(keyOf(existing.name)) ?? block;
  }
  const insert = insertEntity(id, target, input.basePoint, 1, 0, input.style);
  const at = members[members.length - 1].index - (members.length - 1);
  const removed = new Set(members.map((member) => member.entity.id));
  // 再定義: 残っている参照(選ばなかった参照)を、新しい定義へ向け直す。置き換えの位置は、削除と参照の追加のあとの並びで数える
  const repoints: Change[] = [];
  if (existing !== undefined) {
    const after: CadEntity[] = document.entities.filter((entity) => !removed.has(entity.id));
    after.splice(at, 0, insert);
    for (let i = 0; i < after.length; i++) {
      const before = after[i];
      if (before === insert) continue;
      const next = repoint(before);
      if (next !== before) repoints.push({ kind: "replace", before, after: next, index: i });
    }
  }
  const verb = existing === undefined ? "作成" : "再定義";
  const outcome = session.apply({ label: `ブロック「${block.name}」を${verb}`, changes: [...removes, { kind: "add", entity: insert, index: at }, ...blockChanges, ...repoints] });
  if (!outcome.ok) return fail(`ブロックを作れませんでした: ${outcome.error}`);
  const skipped = targets.skipped > 0 ? `(編集できない図形 ${targets.skipped} 個は除きました)` : "";
  const others = repoints.filter((change) => change.kind === "replace" && change.after.type === "INSERT").length;
  const note = existing !== undefined && others > 0 ? `。ほかの参照 ${others} 個も、新しい定義で描きます` : "";
  const attributeCount = attributeDefinitionsOf(block).length;
  const attributeNote = attributeCount > 0 ? `。属性 ${attributeCount} 個(値は既定値。ATTEDIT で直せます)` : "";
  return { ok: true, message: `ブロック「${block.name}」を${verb}しました(${members.length} 個の図形)${skipped}${note}${attributeNote}` };
}

/** ブロックの参照を、図面に置く(現在のレイヤー・描画順の末尾) */
export function insertBlock(
  session: DocumentSession,
  name: string,
  position: Point2D,
  scale: number,
  rotation: number,
  style: InsertStyle,
  values?: Readonly<Record<string, string>>,
): EditOutcome {
  const block = getBlock(session.document, name.trim());
  if (block === undefined) return fail(`ブロック「${name.trim()}」がありません`);
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return fail("挿入できませんでした: 挿入点が正しくありません");
  const checkedScale = validateInsertScale(scale);
  if (!checkedScale.ok) return fail(`挿入できませんでした: ${checkedScale.error}`);
  if (!Number.isFinite(rotation)) return fail("挿入できませんでした: 回転角が正しくありません");
  const valuesError = attributeValuesError(values);
  if (valuesError !== null) return fail(`挿入できませんでした: ${valuesError}`);
  const insert = insertEntity(session.allocateEntityId(), block, position, checkedScale.value, rotation, style, values);
  const outcome = session.apply({ label: `ブロック「${block.name}」を挿入`, changes: [{ kind: "add", entity: insert, index: session.document.entities.length }] });
  if (!outcome.ok) return fail(`挿入できませんでした: ${outcome.error}`);
  return { ok: true, message: `ブロック「${block.name}」を挿入しました` };
}

/**
 * 参照の中身を、図面の座標へ写した、新しい図形(1段だけ。入れ子の参照は、参照のまま)。
 * レイヤー "0" の中身は、参照のレイヤー・色などを受け継ぐ(見た目が変わらない)。寸法の関連付けは外す。
 * 取り込んだ図形から作った中身は、元データとの対応(sourceRecord)に、参照の変換を合成して引き継ぐ(複写と同じ)。
 * 属性定義は、参照の値の文字(属性定義の印は外す)になる(AutoCAD の BURST と同じ。非表示・空の値の属性は、残さない)。
 */
function explodedChildren(insert: CadInsert): CadEntity[] {
  const matrix = insertMatrix(insert);
  const children: CadEntity[] = [];
  // パラメトリックなブロック(Phase 27)は、いまの寸法の形で分解する
  for (const definitionChild of effectiveBlock(insert).entities) {
    // 属性定義(Phase 20d)は、いまの値の文字になる(非表示・空の値は、残さない)
    const child = attributeShown(definitionChild, insert);
    if (child !== null) children.push(inheritFromInsert(plain(movedEntity(child, matrix)), insert));
  }
  return children;
}

/** 選んだ参照(編集できるもの)を、中身の図形に分解する(参照の位置に、中身の順で入れる)。参照でない図形は、除く */
export function explodeInserts(session: DocumentSession, editability: Editability, ids: readonly EntityId[]): EditOutcome {
  const document = session.document;
  const targets = resolveEditTargets(editability, ids);
  const all = inDrawingOrder(document, targets.editable).filter((item): item is { entity: CadInsert; index: number } => item.entity.type === "INSERT");
  // 外部参照(Phase 23)は分解しない(取り込みは、別の操作)
  const inserts = all.filter((item) => !isXref(item.entity));
  const reason = all.length > inserts.length ? "外部参照は分解できません" : targets.reason;
  if (inserts.length === 0) return fail(`分解できるブロックの参照がありません${reason === null ? "" : `(${reason})`}`);
  // まず、全部の形を作る(写せない中身があれば、ID を払い出す前に断る)
  let shaped: CadEntity[][];
  try {
    shaped = inserts.map((item) => explodedChildren(item.entity));
  } catch (error) {
    return fail(`分解できませんでした: ${error instanceof Error ? error.message : String(error)}`);
  }
  const removes: Change[] = [];
  for (let k = inserts.length - 1; k >= 0; k--) removes.push({ kind: "remove", entity: inserts[k].entity, index: inserts[k].index });
  const adds: Change[] = [];
  let added = 0;
  inserts.forEach((item, k) => {
    // 参照を取り除いたあとの並びでの、参照の位置(前にある参照の分だけ前へずれる)に、それまでに入れた中身の分を足す
    let at = item.index - k + added;
    for (const child of shaped[k]) {
      adds.push({ kind: "add", entity: { ...child, id: session.allocateEntityId() } as CadEntity, index: at++ });
      added++;
    }
  });
  const outcome = session.apply({ label: `ブロックの参照を分解(${inserts.length}個)`, changes: [...removes, ...adds] });
  if (!outcome.ok) return fail(`分解できませんでした: ${outcome.error}`);
  const xrefs = all.length - inserts.length;
  const skipped = targets.editable.length - all.length;
  const notes = `${skipped > 0 ? `(参照でない図形 ${skipped} 個は除きました)` : ""}${xrefs > 0 ? `(外部参照 ${xrefs} 個は分解できないため除きました)` : ""}`;
  return { ok: true, message: `ブロックの参照 ${inserts.length} 個を分解しました(${added} 個の図形)${notes}` };
}

/**
 * 選んだ参照(編集できるもの)を、元の定義から独立させる: 定義の写しを、新しい名前(元の名前_1 など)で作り、選んだ参照をそちらへ向ける。
 * 同じ定義の参照をいくつか選んだときは、それらで1つの写しを共有する。元の定義を直しても、独立させた参照は変わらない。
 */
export function makeIndependent(session: DocumentSession, editability: Editability, ids: readonly EntityId[]): EditOutcome {
  const document = session.document;
  const targets = resolveEditTargets(editability, ids);
  const all = inDrawingOrder(document, targets.editable).filter((item): item is { entity: CadInsert; index: number } => item.entity.type === "INSERT");
  const inserts = all.filter((item) => !isXref(item.entity));
  const reason = all.length > inserts.length ? XREF_NOT_BLOCK_REASON : targets.reason;
  if (inserts.length === 0) return fail(`独立させるブロックの参照がありません${reason === null ? "" : `(${reason})`}`);
  const taken = new Set(takenBlockNames(document).map((block) => keyOf(block.name)));
  const copies = new Map<string, CadBlock>();
  const changes: Change[] = [];
  for (const { entity } of inserts) {
    const key = keyOf(entity.block.name);
    if (copies.has(key)) continue;
    const name = uniqueBlockName(entity.block.name, taken);
    taken.add(keyOf(name));
    const copy: CadBlock = { ...entity.block, name };
    copies.set(key, copy);
    changes.push({ kind: "blockAdd", block: copy, index: document.blocks.length + copies.size - 1 });
  }
  for (const { entity, index } of inserts) changes.push({ kind: "replace", before: entity, after: { ...entity, block: copies.get(keyOf(entity.block.name)) as CadBlock }, index });
  const outcome = session.apply({ label: `ブロックの参照を独立(${inserts.length}個)`, changes });
  if (!outcome.ok) return fail(`独立させられませんでした: ${outcome.error}`);
  const names = [...copies.values()].map((block) => `「${block.name}」`).join("");
  return { ok: true, message: `ブロックの参照 ${inserts.length} 個を、新しい定義 ${names} に独立させました(元の定義を直しても、変わりません)` };
}

/** 定義の中身を、entities に置き換える(ブロック編集 BEDIT の保存)。その名前の参照・入れ子は、すべて新しい定義で描く */
export function redefineBlockContents(session: DocumentSession, name: string, entities: readonly CadEntity[], rules?: Readonly<Record<string, CadParametricPartRule>>): EditOutcome {
  const document = session.document;
  const block = getBlock(document, name);
  if (block === undefined) return fail(`ブロック「${name}」がありません(削除された可能性があります)`);
  if (entities === block.entities && (rules === undefined || sameRules(rules, block.parametric?.rules))) return fail("変更がありません");
  const contents = entities.map(plain);
  if (blockUses(contents, block.name)) return fail(`保存できませんでした: ブロック「${block.name}」の中に、ブロック「${block.name}」自身の参照を置くことはできません`);
  const tooMany = tooManyLeaves(contents);
  if (tooMany !== null) return fail(`保存できませんでした: ${tooMany}`);
  const attributeError = attributeRulesError(contents);
  if (attributeError !== null) return fail(`保存できませんでした: ${attributeError}`);
  // パラメトリックなブロック(Phase 27)は、消した図形のきまりを外す
  // 部品のきまり(BRULE。Phase 27b)は、ブロック編集の最中の作業コピーで置き換える(無ければ、いまのきまりのまま)
  const withRules: CadBlockParametric | undefined = block.parametric === undefined || rules === undefined ? block.parametric : replaceRules(block.parametric, rules);
  const parametric = prunedParametric(withRules, contents);
  const redefined: CadBlock = { ...block, entities: contents, ...(parametric === undefined ? {} : { parametric }) };
  if (parametric === undefined) delete (redefined as { parametric?: unknown }).parametric;
  const cascade = cascadeBlocks(document, new Map([[keyOf(block.name), redefined]]));
  const repoints = replacesForAll(document, cascade.repoint);
  const outcome = session.apply({ label: `ブロック「${block.name}」を編集`, changes: [...cascade.changes, ...repoints] });
  if (!outcome.ok) return fail(`保存できませんでした: ${outcome.error}`);
  const count = repoints.length;
  return { ok: true, message: `ブロック「${block.name}」を保存しました(${contents.length} 個の図形${count > 0 ? `。参照 ${count} 個に反映しました` : ""})` };
}

/** ブロックの名前を変える(参照・入れ子も、新しい名前の定義を指す) */
export function renameBlock(session: DocumentSession, from: string, to: string): EditOutcome {
  const document = session.document;
  const block = getBlock(document, from);
  if (block === undefined) return fail(`ブロック「${from}」がありません`);
  const name = validateBlockName(to, takenBlockNames(document), block.name);
  if (!name.ok) return fail(`名前を変えられませんでした: ${name.error}`);
  if (name.value === block.name) return fail("名前が同じです");
  const cascade = cascadeBlocks(document, new Map([[keyOf(block.name), { ...block, name: name.value }]]));
  // 表題欄として使っているレイアウトも、新しい名前を指す(同じ変更。Undo は1段階)
  const layoutChanges: Change[] = [];
  document.layouts.forEach((layout, index) => {
    if (layout.titleBlock === undefined || keyOf(layout.titleBlock.block) !== keyOf(block.name)) return;
    layoutChanges.push({ kind: "layoutReplace", before: layout, after: { ...layout, titleBlock: { ...layout.titleBlock, block: name.value } }, index });
  });
  const outcome = session.apply({ label: `ブロック「${block.name}」を「${name.value}」に名前変更`, changes: [...cascade.changes, ...replacesForAll(document, cascade.repoint), ...layoutChanges] });
  if (!outcome.ok) return fail(`名前を変えられませんでした: ${outcome.error}`);
  return { ok: true, message: `ブロック「${block.name}」を「${name.value}」に変えました` };
}

/** ブロックの分類を変える(空なら、分類なし) */
export function setBlockCategory(session: DocumentSession, name: string, categoryText: string): EditOutcome {
  const document = session.document;
  const block = getBlock(document, name);
  if (block === undefined) return fail(`ブロック「${name}」がありません`);
  const category = validateBlockCategory(categoryText);
  if (!category.ok) return fail(`分類を変えられませんでした: ${category.error}`);
  if ((block.category ?? null) === category.value) return fail("分類が同じです");
  const { category: _old, ...rest } = block;
  void _old;
  const next: CadBlock = category.value === null ? rest : { ...rest, category: category.value };
  const cascade = cascadeBlocks(document, new Map([[keyOf(block.name), next]]));
  const outcome = session.apply({ label: `ブロック「${block.name}」の分類を変更`, changes: [...cascade.changes, ...replacesForAll(document, cascade.repoint)] });
  if (!outcome.ok) return fail(`分類を変えられませんでした: ${outcome.error}`);
  return { ok: true, message: category.value === null ? `ブロック「${block.name}」の分類を外しました` : `ブロック「${block.name}」の分類を「${category.value}」にしました` };
}

/** 使われていないブロックの定義を削除する(参照がある・ほかの定義の中で使われているものは、断る) */
export function deleteBlock(session: DocumentSession, name: string): EditOutcome {
  const document = session.document;
  const block = getBlock(document, name);
  if (block === undefined) return fail(`ブロック「${name}」がありません`);
  const usage = blockUsage(document).get(keyOf(block.name));
  if (usage !== undefined && usage.references > 0) return fail(`ブロック「${block.name}」は、参照が ${usage.references} 個あるため、削除できません(先に、参照を削除するか、分解してください)`);
  if (usage !== undefined && usage.usedIn.length > 0) return fail(`ブロック「${block.name}」は、ブロック ${usage.usedIn.map((n) => `「${n}」`).join("")} の中で使われているため、削除できません`);
  if (usage !== undefined && usage.titleBlockOf.length > 0) return fail(`ブロック「${block.name}」は、レイアウト ${usage.titleBlockOf.map((n) => `「${n}」`).join("")} の表題欄に使われているため、削除できません(先に、表題欄を外すか差し替えてください)`);
  const outcome = session.apply({ label: `ブロック「${block.name}」を削除`, changes: [{ kind: "blockRemove", block, index: document.blocks.indexOf(block) }] });
  if (!outcome.ok) return fail(`削除できませんでした: ${outcome.error}`);
  return { ok: true, message: `ブロック「${block.name}」を削除しました` };
}

/** 部品のきまりを、置き換えた設定(空なら、きまりの欄ごと外す) */
function replaceRules(parametric: CadBlockParametric, rules: Readonly<Record<string, CadParametricPartRule>>): CadBlockParametric {
  // "auto" は、きまりが無いのと同じ(例外の解除)なので、書かない
  const kept = Object.entries(rules)
    .map(([id, rule]): [string, CadParametricPartRule] => [id, { ...(rule.x === undefined || rule.x === "auto" ? {} : { x: rule.x }), ...(rule.y === undefined || rule.y === "auto" ? {} : { y: rule.y }) }])
    .filter(([, rule]) => rule.x !== undefined || rule.y !== undefined);
  const { rules: _old, ...rest } = parametric;
  void _old;
  return kept.length === 0 ? rest : { ...rest, rules: Object.fromEntries(kept) };
}

/** 定義を next に置き換え、その名前の参照・入れ子を、すべて新しい定義へ向け直す、1つの変更を適用する */
export function applyRedefinition(session: DocumentSession, block: CadBlock, next: CadBlock, label: string): { ok: true } | { ok: false; error: string } {
  const document = session.document;
  const cascade = cascadeBlocks(document, new Map([[keyOf(block.name), next]]));
  const outcome = session.apply({ label, changes: [...cascade.changes, ...replacesForAll(document, cascade.repoint)] });
  return outcome.ok ? { ok: true } : { ok: false, error: outcome.error };
}

/**
 * 名前付きの基準点(Phase 20b)を、置いた参照の上で指示した点に付ける(BPOINT)。点は、参照の変換を戻して、定義の座標で持つ
 * (同じブロックの、どの参照でも、同じ位置に付く)。replace なら、同じ名前の点を置き換える(false で、同じ名前があれば断る)。
 */
export function addBasePoint(session: DocumentSession, editability: Editability, insertId: EntityId, name: string, world: Point2D, replace: boolean): EditOutcome {
  const document = session.document;
  const insert = getEntity(document, insertId);
  if (insert === undefined || insert.type !== "INSERT") return fail("基準点を付けられませんでした: ブロックの参照が見つかりません");
  if (isXref(insert)) return fail(`基準点を付けられませんでした: ${XREF_NOT_BLOCK_REASON}`);
  const why = editability.reasonFor(insertId);
  if (why !== null) return fail(`基準点を付けられませんでした: ${why}`);
  const block = getBlock(document, insert.block.name);
  if (block === undefined || block !== insert.block) return fail(`基準点を付けられませんでした: ブロック「${insert.block.name}」がありません`);
  if (!Number.isFinite(world.x) || !Number.isFinite(world.y)) return fail("基準点を付けられませんでした: 点が正しくありません");
  // 寸法を変えた参照の上で指示した点は、伸び縮みした形の上の位置なので、定義の座標に戻せない(寸法を作図した長さに戻してから)
  if (isStretched(insert)) return fail("基準点を付けられませんでした: この参照は寸法を変えてあります(寸法を作図した長さに戻してから、指示してください)");
  const point = definitionPoint(insert, world);
  if (point === null) return fail("基準点を付けられませんでした: 参照の倍率から、定義の座標に戻せません");
  const points = block.basePoints ?? [];
  const existing = findBasePoint(block, name);
  if (existing !== undefined && !replace) return fail(`基準点を付けられませんでした: 基準点「${existing.name}」は、すでにあります`);
  const checked = existing !== undefined ? { ok: true as const, value: existing.name } : validateBasePointName(name, points);
  if (!checked.ok) return fail(`基準点を付けられませんでした: ${checked.error}`);
  if (existing === undefined && points.length >= MAX_BASE_POINTS) return fail(`基準点を付けられませんでした: 1つのブロックに付けられる基準点は ${MAX_BASE_POINTS} 個までです`);
  const entry = { name: checked.value, point };
  const nextPoints = existing === undefined ? [...points, entry] : points.map((item) => (item === existing ? entry : item));
  const verb = existing === undefined ? "追加" : "置き換え";
  const applied = applyRedefinition(session, block, { ...block, basePoints: nextPoints }, `ブロック「${block.name}」の基準点「${checked.value}」を${verb}`);
  if (!applied.ok) return fail(`基準点を付けられませんでした: ${applied.error}`);
  return { ok: true, message: `ブロック「${block.name}」に基準点「${checked.value}」を${existing === undefined ? "付けました" : "付け直しました"}(定義の座標 ${formatPoint(point)}。同じブロックの参照すべてで使えます)` };
}

/** 名前付きの基準点の名前を変える */
export function renameBasePoint(session: DocumentSession, blockName: string, from: string, to: string): EditOutcome {
  const block = getBlock(session.document, blockName);
  if (block === undefined) return fail(`ブロック「${blockName}」がありません`);
  const existing = findBasePoint(block, from);
  if (existing === undefined) return fail(`ブロック「${block.name}」に、基準点「${from}」はありません`);
  const checked = validateBasePointName(to, block.basePoints ?? [], existing.name);
  if (!checked.ok) return fail(`名前を変えられませんでした: ${checked.error}`);
  if (checked.value === existing.name) return fail("名前が同じです");
  const nextPoints = (block.basePoints ?? []).map((item) => (item === existing ? { ...item, name: checked.value } : item));
  const applied = applyRedefinition(session, block, { ...block, basePoints: nextPoints }, `ブロック「${block.name}」の基準点「${existing.name}」を名前変更`);
  if (!applied.ok) return fail(`名前を変えられませんでした: ${applied.error}`);
  return { ok: true, message: `ブロック「${block.name}」の基準点「${existing.name}」を「${checked.value}」に変えました` };
}

/** 名前付きの基準点を削除する */
export function deleteBasePoint(session: DocumentSession, blockName: string, name: string): EditOutcome {
  const block = getBlock(session.document, blockName);
  if (block === undefined) return fail(`ブロック「${blockName}」がありません`);
  const existing = findBasePoint(block, name);
  if (existing === undefined) return fail(`ブロック「${block.name}」に、基準点「${name}」はありません`);
  const rest = (block.basePoints ?? []).filter((item) => item !== existing);
  const { basePoints: _old, ...withoutPoints } = block;
  void _old;
  const next: CadBlock = rest.length === 0 ? withoutPoints : { ...withoutPoints, basePoints: rest };
  const applied = applyRedefinition(session, block, next, `ブロック「${block.name}」の基準点「${existing.name}」を削除`);
  if (!applied.ok) return fail(`削除できませんでした: ${applied.error}`);
  return { ok: true, message: `ブロック「${block.name}」の基準点「${existing.name}」を削除しました` };
}

/** 点の表示(小数3桁まで。末尾の0は付けない) */
function formatPoint(point: Point2D): string {
  const f = (value: number): string => String(Number(value.toFixed(3)));
  return `${f(point.x)}, ${f(point.y)}`;
}

/** 参照の中身(1段)。BEDIT などで使う */
export { expandInsert };
