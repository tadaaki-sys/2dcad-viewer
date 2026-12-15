// パラメトリックなブロック(Phase 27)の操作を、図面に適用する: 標準コンベヤを置く(CONVEYOR)・参照の L・W などを変える(プロパティ欄)。
// React にも画面にも依存しない。どれも、DocumentSession.apply を通る1つの変更(Undo は1段階)。
// パラメータと同じ名前のタグの属性(L・W)は、値を変えると、自動でその値になる。
import { attributeDefinitionsOf, initialAttributes } from "../../core/block/blockAttributes";
import { formatParameter, parameterValueProblem, parameterValues, roundParameter } from "../../core/block/parametric";
import { createStandardConveyor, STANDARD_CONVEYOR_NAME } from "../../core/block/standardConveyor";
import type { Change } from "../../core/history";
import { replaceEntitiesChangeSet } from "../../core/history";
import { getBlock, getEntity } from "../../core/model";
import type { EntityId } from "../../core/model";
import type { CadBlock, CadBlockParameter, CadInsert, Point2D } from "../../types/cad";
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
