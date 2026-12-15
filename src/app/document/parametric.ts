// パラメトリックなブロック(Phase 27)の操作を、図面に適用する: 標準コンベヤを置く(CONVEYOR)・参照の L・W などを変える(プロパティ欄)。
// React にも画面にも依存しない。どれも、DocumentSession.apply を通る1つの変更(Undo は1段階)。
// パラメータと同じ名前のタグの属性(L・W)は、値を変えると、自動でその値になる。
import { attributeDefinitionsOf, initialAttributes } from "../../core/block/blockAttributes";
import { definitionPoint, isXref } from "../../core/block/blockGeometry";
import { findParameter, formatParameter, isStretched, MAX_PARAMETERS, parameterValueProblem, parameterValues, parametricProblem, roundParameter } from "../../core/block/parametric";
import { createStandardConveyor, STANDARD_CONVEYOR_NAME } from "../../core/block/standardConveyor";
import type { Change } from "../../core/history";
import { replaceEntitiesChangeSet } from "../../core/history";
import { getBlock, getEntity } from "../../core/model";
import type { EntityId } from "../../core/model";
import type { CadBlock, CadBlockParameter, CadBlockParametric, CadEntity, CadInsert, Point2D } from "../../types/cad";
import type { CadDocument } from "../../core/model";
import { applyRedefinition } from "./blocks";
import type { InsertStyle } from "./blocks";
import type { DocumentSession } from "./documentSession";
import type { Editability } from "./editability";
import type { EditOutcome } from "./editing";

const fail = (message: string): EditOutcome => ({ ok: false, message });

/** 参照のパラメータ(定義の順): 定義と、いまの値。パラメトリックでなければ、空 */
export type InsertParameter = { parameter: CadBlockParameter; value: number };

export function insertParametersOf(insert: CadInsert): InsertParameter[] {
  const parametric = insert.block.parametric;
  if (parametric === undefined) return [];
  const values = parameterValues(insert);
  return parametric.parameters.map((parameter) => ({ parameter, value: values[parameter.name] }));
}

/**
 * 値をそろえた参照: パラメータ(作図した長さと同じ値は書かない。全部が同じなら、parameters を持たない)と、
 * パラメータと同じ名前のタグの属性の値
 */
function withParameters(insert: CadInsert, values: Readonly<Record<string, number>>): CadInsert {
  const parametric = insert.block.parametric!;
  const stored: Record<string, number> = {};
  for (const parameter of parametric.parameters) {
    const value = values[parameter.name];
    if (value !== parameter.base) stored[parameter.name] = value;
  }
  const { parameters: _old, ...rest } = insert;
  void _old;
  const next: CadInsert = Object.keys(stored).length === 0 ? rest : { ...rest, parameters: stored };
  const tags = new Set(attributeDefinitionsOf(insert.block).map((definition) => definition.tag));
  const linked = parametric.parameters.filter((parameter) => tags.has(parameter.name.toUpperCase()));
  if (linked.length === 0) return next;
  const attributes: Record<string, string> = { ...(insert.attributes ?? initialAttributes(insert.block) ?? {}) };
  for (const parameter of linked) attributes[parameter.name.toUpperCase()] = formatParameter(values[parameter.name]);
  return { ...next, attributes };
}

/**
 * 参照 id のパラメータの値を変える(values: パラメータの名前[大文字小文字を区別しない] → 値)。
 * 定義に無い名前・範囲の外の値は断る。値が変わらなければ、断る(Undo の段階を作らない)
 */
