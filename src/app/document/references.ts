// 外部参照(XREF。Phase 23)の編集: 置く(XATTACH)・外す(XDETACH)・表示とロックの切り替え・再読み込み(XRELOAD)・取り込み(XBIND)。React にも画面にも依存しない。
// どの操作も、1つの変更(Undo は1段階)。置いた参照は、ブロックの参照(INSERT)と同じく、移動・回転・尺度の変更・複写・削除ができる。
import { insertMatrix, isXref } from "../../core/block/blockGeometry";
import { validateInsertScale } from "../../core/block/blockRules";
import type { Change } from "../../core/history";
import { getEntity, getReference } from "../../core/model";
import type { CadDocument, EntityId } from "../../core/model";
import { transformEntityGeometry } from "../../core/geometry/transform";
import { bindEntityToLayer, createLayerBinder, sameReferenceIn } from "../../core/reference/referenceRules";
import { isEntityFullyInsideBox, isEntityTouchingBox } from "../../core/selection/Selection";
import { lineTypeKeyOf } from "../../core/style/lineTypes";
import type { CadBlock, CadEntity, CadInsert, CadLayer, CadReference, CadXrefState, Point2D } from "../../types/cad";
import type { InsertStyle } from "./blocks";
import type { DocumentSession } from "./documentSession";
import type { EditOutcome } from "./editing";

const fail = (message: string): EditOutcome => ({ ok: false, message });

/** 外部参照の一覧の1行(パネルの表示用) */
export type ReferenceRow = {
  reference: CadReference;
  /** 図面に置いた参照(描画順) */
  placements: ReadonlyArray<CadInsert & { xref: CadXrefState }>;
};

/** 図面の外部参照と、それぞれを置いた参照 */
export function referenceRows(document: CadDocument): ReferenceRow[] {
  if (document.references.length === 0) return [];
  const byKey = new Map<string, Array<CadInsert & { xref: CadXrefState }>>();
  for (const reference of document.references) byKey.set(reference.name.toUpperCase(), []);
  for (const entity of document.entities) if (isXref(entity)) byKey.get(entity.block.name.toUpperCase())?.push(entity);
  return document.references.map((reference) => ({ reference, placements: byKey.get(reference.name.toUpperCase()) ?? [] }));
}

export type AttachInput = {
  /** 置く外部参照の定義(読み込んだもの)。図面に同じ中身(同じファイル名・同じ印)の定義があれば、そちらを使う(中身を共有する) */
  reference: CadReference;
  position: Point2D;
  scale: number;
  rotation: number;
  style: InsertStyle;
};

/** 外部参照の定義が、図面に無ければ足し、参照を1つ置く(1つの変更) */
export function attachReference(session: DocumentSession, input: AttachInput): EditOutcome {
  const document = session.document;
  if (!Number.isFinite(input.position.x) || !Number.isFinite(input.position.y)) return fail("外部参照を置けませんでした: 挿入点が正しくありません");
  const scale = validateInsertScale(input.scale);
  if (!scale.ok) return fail(`外部参照を置けませんでした: ${scale.error}`);
  if (!Number.isFinite(input.rotation)) return fail("外部参照を置けませんでした: 回転角が正しくありません");
  const existing = sameReferenceIn(document.references, input.reference.fileName, input.reference.fingerprint);
  const reference = existing ?? input.reference;
  const changes: Change[] = [];
  if (existing === undefined) {
    if (getReference(document, reference.name) !== undefined) return fail(`外部参照を置けませんでした: 名前「${reference.name}」は、すでに使われています`);
    changes.push({ kind: "referenceAdd", reference, index: document.references.length });
  }
  const { style } = input;
  const insert: CadInsert = {
    id: session.allocateEntityId(),
    type: "INSERT",
    layer: style.layer,
    color: style.color,
    ...(style.lineDash === undefined ? {} : { lineDash: style.lineDash }),
    ...(style.lineWeight === undefined ? {} : { lineWeight: style.lineWeight }),
    ...(style.byLayer === undefined ? {} : { byLayer: style.byLayer }),
    block: reference.block,
    position: { x: input.position.x, y: input.position.y },
    rotation: input.rotation,
    scale: scale.value,
    xref: { hidden: false, locked: false },
  };
  changes.push({ kind: "add", entity: insert, index: document.entities.length });
  const outcome = session.apply({ label: `外部参照「${reference.name}」を置く`, changes });
  if (!outcome.ok) return fail(`外部参照を置けませんでした: ${outcome.error}`);
  const shared = existing !== undefined ? "(同じファイルの外部参照があるため、中身を共有します)" : "";
  return { ok: true, message: `外部参照「${reference.name}」を置きました(${reference.block.entities.length} 個の図形)${shared}` };
}

