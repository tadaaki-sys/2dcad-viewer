// クリップボード(Phase 20c)。選んだ図形を写し、同じ図面・別の図面に貼り付ける。React にも画面にも依存しない。
// クリップボードは、このタブの中だけ(アプリが持つ。OS のクリップボードは使わない)。写したときの写しなので、あとで図面を直しても変わらない。
//
// 写すもの: 編集できる図形(COPY と同じ)と、その参照が使う定義・レイヤーの設定・破線の線種・全体の線種尺度(ライブラリの件と同じ)。
// 貼り付け: 図面に無いレイヤー・定義は作る。同じ名前の定義が図面にあれば、図面の定義を使う(AutoCAD と同じ。聞かない)。
// 元データとの対応・寸法の関連付けは外す(貼り付けた図形は、新しく描いた図形として扱う)。グループは引き継がない。
// 1回の貼り付けは、レイヤー・定義・図形の追加をまとめた1つの変更(Undo は1段階)。
import { attributeRulesError, initialAttributes } from "../../core/block/blockAttributes";
import { insertNamedPoints, isXref, leafCountOf, MAX_BLOCK_LEAVES } from "../../core/block/blockGeometry";
import { styleSourceOf } from "../../core/block/blockLibrary";
import { validateBlockName } from "../../core/block/blockRules";
import { translationMatrix, transformEntityGeometry } from "../../core/geometry/transform";
import { addEntitiesChangeSet } from "../../core/history";
import type { Change } from "../../core/history";
import { getBlock, getEntity, getReference, indexOfEntity } from "../../core/model";
import type { CadDocument, EntityId } from "../../core/model";
import { computeAllEntityBounds, unionOfEntityBounds } from "../../core/spatial/entityBounds";
import type { CadBlock, CadEntity, Point2D } from "../../types/cad";
import { prepareEntitiesImport } from "./blockLibraryImport";
import type { ImportSource } from "./blockLibraryImport";
import { takenBlockNames } from "./blocks";
import type { InsertStyle } from "./blocks";
import { resolveEditTargets } from "./editability";
import type { Editability } from "./editability";
import type { DocumentSession } from "./documentSession";
import type { EditOutcome } from "./editing";

/** 貼り付けのとき、指示した点に合わせられる点(参照の名前付きの基準点。写したときの図面の座標) */
export type ClipboardAnchor = { label: string; point: Point2D };

export type Clipboard = {
  /** 写した図形(写したときの図面の座標・描画順)。参照は、写した図面の定義を指す */
  entities: readonly CadEntity[];
  /** レイヤーの設定・破線の線種・写したときの全体の線種尺度 */
  source: ImportSource;
  /** 基点(貼り付けで、指示した点に来る点) */
  basePoint: Point2D;
  /** 参照の名前付きの基準点(仕様 41。貼り付けで、基点の代わりに選べる) */
  anchors: readonly ClipboardAnchor[];
};

export type CopyResult = { ok: true; clipboard: Clipboard; message: string; ids: readonly EntityId[] } | { ok: false; message: string };

const keyOf = (name: string): string => name.toUpperCase();

function formatPoint(point: Point2D): string {
  const round = (value: number): string => String(Math.round(value * 1000) / 1000);
  return `${round(point.x)}, ${round(point.y)}`;
}

/**
 * 参照の名前付きの基準点に、貼り付けで選ぶときの呼び名を付ける。名前が1つだけならその名前、重なれば「ブロック名.点の名前」、
 * それでも重なれば(同じブロックの参照が複数あるとき)、末尾に「#番号」(描画順で何番目の参照か)。
 */
