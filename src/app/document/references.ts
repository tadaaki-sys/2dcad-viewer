// 外部参照(XREF。Phase 23)の編集: 置く(XATTACH)・外す(XDETACH)・表示とロックの切り替え。React にも画面にも依存しない。
// どの操作も、1つの変更(Undo は1段階)。置いた参照は、ブロックの参照(INSERT)と同じく、移動・回転・尺度の変更・複写・削除ができる。
import { isXref } from "../../core/block/blockGeometry";
import { validateInsertScale } from "../../core/block/blockRules";
import type { Change } from "../../core/history";
import { getEntity, getReference } from "../../core/model";
import type { CadDocument, EntityId } from "../../core/model";
import { sameReferenceIn } from "../../core/reference/referenceRules";
import type { CadEntity, CadInsert, CadReference, CadXrefState, Point2D } from "../../types/cad";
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
