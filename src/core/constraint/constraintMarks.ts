// 拘束(Phase 34)の、図面の上の記号。線ごとに、付いた拘束の記号(― | ∥ ⊥)を並べる。平行・直交は、相手が分かるように拘束の番号を添える。
// 表示だけ(図面のデータには入れない)
import type { CadConstraint, CadEntity, Point2D } from "../../types/cad";
import { CONSTRAINT_SYMBOLS } from "./constraints";

export type ConstraintMark = {
  /** 線の ID・レイヤー(非表示のレイヤーの線には描かない) */
  lineId: string;
  layer: string;
  start: Point2D;
  end: Point2D;
  /** 例: 「― ∥3」 */
  text: string;
};

/** 記号の文字(平行・直交は「∥3」のように、拘束の番号を添える) */
export function constraintMarkText(constraint: CadConstraint): string {
  const symbol = CONSTRAINT_SYMBOLS[constraint.kind];
  return constraint.entities.length === 1 ? symbol : `${symbol}${constraint.id.slice(1)}`;
}

/** 図面の拘束から、線ごとの記号を作る(線が無い拘束は除く) */
export function constraintMarksOf(constraints: readonly CadConstraint[], lookup: (id: string) => CadEntity | undefined): ConstraintMark[] {
  const texts = new Map<string, string[]>();
  for (const constraint of constraints) {
    for (const id of constraint.entities) {
      const list = texts.get(id);
      if (list === undefined) texts.set(id, [constraintMarkText(constraint)]);
      else list.push(constraintMarkText(constraint));
    }
  }
  const marks: ConstraintMark[] = [];
  for (const [id, list] of texts) {
    const line = lookup(id);
    if (line === undefined || line.type !== "LINE") continue;
    marks.push({ lineId: id, layer: line.layer, start: line.start, end: line.end, text: list.join(" ") });
  }
  return marks;
}