export function clipboardAnchorsOf(entities: readonly CadEntity[]): ClipboardAnchor[] {
  const raw: { block: string; name: string; point: Point2D; ordinal: number }[] = [];
  const ordinals = new Map<string, number>();
  for (const entity of entities) {
    if (entity.type !== "INSERT") continue;
    const named = insertNamedPoints(entity);
    if (named.length === 0) continue;
    const ordinal = (ordinals.get(keyOf(entity.block.name)) ?? 0) + 1;
    ordinals.set(keyOf(entity.block.name), ordinal);
    for (const item of named) raw.push({ block: entity.block.name, name: item.name, point: item.point, ordinal });
  }
  const count = (labels: string[]) => {
    const map = new Map<string, number>();
    for (const label of labels) map.set(keyOf(label), (map.get(keyOf(label)) ?? 0) + 1);
    return map;
  };
  const byName = count(raw.map((item) => item.name));
  const qualified = raw.map((item) => ((byName.get(keyOf(item.name)) ?? 0) > 1 ? `${item.block}.${item.name}` : item.name));
  const byQualified = count(qualified);
  return raw.map((item, i) => ({ label: (byQualified.get(keyOf(qualified[i])) ?? 0) > 1 ? `${qualified[i]}#${item.ordinal}` : qualified[i], point: item.point }));
}

/** 呼び名で、名前付きの基準点を探す(大文字小文字を区別しない) */
export function findClipboardAnchor(anchors: readonly ClipboardAnchor[], label: string): ClipboardAnchor | undefined {
  const key = keyOf(label.trim());
  return anchors.find((anchor) => keyOf(anchor.label) === key);
}

/**
 * 選んだ図形を、クリップボードの中身にする(図面は変えない)。編集できない図形は除く。
 * basePoint が null なら、写す図形の範囲の左下を基点にする(AutoCAD の COPYCLIP と同じ)。
 */
function withoutMachineHidden(entity: CadEntity): CadEntity {
  if (entity.type !== "INSERT" || entity.machineHidden !== true) return entity;
  const { machineHidden: _hidden, ...rest } = entity;
  void _hidden;
  return rest;
}

export function copyToClipboard(document: CadDocument, editability: Editability, ids: readonly EntityId[], basePoint: Point2D | null): CopyResult {
  const targets = resolveEditTargets(editability, ids);
  const found = targets.editable
    .map((id) => ({ entity: getEntity(document, id), index: indexOfEntity(document, id) }))
    .filter((item): item is { entity: CadEntity; index: number } => item.entity !== undefined)
    .sort((a, b) => a.index - b.index)
    .map((item) => item.entity);
  // 外部参照(Phase 23)は写さない(中身は図面の外のファイルのもので、貼り付け先の図面には無いため)
  // 非表示の機械の図(Phase 28)は、目印を外して写す(貼り付けた複製は、機械の図ではないので、見えるものになる)
  const entities = found.filter((entity) => !isXref(entity)).map((entity) => withoutMachineHidden(entity));
  const xrefs = found.length - entities.length;
  const skipped = `${targets.skipped > 0 ? `(編集できない図形 ${targets.skipped} 個は除きました: ${targets.reason ?? ""})` : ""}${xrefs > 0 ? `(外部参照 ${xrefs} 個は写せないため除きました)` : ""}`;
  if (entities.length === 0) return { ok: false, message: `写せる図形がありません${skipped}` };
  let base = basePoint;
  if (base === null) {
    const bounds = unionOfEntityBounds(computeAllEntityBounds(entities));
    if (bounds === null) return { ok: false, message: "写す図形の範囲が求められないため、基点が決まりません(COPYBASE で基点を指示してください)" };
    base = bounds.min;
  }
  if (!Number.isFinite(base.x) || !Number.isFinite(base.y)) return { ok: false, message: "基点が正しくありません" };
  const style = styleSourceOf(document, entities);
  const clipboard: Clipboard = {
    entities,
    source: { layers: style.layers, lineTypes: style.lineTypes, ltScale: document.ltScale },
    basePoint: { x: base.x, y: base.y },
    anchors: clipboardAnchorsOf(entities),
  };
  const anchorNote = clipboard.anchors.length > 0 ? `。貼り付けで選べる基準点: ${clipboard.anchors.map((anchor) => anchor.label).join("・")}` : "";
  return { ok: true, clipboard, ids: entities.map((entity) => entity.id), message: `${entities.length}個の図形をクリップボードに写しました(基点 ${formatPoint(clipboard.basePoint)})${skipped}${anchorNote}` };
}

