// パラメトリックなブロック(Phase 27。要件 42・45): パラメータ(L・W など)の値に合わせて、定義の中身を「構造を保って」伸び縮みさせる。
// 画面にも図面データの保存にも依存しない純粋な処理。
//
// 伸縮のパラメータごとに(方向 axis・作図した長さ base・伸縮線 split):
//   自動(auto)    折れ線・線・スプライン・寸法: STRETCH と同じ(伸縮線の先の頂点・定義点だけ動く。全部が先なら図形ごと動く)。
//                 円・円弧・楕円・文字・点・入れ子のブロック: 大きさを変えず、中心(挿入点)が伸縮線の先なら動く
//   始端(start)    伸縮線の手前の側と一緒(mode "end" では動かない。"both" では、差の半分だけ外へ)
//   終端(end)      伸縮線の先の側と一緒(差だけ動く。"both" では、差の半分だけ外へ)
//   比例(proportional) 大きさを変えず、origin からの距離を「値 / base」倍にする(脚を等間隔に置き直すなど)
//   固定(fixed)    動かない
// 名前付きの基準点も、同じきまりで動く(点として)。ブロックの基準点(basePoint)は動かない(置いた位置が変わらない)。
// 結果は、定義とパラメータの値の組ごとに覚えておく(定義は変更のたびに新しいオブジェクトになるので、古くならない)。
import type { CadBlock, CadBlockParameter, CadBlockParametric, CadBlockPoint, CadEntity, CadInsert, CadParametricPartRule, CadParametricRule, Point2D } from "../../types/cad";
import { dimensionDefiningPoints } from "../dimension/dimensionGeometry";
import { transformEntityGeometry, translationMatrix } from "../geometry/transform";
import { computeAllEntityBounds } from "../spatial/entityBounds";

/** パラメータの数の上限(将来の脚のピッチ・本数などを足せるように、一覧で持つ) */
export const MAX_PARAMETERS = 8;
/** パラメータの値・長さの上限(mm) */
export const MAX_PARAMETER_VALUE = 1_000_000;
/** パラメータの名前(英大文字で始まる。L・W・LEG_PITCH など) */
const PARAMETER_NAME = /^[A-Z][A-Z0-9_]{0,15}$/;
const RULES: readonly CadParametricRule[] = ["auto", "start", "end", "proportional", "fixed"];

/** きまりの表示名 */
export const RULE_LABELS: Readonly<Record<CadParametricRule, string>> = {
  auto: "自動(伸縮線で決める)",
  start: "始端と一緒",
  end: "終端と一緒",
  proportional: "比例で置き直す",
  fixed: "動かさない",
};

/** パラメータの名前の確かめ(英大文字で始まる 16 文字までの英数字・_)。問題が無ければ null */
export function parameterNameProblem(name: string): string | null {
  return PARAMETER_NAME.test(name) ? null : "パラメータの名前は、英大文字で始まる 16 文字までの英数字・_ にしてください(例: L・W・LEG_PITCH)";
}

export const isParametricRule = (value: unknown): value is CadParametricRule => typeof value === "string" && (RULES as readonly string[]).includes(value);