/** グループ表から、取り除く図形を抜く変更(グループが空になれば、グループを削除する) */
function groupChangesWithout(document: CadDocument, removed: ReadonlySet<EntityId>): Change[] {
  const changes: Change[] = [];
  let index = 0;
  for (const group of document.groups) {
    const ids = group.ids.filter((id) => !removed.has(id));
    if (ids.length === group.ids.length) {
      index++;
    } else if (ids.length === 0) {
      changes.push({ kind: "groupRemove", group, index });
    } else {
      changes.push({ kind: "groupReplace", before: group, after: { name: group.name, ids }, index });
      index++;
    }
  }
  return changes;
}

/**
 * 外部参照を外す: 置いた参照をすべて取り除き、定義を外部参照の表から除く(1つの変更)。グループからも抜く。
 * 外部参照の表示・ロックは問わない(外部参照そのものを外す操作のため)。ロックされたレイヤーに置いた参照があれば、断る(レイヤーのロックの決まり)
 */
export function detachReference(session: DocumentSession, name: string): EditOutcome {
  const document = session.document;
  const reference = getReference(document, name);
  if (reference === undefined) return fail(`外部参照「${name}」はありません`);
  const removes: Change[] = [];
  const removed = new Set<EntityId>();
  for (let i = document.entities.length - 1; i >= 0; i--) {
    const entity = document.entities[i];
    if (isXref(entity) && entity.block === reference.block) {
      const layer = document.layers[document.layerIndexByName.get(entity.layer) ?? -1];
      if (layer?.locked === true) return fail(`外部参照「${reference.name}」を外せませんでした: レイヤー「${entity.layer}」はロックされています(置いた参照があります)`);
      removes.push({ kind: "remove", entity, index: i });
      removed.add(entity.id);
    }
  }
  const index = document.references.indexOf(reference);
  const outcome = session.apply({
    label: `外部参照「${reference.name}」を外す`,
    changes: [...groupChangesWithout(document, removed), ...removes, { kind: "referenceRemove", reference, index }],
  });
  if (!outcome.ok) return fail(`外部参照を外せませんでした: ${outcome.error}`);
  return { ok: true, message: `外部参照「${reference.name}」を外しました${removed.size > 0 ? `(置いた ${removed.size} 個を取り除きました)` : ""}` };
}

/** 置いた外部参照のうち、ロックされたレイヤーにあるもののレイヤー名(無ければ null) */
function lockedPlacementLayer(document: CadDocument, reference: CadReference): string | null {
  for (const entity of document.entities) {
    if (!isXref(entity) || entity.block !== reference.block) continue;
    const layer = document.layers[document.layerIndexByName.get(entity.layer) ?? -1];
    if (layer?.locked === true) return entity.layer;
  }
  return null;
}

/** 置いた外部参照(xref の付いた INSERT)を、定義の中身を差し替えた参照にする変更(位置・状態はそのまま) */
function retargetPlacements(document: CadDocument, from: CadBlock, make: (entity: CadInsert & { xref: CadXrefState }) => CadEntity): Change[] {
  const changes: Change[] = [];
  document.entities.forEach((entity, index) => {
    if (isXref(entity) && entity.block === from) changes.push({ kind: "replace", before: entity, after: make(entity), index });
  });
  return changes;
}

/**
 * 外部参照を読み直す(XRELOAD。Phase 23b): 定義の中身を、読み込んだもの(loaded)に差し替える(1つの変更)。名前・置いた参照の位置・尺度・回転・
 * 表示・ロックは、そのまま。中身が同じ(同じバイト列)なら、断る。ファイル名が違えば、知らせる。expected を渡すと、いまの定義がそれと
 * 同じオブジェクトのときだけ差し替える(読み込みの間に変わった定義を、上書きしない)。
 * 置いた参照がロックされたレイヤーにあっても、読み直せる(参照の位置などは変えず、元のファイルの更新を映すだけのため)
 */