export function setInsertParameters(session: DocumentSession, editability: Editability, id: EntityId, values: Readonly<Record<string, number>>): EditOutcome {
  const NAME = "寸法を変更";
  const insert = getEntity(session.document, id);
  if (insert === undefined || insert.type !== "INSERT") return fail(`${NAME}できませんでした: ブロックの参照が見つかりません`);
  const why = editability.reasonFor(id);
  if (why !== null) return fail(`${NAME}できません: ${why}`);
  const parametric = insert.block.parametric;
  if (parametric === undefined) return fail(`${NAME}できません: ブロック「${insert.block.name}」はパラメトリックではありません`);
  const current = parameterValues(insert);
  const next = { ...current };
  const given = new Set<string>();
  for (const key of Object.keys(values)) {
    const parameter = parametric.parameters.find((item) => item.name.toUpperCase() === key.toUpperCase());
    if (parameter === undefined) return fail(`${NAME}できません: ブロック「${insert.block.name}」に、パラメータ「${key}」はありません`);
    // 同じパラメータを大文字小文字違いで 2 回指定したときは、どちらの値か決められないので断る
    if (given.has(parameter.name)) return fail(`${NAME}できません: パラメータ「${parameter.name}」が重なっています`);
    given.add(parameter.name);
    // 小数 3 桁に丸めてから確かめる(表示・属性の値と、実際の値を合わせる)
    const value = roundParameter(values[key]);
    const problem = parameterValueProblem(parameter, value);
    if (problem !== null) return fail(`${NAME}できません: ${problem}`);
    next[parameter.name] = value;
  }
  const changed = parametric.parameters.filter((parameter) => next[parameter.name] !== current[parameter.name]).map((parameter) => `${parameter.name}=${formatParameter(next[parameter.name])}`);
  if (changed.length === 0) return fail(`${NAME}: 値が変わっていません`);
  try {
    const outcome = session.apply(replaceEntitiesChangeSet(session.document, [withParameters(insert, next)], `${insert.block.name} の寸法を変更(${changed.join("・")})`));
    if (!outcome.ok) return fail(`${NAME}できませんでした: ${outcome.error}`);
  } catch (error) {
    return fail(`${NAME}できませんでした: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { ok: true, message: `${insert.block.name} の寸法を変更しました(${changed.join("・")})` };
}

/** 置く標準コンベヤ: 位置(基準点 = 尾端の中心)・回転(ラジアン)・長さ L・幅 W */
export type ConveyorPlacement = { position: Point2D; rotation: number; length: number; width: number };

/**
 * 標準コンベヤを置く(Phase 27)。図面に「コンベヤ_標準」が無ければ、内蔵の定義を足す(あれば、図面の定義を使う。BEDIT で直したものも)。
 * 定義を足すのと、参照を置くのは、1つの変更(Undo は1段階)
 */
export function placeStandardConveyor(session: DocumentSession, placement: ConveyorPlacement, style: InsertStyle): EditOutcome {
  const NAME = "コンベヤを置";
  const document = session.document;
  const { position, rotation } = placement;
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return fail(`${NAME}けませんでした: 位置が正しくありません`);
  if (!Number.isFinite(rotation)) return fail(`${NAME}けませんでした: 角度が正しくありません`);
  const changes: Change[] = [];
  let block: CadBlock | undefined = getBlock(document, STANDARD_CONVEYOR_NAME);
  if (block === undefined) {
    if (!document.layerIndexByName.has("0")) return fail(`${NAME}けません: レイヤー「0」がありません(標準コンベヤは、レイヤー「0」で作ります)`);
    block = createStandardConveyor();
    changes.push({ kind: "blockAdd", block, index: document.blocks.length });
  }
  const parametric = block.parametric;
  const lengthParameter = parametric?.parameters.find((parameter) => parameter.name === "L");
  const widthParameter = parametric?.parameters.find((parameter) => parameter.name === "W");
  if (lengthParameter === undefined || widthParameter === undefined) return fail(`${NAME}けません: 図面のブロック「${STANDARD_CONVEYOR_NAME}」に、パラメータ L・W がありません`);
  // 小数 3 桁に丸めてから確かめる(表示・属性の値と、実際の値を合わせる)
  const length = roundParameter(placement.length);
  const width = roundParameter(placement.width);
  for (const [parameter, value] of [[lengthParameter, length], [widthParameter, width]] as const) {
    const problem = parameterValueProblem(parameter, value);
    if (problem !== null) return fail(`${NAME}けません: ${problem}`);
  }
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
    position: { x: position.x, y: position.y },
    rotation,
    scale: 1,
    ...(attributes === undefined ? {} : { attributes }),
  };
  const insert = withParameters(base, { ...parameterValues(base), L: length, W: width });
  changes.push({ kind: "add", entity: insert, index: document.entities.length });
  const outcome = session.apply({ label: `コンベヤ(L=${formatParameter(length)}・W=${formatParameter(width)})を置く`, changes });
  if (!outcome.ok) return fail(`${NAME}けませんでした: ${outcome.error}`);
  const added = changes.length > 1 ? `。ブロック「${STANDARD_CONVEYOR_NAME}」を図面に足しました` : "";
  return { ok: true, message: `コンベヤ(L=${formatParameter(length)}・W=${formatParameter(width)})を置きました${added}。寸法は、プロパティ欄で変えられます` };
}

// ---- ブロックのパラメータの定義(BPARAMETER。Phase 27b) ----

const keyOf = (name: string): string => name.toUpperCase();

/** 図面の中の、そのブロックの参照(最上位の図形と、ほかの定義の中の参照) */
function insertsOfBlock(document: CadDocument, block: CadBlock): CadInsert[] {
  const found: CadInsert[] = [];
  const visit = (entities: readonly CadEntity[]): void => {
    for (const entity of entities) if (entity.type === "INSERT" && entity.xref === undefined && keyOf(entity.block.name) === keyOf(block.name)) found.push(entity);
  };
  visit(document.entities);
  for (const other of document.blocks) visit(other.entities);
  return found;
}

/** ブロックのパラメータの使われ方: 参照の数と、パラメータごとの、作図した長さと違う値を持つ参照の数 */
export type ParameterUsage = { inserts: number; customized: Readonly<Record<string, number>> };

export function parameterUsage(document: CadDocument, block: CadBlock): ParameterUsage {
  const inserts = insertsOfBlock(document, block);
  const customized: Record<string, number> = {};
  for (const parameter of block.parametric?.parameters ?? []) customized[parameter.name] = inserts.filter((insert) => insert.parameters?.[parameter.name] !== undefined && insert.parameters[parameter.name] !== parameter.base).length;
  return { inserts: inserts.length, customized };
}

/** 追加するパラメータ。splitAt = 伸縮線を通る点(図面の座標。置いた参照の上で指示する)。名前は英大文字 */
export type NewParameter = { name: string; axis: "x" | "y"; mode: "end" | "both"; splitAt: Point2D; base: number; min: number; max: number };

type Target = { insert: CadInsert; block: CadBlock };

/** 参照を選んで、そのブロックの定義を変える操作の、共通の確かめ */
function targetOf(session: DocumentSession, editability: Editability, id: EntityId, name: string): Target | EditOutcome {
  const insert = getEntity(session.document, id);
  if (insert === undefined || insert.type !== "INSERT") return fail(`${name}できませんでした: ブロックの参照が見つかりません`);
  if (isXref(insert)) return fail(`${name}できませんでした: 外部参照は、ブロックではありません`);
  const why = editability.reasonFor(id);
  if (why !== null) return fail(`${name}できません: ${why}`);
  const block = getBlock(session.document, insert.block.name);
  if (block === undefined || block !== insert.block) return fail(`${name}できませんでした: ブロック「${insert.block.name}」がありません`);
  return { insert, block };
}

const isOutcome = (value: Target | EditOutcome): value is EditOutcome => "ok" in value;

/** 設定を確かめて、定義を置き換える(そのブロックの参照すべてが、新しい定義を指す。Undo は1段階) */
function redefineParametric(session: DocumentSession, block: CadBlock, parametric: CadBlockParametric | undefined, label: string, name: string): EditOutcome | null {
  if (parametric !== undefined) {
    const problem = parametricProblem(parametric, new Set(block.entities.map((entity) => entity.id)));
    if (problem !== null) return fail(`${name}できません: ${problem}`);
  }
  const { parametric: _old, ...rest } = block;
  void _old;
  const applied = applyRedefinition(session, block, parametric === undefined ? rest : { ...rest, parametric }, label);
  return applied.ok ? null : fail(`${name}できませんでした: ${applied.error}`);
}

/**
 * ブロックに、パラメータを追加する(BPARAMETER)。置いた参照を選び、伸縮線の位置はその参照の上の点で指示する(定義の座標に戻して持つ)。
 * 追加しても、いまある参照は、作図した長さのままなので、形は変わらない。原点(比例で置き直す基準)は、ブロックの基準点
 */
export function addBlockParameter(session: DocumentSession, editability: Editability, insertId: EntityId, spec: NewParameter): EditOutcome {
  const NAME = "パラメータを追加";
  const target = targetOf(session, editability, insertId, NAME);
  if (isOutcome(target)) return target;
  const { insert, block } = target;
  // 寸法を変えた参照の上で指示した点は、伸び縮みした形の上の位置なので、定義の座標に戻せない
  if (isStretched(insert)) return fail(`${NAME}できません: この参照は寸法を変えてあります(寸法を作図した長さに戻してから、指示してください)`);
  const existing = block.parametric?.parameters ?? [];
  if (existing.length >= MAX_PARAMETERS) return fail(`${NAME}できません: 1つのブロックに付けられるパラメータは ${MAX_PARAMETERS} 個までです`);
  if (block.parametric !== undefined && findParameter(block.parametric, spec.name) !== undefined) return fail(`${NAME}できません: パラメータ「${spec.name}」は、すでにあります(変えるときは、範囲だけ変えられます。それ以外は、削除してから付け直してください)`);
  if (!Number.isFinite(spec.splitAt.x) || !Number.isFinite(spec.splitAt.y)) return fail(`${NAME}できません: 点が正しくありません`);
  const local = definitionPoint(insert, spec.splitAt);
  if (local === null) return fail(`${NAME}できません: 参照の倍率から、定義の座標に戻せません`);
  const parameter: CadBlockParameter = {
    name: spec.name,
    kind: "stretch",
    axis: spec.axis,
    mode: spec.mode,
    base: roundParameter(spec.base),
    origin: roundParameter(spec.axis === "x" ? block.basePoint.x : block.basePoint.y),
    split: roundParameter(spec.axis === "x" ? local.x : local.y),
    min: roundParameter(spec.min),
    max: roundParameter(spec.max),
  };
  const parametric: CadBlockParametric = { ...(block.parametric ?? {}), parameters: [...existing, parameter] };
  const failed = redefineParametric(session, block, parametric, `ブロック「${block.name}」にパラメータ「${parameter.name}」を追加`, NAME);
  if (failed !== null) return failed;
  const axisLabel = parameter.axis === "x" ? "X" : "Y";
  return {
    ok: true,
    message: `ブロック「${block.name}」にパラメータ「${parameter.name}」を追加しました(${axisLabel} 方向・${parameter.mode === "both" ? "両側" : "終端"}・作図した長さ ${formatParameter(parameter.base)}・範囲 ${formatParameter(parameter.min)}〜${formatParameter(parameter.max)}・伸縮線 ${axisLabel}=${formatParameter(parameter.split)})。置いた参照は、プロパティ欄で寸法を変えられます`,
  };
}

/**
 * パラメータの範囲(最小・最大)を変える。範囲の外の値を持つ参照が1つでもあれば、断る(値を黙って変えない)。
 * 作図した長さ・方向・伸縮線を変えると、置いた参照の形が変わってしまうので、変えられない(削除して付け直す)
 */
export function setParameterRange(session: DocumentSession, editability: Editability, insertId: EntityId, parameterName: string, min: number, max: number): EditOutcome {
  const NAME = "範囲を変更";
  const target = targetOf(session, editability, insertId, NAME);
  if (isOutcome(target)) return target;
  const { block } = target;
  const parameter = block.parametric === undefined ? undefined : findParameter(block.parametric, parameterName);
  if (block.parametric === undefined || parameter === undefined) return fail(`${NAME}できません: ブロック「${block.name}」に、パラメータ「${parameterName}」はありません`);
  const next: CadBlockParameter = { ...parameter, min: roundParameter(min), max: roundParameter(max) };
  if (next.min === parameter.min && next.max === parameter.max) return fail(`${NAME}: 範囲が変わっていません`);
  const outside = insertsOfBlock(session.document, block).filter((insert) => {
    const value = insert.parameters?.[parameter.name] ?? parameter.base;
    return value < next.min || value > next.max;
  });
  if (outside.length > 0) return fail(`${NAME}できません: 新しい範囲の外の値を持つ参照が ${outside.length} 個あります(先に、その参照の ${parameter.name} を範囲の中に変えてください)`);
  const parameters = block.parametric.parameters.map((item) => (item === parameter ? next : item));
  const failed = redefineParametric(session, block, { ...block.parametric, parameters }, `ブロック「${block.name}」のパラメータ「${parameter.name}」の範囲を変更`, NAME);
  if (failed !== null) return failed;
  return { ok: true, message: `ブロック「${block.name}」のパラメータ「${parameter.name}」の範囲を ${formatParameter(next.min)}〜${formatParameter(next.max)} にしました` };
}

/** パラメータを削除する。そのパラメータの値を持っていた参照は、作図した長さの形に戻る。最後の1つを削除すると、ブロックはふつうのブロックに戻る(部品のきまりも外す) */
export function removeBlockParameter(session: DocumentSession, editability: Editability, insertId: EntityId, parameterName: string): EditOutcome {
  const NAME = "パラメータを削除";
  const target = targetOf(session, editability, insertId, NAME);
  if (isOutcome(target)) return target;
  const { block } = target;
  const parameter = block.parametric === undefined ? undefined : findParameter(block.parametric, parameterName);
  if (block.parametric === undefined || parameter === undefined) return fail(`${NAME}できません: ブロック「${block.name}」に、パラメータ「${parameterName}」はありません`);
  const parameters = block.parametric.parameters.filter((item) => item !== parameter);
  const customized = parameterUsage(session.document, block).customized[parameter.name] ?? 0;
  const failed = redefineParametric(session, block, parameters.length === 0 ? undefined : { ...block.parametric, parameters }, `ブロック「${block.name}」のパラメータ「${parameter.name}」を削除`, NAME);
  if (failed !== null) return failed;
  const reset = customized > 0 ? `。寸法を変えてあった参照 ${customized} 個は、作図した長さの形に戻りました` : "";
  return { ok: true, message: `ブロック「${block.name}」のパラメータ「${parameter.name}」を削除しました${parameters.length === 0 ? "(パラメータが無くなったので、ふつうのブロックに戻りました)" : ""}${reset}` };
}
