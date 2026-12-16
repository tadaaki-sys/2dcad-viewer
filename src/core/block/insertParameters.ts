// パラメトリックなブロックの参照の値をそろえる(Phase 27・28): 値の書き方(作図した長さと同じ値は書かない)と、同じ名前のタグの属性の値。
// 参照のパラメータを変える操作(プロパティ欄・グリップ・機械の連動)が、同じ形に直すための関数。画面にもファイル形式にも依存しない。
import type { CadInsert } from "../../types/cad";
import { attributeDefinitionsOf, initialAttributes } from "./blockAttributes";
import { formatParameter } from "./parametric";

/**
 * 値をそろえた参照: パラメータ(作図した長さと同じ値は書かない。全部が同じなら、parameters を持たない)と、
 * パラメータと同じ名前のタグの属性の値
 */
export function withParameters(insert: CadInsert, values: Readonly<Record<string, number>>): CadInsert {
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