export function reloadReference(session: DocumentSession, name: string, loaded: CadReference, expected?: CadReference): EditOutcome {
  const document = session.document;
  const before = getReference(document, name);
  if (before === undefined) return fail(`外部参照「${name}」はありません`);
  // ファイルを選んで読み込む間に、外部参照が外された・別の外部参照になった(同じ名前で置き直した)ときは、差し替えない
  if (expected !== undefined && before !== expected) return fail(`読み込みの間に外部参照「${before.name}」が変わったため、差し替えませんでした`);
  if (sameBytes(loaded.bytes, before.bytes)) return fail(`外部参照「${before.name}」は、変更がありません(読み込んだファイルの中身が同じです)`);
  const after: CadReference = { ...loaded, name: before.name, block: { ...loaded.block, name: before.name } };
  const index = document.references.indexOf(before);
  const outcome = session.apply({
    label: `外部参照「${before.name}」を再読み込み`,
    changes: [{ kind: "referenceReplace", before, after, index }, ...retargetPlacements(document, before.block, (entity) => ({ ...entity, block: after.block }))],
  });
  if (!outcome.ok) return fail(`外部参照を再読み込みできませんでした: ${outcome.error}`);
  const renamed = loaded.fileName !== before.fileName ? `。ファイルが「${before.fileName}」から「${loaded.fileName}」に変わりました` : "";
  return { ok: true, message: `外部参照「${before.name}」を再読み込みしました(図形 ${before.block.entities.length} 個 → ${after.block.entities.length} 個${renamed})` };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** 図面の線種の表の鍵(取り込むレイヤーの線種を、写せるか調べる) */
function lineTypeKeys(document: CadDocument): Set<string> {
  return new Set(document.lineTypes.map((lineType) => lineTypeKeyOf(lineType.name)));
}

/** レイヤーを足す変更(表の後ろに、順に) */
function layerAdds(document: CadDocument, layers: readonly CadLayer[]): Change[] {
  return layers.map((layer, i) => ({ kind: "layerAdd", layer, index: document.layers.length + i }));
}

/**
 * 外部参照の全体を取り込む(XBIND の全体。Phase 23b): 中身を、同じ名前のブロックの定義にし、置いた参照をすべて、そのブロックの参照にして、
 * 外部参照の表から外す(1つの変更)。中身のレイヤーは「名前$0$レイヤー名」(無ければ足す)。非表示・ロックだった参照も、ふつうの参照になる。
 * ロックされたレイヤーに置いた参照があれば、断る
 */
export function bindReference(session: DocumentSession, name: string): EditOutcome {
  const document = session.document;
  const reference = getReference(document, name);
  if (reference === undefined) return fail(`外部参照「${name}」はありません`);
  const locked = lockedPlacementLayer(document, reference);
  if (locked !== null) return fail(`外部参照「${reference.name}」を取り込めませんでした: レイヤー「${locked}」はロックされています(置いた参照があります)`);
  const binder = createLayerBinder(reference, document.layers, lineTypeKeys(document));
  const entities = reference.block.entities.map((entity) => bindEntityToLayer(entity, binder.layerFor(entity.layer)));
  const block: CadBlock = { name: reference.name, basePoint: reference.block.basePoint, entities };
  let hidden = 0;
  const retarget = retargetPlacements(document, reference.block, (entity) => {
    if (entity.xref.hidden) hidden++;
    const { xref: _xref, ...rest } = entity;
    void _xref;
    return { ...rest, block } as CadEntity;
  });
  const outcome = session.apply({
    label: `外部参照「${reference.name}」を取り込む`,
    changes: [
      ...layerAdds(document, binder.added),
      { kind: "blockAdd", block, index: document.blocks.length },
      ...retarget,
      { kind: "referenceRemove", reference, index: document.references.indexOf(reference) },
    ],
  });
  if (!outcome.ok) return fail(`外部参照を取り込めませんでした: ${outcome.error}`);
  const notes = [
    `置いた ${retarget.length} 個は、ブロック「${block.name}」の参照になりました`,
    ...(binder.added.length > 0 ? [`レイヤー ${binder.added.length} 個を足しました`] : []),
    ...(hidden > 0 ? [`非表示だった ${hidden} 個も表示されます`] : []),
  ];
  return { ok: true, message: `外部参照「${reference.name}」を、ブロックとして取り込みました(${notes.join("。")})` };
}

/** 一部を取り込むときの範囲。window = 範囲の中に全部入る図形、crossing = 範囲に掛かる図形 */
export type BindPartInput = { id: EntityId; box: { min: Point2D; max: Point2D }; mode: "window" | "crossing" };

/**
 * 外部参照の一部を取り込む(XBIND の一部。Phase 23b): 置いた参照(id)の中身のうち、範囲で選んだ図形を、ふつうの図形として写す(1つの変更)。
 * 写した図形は、置いた位置・尺度・回転のとおりに置き、レイヤーは「名前$0$レイヤー名」(無ければ足す)。外部参照は、そのまま残る。
 * 外部参照の表示・ロックは問わない(参照を変えないため)。非表示の参照は、中身が無いので選べない
 */
export function bindReferencePart(session: DocumentSession, input: BindPartInput): EditOutcome & { ids?: readonly EntityId[] } {
  const document = session.document;
  const placement = getEntity(document, input.id);
  if (placement === undefined || !isXref(placement)) return fail("外部参照ではありません");
  if (placement.xref.hidden) return fail("非表示の外部参照からは、取り込めません(表示してから、お試しください)");
  const reference = document.references.find((item) => item.block === placement.block);
  if (reference === undefined) return fail("外部参照の定義がありません");
  const matrix = insertMatrix(placement);
  const inBox = input.mode === "window" ? isEntityFullyInsideBox : isEntityTouchingBox;
  const picked: CadEntity[] = [];
  for (const child of reference.block.entities) {
    let placed: CadEntity;
    try {
      placed = transformEntityGeometry(child, matrix);
    } catch {
      // 写せない(桁あふれなど)中身は、表示もしていないので、取り込まない
      continue;
    }
    if (inBox(placed, input.box)) picked.push(placed);
  }
  if (picked.length === 0) return fail("範囲に、取り込める図形がありません");
  const binder = createLayerBinder(reference, document.layers, lineTypeKeys(document));
  // 前に取り込んで足したレイヤーが、ロックされていれば、そこへは足さない
  const lockedTarget = picked.map((entity) => binder.layerFor(entity.layer)).find((layer) => layer.locked === true);
  if (lockedTarget !== undefined) return fail(`外部参照の一部を取り込めませんでした: レイヤー「${lockedTarget.name}」はロックされています`);
  const added: CadEntity[] = picked.map((entity) => ({ ...bindEntityToLayer(entity, binder.layerFor(entity.layer)), id: session.allocateEntityId() }) as CadEntity);
  const outcome = session.apply({
    label: `外部参照「${reference.name}」の一部を取り込む`,
    changes: [...layerAdds(document, binder.added), ...added.map((entity, i): Change => ({ kind: "add", entity, index: document.entities.length + i }))],
  });
  if (!outcome.ok) return fail(`外部参照の一部を取り込めませんでした: ${outcome.error}`);
  const layers = binder.added.length > 0 ? `。レイヤー ${binder.added.length} 個を足しました` : "";
  return { ok: true, message: `外部参照「${reference.name}」から、図形 ${added.length} 個を取り込みました${layers}`, ids: added.map((entity) => entity.id) };
}

/**
 * 置いた外部参照の、表示・ロックを変える(1つの変更)。ロック・非表示の外部参照も対象にする(戻すため)。
 * ロックされたレイヤーにある外部参照は、変えない(レイヤーのロックを先に外す)。
 */
export function setXrefState(session: DocumentSession, ids: readonly EntityId[], change: Partial<CadXrefState>): EditOutcome {
  const document = session.document;
  const changes: Change[] = [];
  let lockedLayer: string | null = null;
  for (const id of new Set(ids)) {
    const entity = getEntity(document, id);
    if (entity === undefined || !isXref(entity)) continue;
    const layer = document.layers[document.layerIndexByName.get(entity.layer) ?? -1];
    if (layer?.locked === true) {
      lockedLayer ??= entity.layer;
      continue;
    }
    const next: CadXrefState = { hidden: change.hidden ?? entity.xref.hidden, locked: change.locked ?? entity.xref.locked };
    if (next.hidden === entity.xref.hidden && next.locked === entity.xref.locked) continue;
    changes.push({ kind: "replace", before: entity, after: { ...entity, xref: next } as CadEntity, index: document.indexById.get(id) ?? -1 });
  }
  if (changes.length === 0) return fail(lockedLayer !== null ? `レイヤー「${lockedLayer}」はロックされています` : "変更がありません");
  const what = change.hidden === true ? "非表示に" : change.hidden === false ? "表示に" : change.locked === true ? "ロック" : "ロックを解除";
  const outcome = session.apply({ label: `外部参照を${what}`, changes });
  if (!outcome.ok) return fail(`外部参照を変えられませんでした: ${outcome.error}`);
  return { ok: true, message: `外部参照 ${changes.length} 個を${what}しました` };
}