/**
 * PASTEBLOCK で作るブロックの名前(A$C1, A$C2, …のうち、図面に無く、reserved[大文字]にも無い最初のもの)。
 * reserved は、同じ貼り付けで取り込む定義の名前(写した図形が、別の図面の A$C1 の参照を含むときに、重ならないように)
 */
export function pasteBlockName(document: CadDocument, reserved: ReadonlySet<string> = new Set()): string {
  for (let i = 1; ; i++) {
    const name = `A$C${i}`;
    if (getBlock(document, name) === undefined && getReference(document, name) === undefined && !reserved.has(keyOf(name))) return name;
  }
}

/**
 * 貼り付け先の図面で見たときの、クリップボードの図形と名前付きの基準点(写したときの座標のまま)。
 * 同じ名前の定義が図面にあれば、図面の定義を使って貼り付けるので、仮表示と、B で選ぶ点も、図面の定義で求める
 * (形や点の位置が違う定義・点を消した定義でも、見た形・選んだ点と、貼り付けた結果が合うように)。取り込めないときは、写したときのもの。
 */
export function resolvedClipboard(document: CadDocument | null, clipboard: Clipboard): { entities: readonly CadEntity[]; anchors: readonly ClipboardAnchor[] } {
  if (document === null) return { entities: clipboard.entities, anchors: clipboard.anchors };
  try {
    const prepared = prepareEntitiesImport(document, clipboard.source, clipboard.entities);
    if (typeof prepared === "string") return { entities: clipboard.entities, anchors: clipboard.anchors };
    return { entities: prepared.entities, anchors: clipboardAnchorsOf(prepared.entities) };
  } catch {
    return { entities: clipboard.entities, anchors: clipboard.anchors };
  }
}

export type PasteOptions = {
  /** 写したときの位置からの移動量(PASTEORIG は 0) */
  offset: Point2D;
  /** true なら、新しいブロック(名前は自動)の参照1つとして置く(PASTEBLOCK) */
  asBlock: boolean;
  /** レイヤー・定義の追加を認めるか(ブロック編集中は、認めない) */
  allowTableChanges: boolean;
  /** PASTEBLOCK の参照の、レイヤー・色など(現在のレイヤー) */
  style: InsertStyle;
};