/** 部品のきまりを、比べられる形にする("auto"・未指定の軸は、きまり無し。きまりが無い図形は除く) */
function effectiveRules(rules: Readonly<Record<string, CadParametricPartRule>> | undefined): Array<[string, string, string]> {
  const list: Array<[string, string, string]> = [];
  for (const [id, rule] of Object.entries(rules ?? {})) {
    const x = rule.x === undefined || rule.x === "auto" ? "" : rule.x;
    const y = rule.y === undefined || rule.y === "auto" ? "" : rule.y;
    if (x !== "" || y !== "") list.push([id, x, y]);
  }
  return list.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** 2つの部品のきまりが、意味として同じか("auto"・未指定・きまり無しの図形は、同じこと) */
export function sameRules(a: Readonly<Record<string, CadParametricPartRule>> | undefined, b: Readonly<Record<string, CadParametricPartRule>> | undefined): boolean {
  const left = effectiveRules(a);
  const right = effectiveRules(b);
  return left.length === right.length && left.every((item, i) => item[0] === right[i][0] && item[1] === right[i][1] && item[2] === right[i][2]);
}

/** 参照が、作図した長さと違う値を持っているか(伸び縮みした形か)。値が作図した長さと同じなら、形は変わらない */
export function isStretched(insert: Pick<CadInsert, "block" | "parameters">): boolean {
  const parametric = insert.block.parametric;
  if (parametric === undefined || insert.parameters === undefined) return false;
  return parametric.parameters.some((parameter) => insert.parameters![parameter.name] !== undefined && insert.parameters![parameter.name] !== parameter.base);
}

/** 定義のパラメータを、名前で引く(大文字小文字を区別しない) */
export function findParameter(parametric: CadBlockParametric, name: string): CadBlockParameter | undefined {
  const key = name.toUpperCase();
  return parametric.parameters.find((parameter) => parameter.name.toUpperCase() === key);
}

/** 参照のパラメータの値(書いていなければ、作図した長さ)。パラメトリックでなければ、空 */
export function parameterValues(insert: Pick<CadInsert, "block" | "parameters">): Record<string, number> {
  const parametric = insert.block.parametric;
  if (parametric === undefined) return {};
  const values: Record<string, number> = {};
  for (const parameter of parametric.parameters) values[parameter.name] = insert.parameters?.[parameter.name] ?? parameter.base;
  return values;
}

/** 値を、パラメータで使える数か確かめる。問題が無ければ null */
export function parameterValueProblem(parameter: CadBlockParameter, value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return `${parameter.name} は数で入力してください`;
  if (value < parameter.min || value > parameter.max) return `${parameter.name} は ${formatParameter(parameter.min)}〜${formatParameter(parameter.max)} にしてください`;
  return null;
}

/** 入力された値を、小数 3 桁に丸める(表示・属性の値・DXF のブロック名と、実際の値が食い違わないように) */
export const roundParameter = (value: number): number => (Number.isFinite(value) ? Math.round(value * 1000) / 1000 : value);

/** パラメータの値の表示(小数は 3 桁まで。属性の値にも使う) */
export function formatParameter(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** 定義のパラメトリックの設定の確かめ。entityIds = 定義の中身の ID(きまりが無い図形を指していないか)。問題が無ければ null */
export function parametricProblem(parametric: unknown, entityIds: ReadonlySet<string>): string | null {
  if (typeof parametric !== "object" || parametric === null) return "パラメトリックの設定が正しくありません";
  const { parameters, rules } = parametric as { parameters?: unknown; rules?: unknown };
  if (!Array.isArray(parameters) || parameters.length === 0) return "パラメータがありません";
  if (parameters.length > MAX_PARAMETERS) return `パラメータは ${MAX_PARAMETERS} 個までです`;
  const names = new Set<string>();
  for (const raw of parameters as unknown[]) {
    const problem = parameterProblem(raw);
    if (problem !== null) return problem;
    const name = (raw as CadBlockParameter).name;
    if (names.has(name.toUpperCase())) return `パラメータ「${name}」が重なります`;
    names.add(name.toUpperCase());
  }
  if (rules !== undefined) {
    if (typeof rules !== "object" || rules === null || Array.isArray(rules)) return "部品のきまりが正しくありません";
    for (const [id, rule] of Object.entries(rules)) {
      if (!entityIds.has(id)) return `部品のきまりが、ブロックに無い図形(${id})を指しています`;
      if (typeof rule !== "object" || rule === null) return `図形 ${id} のきまりが正しくありません`;
      for (const [axis, value] of Object.entries(rule)) {
        if ((axis !== "x" && axis !== "y") || !isParametricRule(value)) return `図形 ${id} のきまりが正しくありません`;
      }
    }
  }
  return null;
}

function parameterProblem(raw: unknown): string | null {
  if (typeof raw !== "object" || raw === null) return "パラメータが正しくありません";
  const p = raw as Partial<CadBlockParameter>;
  if (typeof p.name !== "string" || !PARAMETER_NAME.test(p.name)) return `パラメータの名前(${String(p.name)})は、英大文字で始まる 16 文字までの英数字・_ にしてください`;
  if (p.kind !== "stretch") return `パラメータ「${p.name}」の種類が正しくありません`;
  if (p.axis !== "x" && p.axis !== "y") return `パラメータ「${p.name}」の方向が正しくありません`;
  if (p.mode !== "end" && p.mode !== "both") return `パラメータ「${p.name}」の伸び方が正しくありません`;
  const numbers = [p.base, p.origin, p.split, p.min, p.max];
  if (!numbers.every((value) => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= MAX_PARAMETER_VALUE)) return `パラメータ「${p.name}」の数が正しくありません`;
  const { base, min, max } = p as CadBlockParameter;
  if (!(min > 0 && min <= base && base <= max)) return `パラメータ「${p.name}」は、0 < 最小 ≦ 作図した長さ ≦ 最大 にしてください`;
  return null;
}

/** 参照のパラメータの値の確かめ(定義にある名前だけ、範囲の中)。問題が無ければ null */
export function insertParametersProblem(insert: Pick<CadInsert, "block" | "parameters">): string | null {
  if (insert.parameters === undefined) return null;
  const parametric = insert.block.parametric;
  if (parametric === undefined) return `ブロック「${insert.block.name}」はパラメトリックではありません`;
  if (typeof insert.parameters !== "object" || insert.parameters === null) return "パラメータの値が正しくありません";
  for (const [name, value] of Object.entries(insert.parameters)) {
    const parameter = parametric.parameters.find((item) => item.name === name);
    if (parameter === undefined) return `ブロック「${insert.block.name}」に、パラメータ「${name}」はありません`;
    const problem = parameterValueProblem(parameter, value);
    if (problem !== null) return problem;
  }
  return null;
}

/**
 * 参照の値を、参照が指す定義のパラメータにそろえる(定義を差し替えた・定義し直したとき): 定義に無い名前の値は外し、範囲の外の値は範囲に収める。
 * そろっていれば、同じ参照を返す(変更を作らない)
 */
export function syncParameters(insert: CadInsert): CadInsert {
  if (insert.parameters === undefined) return insert;
  const parametric = insert.block.parametric;
  const kept: Record<string, number> = {};
  let same = true;
  for (const [name, value] of Object.entries(insert.parameters)) {
    const parameter = parametric?.parameters.find((item) => item.name === name);
    if (parameter === undefined || typeof value !== "number" || !Number.isFinite(value)) {
      same = false;
      continue;
    }
    const clamped = Math.min(parameter.max, Math.max(parameter.min, value));
    if (clamped !== value) same = false;
    kept[name] = clamped;
  }
  if (same) return insert;
  const { parameters: _old, ...rest } = insert;
  void _old;
  return Object.keys(kept).length === 0 ? rest : { ...rest, parameters: kept };
}

/** 中身を置き換えた定義のきまりから、無くなった図形のきまりを外す(BEDIT で図形を消したとき)。変わらなければ、同じオブジェクト */
export function prunedParametric(parametric: CadBlockParametric | undefined, entities: readonly CadEntity[]): CadBlockParametric | undefined {
  if (parametric?.rules === undefined) return parametric;
  const ids = new Set(entities.map((entity) => entity.id));
  const kept = Object.entries(parametric.rules).filter(([id]) => ids.has(id));
  if (kept.length === Object.keys(parametric.rules).length) return parametric;
  const { rules: _rules, ...rest } = parametric;
  void _rules;
  return kept.length === 0 ? rest : { ...rest, rules: Object.fromEntries(kept) };
}

// ---- 形の計算 ----

const coordinate = (point: Point2D, axis: "x" | "y"): number => (axis === "x" ? point.x : point.y);
const shiftAlong = (axis: "x" | "y", amount: number): { dx: number; dy: number } => (axis === "x" ? { dx: amount, dy: 0 } : { dx: 0, dy: amount });

/** 大きさを変えない図形の、きまりを決める点(中心・挿入点)。頂点ごとに伸びる図形なら null */
function anchorOf(entity: CadEntity): Point2D | null {
  switch (entity.type) {
    case "CIRCLE":
    case "ARC":
    case "ELLIPSE":
      return entity.center;
    case "TEXT":
    case "POINT":
    case "INSERT":
      return entity.position;
    default:
      return null;
  }
}

/** 図形の範囲の、軸の方向の中心(比例で置き直すときの基準) */
function centerAlong(entity: CadEntity, axis: "x" | "y"): number | null {
  const anchor = anchorOf(entity);
  if (anchor !== null) return coordinate(anchor, axis);
  const bounds = computeAllEntityBounds([entity]);
  const low = axis === "x" ? bounds[0] : bounds[1];
  const high = axis === "x" ? bounds[2] : bounds[3];
  return Number.isFinite(low) && Number.isFinite(high) ? (low + high) / 2 : null;
}

const translate = (entity: CadEntity, axis: "x" | "y", amount: number): CadEntity => {
  if (amount === 0) return entity;
  const { dx, dy } = shiftAlong(axis, amount);
  return transformEntityGeometry(entity, translationMatrix(dx, dy));
};

/**
 * 頂点ごとに伸びる図形(線・折れ線・スプライン・寸法)を、点ごとに写す。STRETCH の考え方(伸縮線の先の点は先の量、
 * "both" では手前の点も手前の量だけ動く)を、元の位置で 1 回だけ判定する(動かした点を、もう一度判定しない)。伸縮線の上の点は動かさない。
 * 動く点が無ければ、同じ図形を返す
 */
function stretchVertices(entity: CadEntity, axis: "x" | "y", split: number, farShift: number, nearShift: number): CadEntity {
  const shiftOf = (point: Point2D): number => {
    const at = coordinate(point, axis);
    return at > split ? farShift : at < split ? nearShift : 0;
  };
  let changed = false;
  const move = <T extends Point2D>(point: T): T => {
    const amount = shiftOf(point);
    if (amount === 0) return point;
    changed = true;
    return (axis === "x" ? { ...point, x: point.x + amount } : { ...point, y: point.y + amount }) as T;
  };
  let next: CadEntity;
  switch (entity.type) {
    case "LINE":
      next = { ...entity, start: move(entity.start), end: move(entity.end) };
      break;
    case "LWPOLYLINE":
    case "POLYLINE":
      next = { ...entity, vertices: entity.vertices.map(move) };
      break;
    case "SPLINE":
      next = { ...entity, points: entity.points.map(move) };
      break;
    case "DIMENSION": {
      if (entity.kind === "linear" || entity.kind === "aligned") {
        next = { ...entity, p1: move(entity.p1), p2: move(entity.p2), position: move(entity.position) };
        break;
      }
      // 半径・直径・角度は、一部の点だけ動かすと意味が変わるので、全部の点が同じ側のときだけ、寸法ごと動かす(STRETCH と同じ)
      const amounts = dimensionDefiningPoints(entity).map(shiftOf);
      if (amounts.length === 0 || amounts.some((amount) => amount !== amounts[0]) || amounts[0] === 0) return entity;
      return translate(entity, axis, amounts[0]);
    }
    default:
      return entity;
  }
  return changed ? next : entity;
}

/** 1 つの図形を、1 つのパラメータで伸び縮みさせる */
function stretchOne(entity: CadEntity, parameter: CadBlockParameter, value: number, rule: CadParametricRule): CadEntity {
  const delta = value - parameter.base;
  if (delta === 0) return entity;
  const { axis, mode, split } = parameter;
  // 伸縮線の先の側が動く量と、手前の側が動く量
  const farShift = mode === "both" ? delta / 2 : delta;
  const nearShift = mode === "both" ? -delta / 2 : 0;
  switch (rule) {
    case "fixed":
      return entity;
    case "start":
      return translate(entity, axis, nearShift);
    case "end":
      return translate(entity, axis, farShift);
    case "proportional": {
      const center = centerAlong(entity, axis);
      return center === null ? entity : translate(entity, axis, (center - parameter.origin) * (value / parameter.base - 1));
    }
    case "auto": {
      const anchor = anchorOf(entity);
      if (anchor !== null) {
        // 大きさを変えない図形: 中心(挿入点)の側で動く(伸縮線の上は動かない)
        const at = coordinate(anchor, axis);
        return at > split ? translate(entity, axis, farShift) : at < split ? translate(entity, axis, nearShift) : entity;
      }
      // 頂点ごとに伸びる図形: 点ごとに写す(STRETCH と同じ考え方)
      return stretchVertices(entity, axis, split, farShift, nearShift);
    }
  }
}

function stretchPoint(point: Point2D, parameter: CadBlockParameter, value: number): Point2D {
  const delta = value - parameter.base;
  const at = coordinate(point, parameter.axis);
  const amount = at > parameter.split ? (parameter.mode === "both" ? delta / 2 : delta) : at < parameter.split && parameter.mode === "both" ? -delta / 2 : 0;
  return parameter.axis === "x" ? { x: point.x + amount, y: point.y } : { x: point.x, y: point.y + amount };
}

const ruleOf = (rules: Readonly<Record<string, CadParametricPartRule>> | undefined, id: string, axis: "x" | "y"): CadParametricRule => rules?.[id]?.[axis] ?? "auto";

/** 定義の中身を、パラメータの値で伸び縮みさせる(パラメトリックでない・値が全部作図した長さなら、そのまま) */
export function stretchedEntities(block: CadBlock, values: Readonly<Record<string, number>>): readonly CadEntity[] {
  const parametric = block.parametric;
  if (parametric === undefined) return block.entities;
  const active = parametric.parameters.filter((parameter) => (values[parameter.name] ?? parameter.base) !== parameter.base);
  if (active.length === 0) return block.entities;
  const result: CadEntity[] = [];
  for (const entity of block.entities) {
    let next = entity;
    try {
      for (const parameter of active) next = stretchOne(next, parameter, values[parameter.name], ruleOf(parametric.rules, entity.id, parameter.axis));
    } catch {
      // 桁あふれなどで写せない図形は、伸ばさないまま(図面のデータは変えない)
      next = entity;
    }
    result.push(next);
  }
  return result;
}

const variantCache = new WeakMap<CadBlock, Map<string, CadBlock>>();

/**
 * 参照が描く定義(Phase 27): パラメトリックなブロックなら、参照のパラメータの値で伸び縮みさせた定義(中身・名前付きの基準点)。
 * そうでなければ、参照の定義そのもの。同じ定義・同じ値の組では、同じオブジェクトを返す
 */
export function effectiveBlock(insert: Pick<CadInsert, "block" | "parameters">): CadBlock {
  const block = insert.block;
  const parametric = block.parametric;
  if (parametric === undefined || insert.parameters === undefined) return block;
  const values = parameterValues(insert);
  if (parametric.parameters.every((parameter) => values[parameter.name] === parameter.base)) return block;
  const key = parametric.parameters.map((parameter) => values[parameter.name]).join("|");
  let variants = variantCache.get(block);
  if (variants === undefined) {
    variants = new Map();
    variantCache.set(block, variants);
  }
  let variant = variants.get(key);
  if (variant === undefined) {
    const basePoints: CadBlockPoint[] | undefined = block.basePoints?.map((point) => ({
      name: point.name,
      point: parametric.parameters.reduce((p, parameter) => stretchPoint(p, parameter, values[parameter.name]), point.point),
    }));
    variant = { ...block, entities: stretchedEntities(block, values), ...(basePoints === undefined ? {} : { basePoints }) };
    // 覚えておく数を抑える(値をドラッグで変え続けても、増え続けない)
    if (variants.size >= 64) variants.clear();
    variants.set(key, variant);
  }
  return variant;
}