/** クリップボードの中身を、図面に貼り付ける(1つの変更。Undo は1段階) */
export function pasteClipboard(session: DocumentSession, clipboard: Clipboard, options: PasteOptions): EditOutcome {
  const { offset } = options;
  if (!Number.isFinite(offset.x) || !Number.isFinite(offset.y)) return { ok: false, message: "貼り付けられませんでした: 位置が正しくありません" };
  const document = session.document;
  // PASTEBLOCK は、写したときの座標のまま定義の中身にして(基点がブロックの基準点)、参照を動かす。PASTECLIP は、図形そのものを動かす
  let moved: CadEntity[];
  try {
    const matrix = translationMatrix(offset.x, offset.y);
    moved = options.asBlock ? clipboard.entities.slice() : clipboard.entities.map((entity) => transformEntityGeometry(entity, matrix));
  } catch (error) {
    return { ok: false, message: `貼り付けられませんでした: ${error instanceof Error ? error.message : String(error)}` };
  }
  const prepared = prepareEntitiesImport(document, clipboard.source, moved);
  if (typeof prepared === "string") return { ok: false, message: `貼り付けられませんでした: ${prepared}` };
  if (!options.allowTableChanges && prepared.changes.length > 0) {
    return { ok: false, message: "ブロック編集中は、図面に無いレイヤー・ブロックを伴う貼り付けはできません(BCLOSE で編集を終えてから、お試しください)" };
  }
  const notes = prepared.notes;
  if (!options.asBlock) {
    const entities = prepared.entities.map((entity) => ({ ...entity, id: session.allocateEntityId() }) as CadEntity);
    const label = entities.length === 1 ? "図形を貼り付け" : `${entities.length}個の図形を貼り付け`;
    const added = addEntitiesChangeSet(document, entities, label);
    const outcome = session.apply({ label, changes: [...prepared.changes, ...added.changes] });
    if (!outcome.ok) return { ok: false, message: `貼り付けられませんでした: ${outcome.error}` };
    // 非表示・ロックのレイヤーに入った図形は、見えない・選べないことを知らせる
    const layers = new Map(session.document.layers.map((layer) => [layer.name, layer]));
    const hidden = [...new Set(entities.map((entity) => entity.layer))].filter((name) => layers.get(name)?.visible === false);
    const locked = [...new Set(entities.map((entity) => entity.layer))].filter((name) => layers.get(name)?.locked === true);
    if (hidden.length > 0) notes.push(`レイヤー${hidden.map((name) => `「${name}」`).join("")}は非表示のため、その図形は見えません`);
    if (locked.length > 0) notes.push(`レイヤー${locked.map((name) => `「${name}」`).join("")}はロックされているため、その図形は選べません`);
    return { ok: true, message: [`${entities.length}個の図形を貼り付けました`, ...notes].join("。") };
  }
  // ---- PASTEBLOCK: 中身を新しい定義にして、その参照を1つ置く ----
  const importing = new Set(prepared.changes.flatMap((change) => (change.kind === "blockAdd" ? [keyOf(change.block.name)] : [])));
  const name = pasteBlockName(document, importing);
  const checked = validateBlockName(name, takenBlockNames(document));
  if (!checked.ok) return { ok: false, message: `貼り付けられませんでした: ${checked.error}` };
  const contents = prepared.entities.map((entity) => ({ ...entity, id: session.allocateEntityId() }) as CadEntity);
  const leaves = leafCountOf(contents);
  if (leaves > MAX_BLOCK_LEAVES) return { ok: false, message: `貼り付けられませんでした: 入れ子を展開すると図形が ${leaves.toLocaleString()} 個になり、上限(${MAX_BLOCK_LEAVES.toLocaleString()} 個)を超えます` };
  // 写した中に属性定義があれば、新しいブロックの属性になる(Phase 20d。タグが重なるときは断る。値は既定値)
  const attributeError = attributeRulesError(contents);
  if (attributeError !== null) return { ok: false, message: `貼り付けられませんでした: ${attributeError}` };
  const block: CadBlock = { name: checked.value, basePoint: { x: clipboard.basePoint.x, y: clipboard.basePoint.y }, entities: contents };
  const attributes = initialAttributes(block);
  const blockIndex = document.blocks.length + prepared.changes.filter((change) => change.kind === "blockAdd").length;
  const style = options.style;
  const insert: CadEntity = {
    id: session.allocateEntityId(),
    type: "INSERT",
    layer: style.layer,
    color: style.color,
    ...(style.lineDash === undefined ? {} : { lineDash: style.lineDash }),
    ...(style.lineWeight === undefined ? {} : { lineWeight: style.lineWeight }),
    ...(style.byLayer === undefined ? {} : { byLayer: style.byLayer }),
    block,
    position: { x: clipboard.basePoint.x + offset.x, y: clipboard.basePoint.y + offset.y },
    rotation: 0,
    scale: 1,
    ...(attributes === undefined ? {} : { attributes }),
  };
  const label = `ブロック「${block.name}」として貼り付け`;
  const changes: Change[] = [...prepared.changes, { kind: "blockAdd", block, index: blockIndex }, { kind: "add", entity: insert, index: document.entities.length }];
  const outcome = session.apply({ label, changes });
  if (!outcome.ok) return { ok: false, message: `貼り付けられませんでした: ${outcome.error}` };
  return { ok: true, message: [`${contents.length}個の図形を、ブロック「${block.name}」の参照として貼り付けました`, ...notes].join("。") };
}
