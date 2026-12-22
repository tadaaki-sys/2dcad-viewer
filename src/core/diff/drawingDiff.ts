// 図面差分(DIFF。Phase 33。要件 84)。2 つの図面の図形を対応させ、変わった所を一覧にする。画面に依存しない。
//
// 対応付けの順:
//  1. まったく同じ図形(ID 以外がすべて同じ)。同じ ID どうしを先に組む。→ 変更なし
//  2. ID が信用できるとき(1 で組んだ図形の 8 割以上が同じ ID どうしで、その組が 5 組以上か、小さい方の図面の図形の半分以上)、同じ ID・同じ種類の図形 → 変わった図形
//     (DXF の図形の ID は、ファイルの中の順番なので、途中に図形が増えると、ずれる。そのときは使わない)
//  3. 形で組む。ブロックの参照はブロックの名前、文字は文字の内容、そのほかの図形は位置を除いた形が同じもの。
//     1 対 1 なら組む。同じ数どうしで、すべてが同じだけ動いているなら組む。迷う場合は組まない(追加と削除になる)
// 組めなかった図形は、追加(今の図面だけにある)と削除(比べる相手だけにある)
import type { CadBlock, CadEntity, Point2D } from "../../types/cad";

/** 差分の種類(要件 84 の 7 種類と、それに当てはまらない変化) */
export type DiffKind = "added" | "deleted" | "moved" | "rotated" | "resized" | "attribute" | "block" | "other";

/** 種類の並び(一覧の並び・絞り込みの並び) */
export const DIFF_KINDS: readonly DiffKind[] = ["added", "deleted", "moved", "rotated", "resized", "attribute", "block", "other"];

export const DIFF_KIND_LABELS: Readonly<Record<DiffKind, string>> = {
  added: "追加",
  deleted: "削除",
  moved: "移動",
  rotated: "回転",
  resized: "大きさ",
  attribute: "属性",
  block: "ブロック",
  other: "その他の変更",
};

/** 差分の 1 件。追加は current だけ、削除は other だけ、変更は両方 */
export type DiffItem = {
  /** 追加・削除は 1 つ。変更は、当てはまる種類すべて(移動と回転など) */
  kinds: readonly DiffKind[];
  /** 今の図面の図形の ID(削除なら null) */
  currentId: string | null;
  /** 比べる相手の図形(追加なら null) */
  other: CadEntity | null;
  /** 図形の種類とレイヤー(今の図面の図形。削除なら相手の図形) */
  type: CadEntity["type"];
  layer: string;
  /** 何が変わったかの短い説明(変更のとき) */
  details: readonly string[];
};

export type DrawingDiff = {
  items: DiffItem[];
  /** 種類ごとの件数(1 件が複数の種類に入ることがある) */
  counts: Readonly<Record<DiffKind, number>>;
  /** 変わらなかった図形の数 */
  unchanged: number;
  /** ID で対応させたか(false なら、形だけで対応させた) */
  matchedById: boolean;
  currentCount: number;
  otherCount: number;
};

/** 長さの許容差(mm)。角度の許容差(ラジアン) */
const LENGTH_TOLERANCE = 1e-6;
const ANGLE_TOLERANCE = 1e-7;
/** ID を信用する割合(まったく同じ図形のうち、同じ ID どうしだったもの) */
const ID_TRUST_RATIO = 0.8;
/** ID を信用するのに要る、同じ ID どうしの「まったく同じ図形」の組の数(偶然の一致で信用しないように。小さな図面では、図形の数の半分まで下げる) */
const ID_TRUST_MIN_PAIRS = 5;

/** 見た目の設定(形で組むときは除く) */
const STYLE_KEYS = new Set(["layer", "color", "lineDash", "lineWeight", "byLayer", "lineTypeScale"]);
/**
 * 比べない項目。id、寸法の関連付け(refs)、元の記録との対応(sourceRecord。保存のための覚え書きで、
 * 取り込んだ図形を動かしたり複写したりしたときだけ付く。同じ形でも、付いているかどうかが図面によって違う)
 */
const IGNORED_KEYS = new Set(["id", "refs", "sourceRecord"]);

/** 数を、1e-6 単位に丸めた整数の文字列にする(比べるための鍵。表示には使わない。整数の文字列化は速い) */
function roundNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  return String(Math.round(value * 1e6));
}

function isPoint(value: object): value is Point2D {
  if (typeof (value as Point2D).x !== "number" || typeof (value as Point2D).y !== "number") return false;
  let count = 0;
  for (const _key in value) count++;
  return count === 2;
}

/**
 * 値を、キーの並びに左右されない文字列にする(数は丸める。undefined・false・空のオブジェクトは、無いのと同じ)。
 * shift を渡すと、座標(x と y だけのオブジェクト)から引く(位置を除いた形にするため)
 */
function canonical(value: unknown, shift: Point2D | null): string {
  if (typeof value === "number") return roundNumber(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) {
    let text = "[";
    for (let i = 0; i < value.length; i++) text += (i === 0 ? "" : ",") + canonical(value[i], shift);
    return text + "]";
  }
  if (isPoint(value)) return shift === null ? `{x:${roundNumber(value.x)},y:${roundNumber(value.y)}}` : `{x:${roundNumber(value.x - shift.x)},y:${roundNumber(value.y - shift.y)}}`;
  const record = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of Object.keys(record).sort()) {
    const item = record[key];
    if (item === undefined || item === false) continue;
    if (typeof item === "object" && item !== null && !Array.isArray(item) && Object.keys(item).length === 0) continue;
    parts.push(`${key}:${canonical(item, shift)}`);
  }
  return `{${parts.join(",")}}`;
}

/** 図形の比べ方の材料(IGNORED_KEYS を除く。ブロックは、名前と定義の印) */
function entityFields(entity: CadEntity, withStyle: boolean, blockKey: (block: CadBlock) => string): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(entity)) {
    if (IGNORED_KEYS.has(key)) continue;
    if (!withStyle && STYLE_KEYS.has(key)) continue;
    if (key === "block" && entity.type === "INSERT") {
      fields.block = `${entity.block.name}#${blockKey(entity.block)}`;
      continue;
    }
    fields[key] = value;
  }
  return fields;
}

/** ブロックの定義の印(名前を除く。中の図形の ID も除く)。定義のオブジェクトごとに覚えておく */
function makeBlockKey(): (block: CadBlock) => string {
  const cache = new WeakMap<CadBlock, string>();
  const blockKey = (block: CadBlock): string => {
    const known = cache.get(block);
    if (known !== undefined) return known;
    const { name: _name, entities, ...rest } = block;
    const key = `${canonical(rest, null)}|${entities.map((entity) => canonical(entityFields(entity, true, blockKey), null)).join(";")}`;
    cache.set(block, key);
    return key;
  };
  return blockKey;
}

/** 図形の基準の点(形で組むときに、位置を除く・同じだけ動いたかを見るため) */
function referencePoint(entity: CadEntity): Point2D {
  switch (entity.type) {
    case "LINE":
      return entity.start;
    case "LWPOLYLINE":
    case "POLYLINE":
      return entity.vertices[0] ?? { x: 0, y: 0 };
    case "SPLINE":
      return entity.points[0] ?? { x: 0, y: 0 };
    case "CIRCLE":
    case "ARC":
    case "ELLIPSE":
      return entity.center;
    case "DIMENSION":
      return entity.p1;
    case "TEXT":
    case "POINT":
    case "INSERT":
      return entity.position;
  }
}

/** 形で組むときの鍵。ブロックの参照は名前、文字は内容、そのほかは、位置を除いた形(レイヤー・色などは除く) */
function formKey(entity: CadEntity, blockKey: (block: CadBlock) => string): string {
  if (entity.type === "INSERT") return `INSERT|${entity.block.name}`;
  if (entity.type === "TEXT") return `TEXT|${entity.text}`;
  return `${entity.type}|${canonical(entityFields(entity, false, blockKey), referencePoint(entity))}`;
}

function samePoint(a: Point2D, b: Point2D): boolean {
  return Math.abs(a.x - b.x) <= LENGTH_TOLERANCE && Math.abs(a.y - b.y) <= LENGTH_TOLERANCE;
}

function sameLength(a: number, b: number): boolean {
  return Math.abs(a - b) <= LENGTH_TOLERANCE * Math.max(1, Math.abs(a), Math.abs(b));
}

/** 角度の差(-π〜π) */
function angleDelta(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta <= -Math.PI) delta += Math.PI * 2;
  return delta;
}

function sameAngle(a: number, b: number): boolean {
  return Math.abs(angleDelta(a, b)) <= ANGLE_TOLERANCE;
}

function formatNumber(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

function signed(value: number): string {
  const text = formatNumber(value);
  return value > 0 && text !== "0" ? `+${text}` : text;
}

function degrees(radians: number): string {
  return `${signed((radians * 180) / Math.PI)}°`;
}

function movedDetail(from: Point2D, to: Point2D): string {
  return `移動 X${signed(to.x - from.x)} Y${signed(to.y - from.y)}`;
}

function shortText(text: string): string {
  const flat = text.replace(/\s+/g, " ");
  return flat.length > 20 ? `${flat.slice(0, 20)}…` : flat;
}

/** 図形の点(形の比較に使う) */
function pointsOf(entity: CadEntity): readonly Point2D[] {
  switch (entity.type) {
    case "LINE":
      return [entity.start, entity.end];
    case "LWPOLYLINE":
    case "POLYLINE":
      return entity.vertices;
    case "SPLINE":
      return entity.points;
    case "DIMENSION":
      return entity.p3 === undefined ? [entity.p1, entity.p2, entity.position] : [entity.p1, entity.p2, entity.p3, entity.position];
    default:
      return [];
  }
}

function centroid(points: readonly Point2D[]): Point2D {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point.x;
    y += point.y;
  }
  return { x: x / points.length, y: y / points.length };
}

type Change = { kinds: Set<DiffKind>; details: string[] };

function addChange(change: Change, kind: DiffKind, detail: string): void {
  change.kinds.add(kind);
  change.details.push(detail);
}

/**
 * 点の並びが、相似変換(移動・回転・縮尺)で移ったものかを調べて、変化を書く。移っていなければ「形の変更」
 */
function comparePoints(before: readonly Point2D[], after: readonly Point2D[], change: Change): void {
  if (before.length !== after.length || before.length === 0) {
    addChange(change, "other", "形の変更");
    return;
  }
  const a = before[0];
  const index = before.findIndex((point) => !samePoint(point, a));
  if (index < 0) {
    // すべての点が重なっている(大きさが無い): 移動だけを見る
    if (!samePoint(a, after[0])) addChange(change, "moved", movedDetail(a, after[0]));
    if (!after.every((point) => samePoint(point, after[0]))) addChange(change, "other", "形の変更");
    return;
  }
  const b = before[index];
  const a2 = after[0];
  const b2 = after[index];
  const lengthBefore = Math.hypot(b.x - a.x, b.y - a.y);
  const scale = Math.hypot(b2.x - a2.x, b2.y - a2.y) / lengthBefore;
  const angle = Math.atan2(b2.y - a2.y, b2.x - a2.x) - Math.atan2(b.y - a.y, b.x - a.x);
  const cos = Math.cos(angle) * scale;
  const sin = Math.sin(angle) * scale;
  const tolerance = LENGTH_TOLERANCE * Math.max(1, lengthBefore * scale);
  for (let i = 0; i < before.length; i++) {
    const dx = before[i].x - a.x;
    const dy = before[i].y - a.y;
    const x = a2.x + dx * cos - dy * sin;
    const y = a2.y + dx * sin + dy * cos;
    if (Math.abs(x - after[i].x) > tolerance || Math.abs(y - after[i].y) > tolerance) {
      addChange(change, "other", "形の変更");
      return;
    }
  }
  const from = centroid(before);
  const to = centroid(after);
  if (!samePoint(from, to)) addChange(change, "moved", movedDetail(from, to));
  if (!sameAngle(0, angle)) addChange(change, "rotated", `回転 ${degrees(angleDelta(0, angle))}`);
  if (!sameLength(1, scale)) addChange(change, "resized", `大きさ ×${formatNumber(scale)}`);
}

function sameValue(a: unknown, b: unknown): boolean {
  return canonical(a, null) === canonical(b, null);
}

/** 図形ごとの形の比較(位置・回転・大きさ・形) */
function compareGeometry(before: CadEntity, after: CadEntity, change: Change, blockKey: (block: CadBlock) => string): void {
  if (before.type === "INSERT" && after.type === "INSERT") {
    if (!samePoint(before.position, after.position)) addChange(change, "moved", movedDetail(before.position, after.position));
    if (!sameAngle(before.rotation, after.rotation)) addChange(change, "rotated", `回転 ${degrees(angleDelta(before.rotation, after.rotation))}`);
    if (!sameLength(before.scale, after.scale)) addChange(change, "resized", `倍率 ${formatNumber(before.scale)}→${formatNumber(after.scale)}`);
    const names = new Set([...Object.keys(before.parameters ?? {}), ...Object.keys(after.parameters ?? {})]);
    for (const name of [...names].sort()) {
      const from = before.parameters?.[name];
      const to = after.parameters?.[name];
      if (from === undefined || to === undefined ? from !== to : !sameLength(from, to)) {
        addChange(change, "resized", `パラメータ ${name} ${from === undefined ? "なし" : formatNumber(from)}→${to === undefined ? "なし" : formatNumber(to)}`);
      }
    }
    if ((before.mirrored === true) !== (after.mirrored === true)) addChange(change, "other", "反転");
    const tags = new Set([...Object.keys(before.attributes ?? {}), ...Object.keys(after.attributes ?? {})]);
    for (const tag of [...tags].sort()) {
      const from = before.attributes?.[tag] ?? "";
      const to = after.attributes?.[tag] ?? "";
      if (from !== to) addChange(change, "attribute", `属性 ${tag}「${shortText(from)}」→「${shortText(to)}」`);
    }
    if (before.block.name !== after.block.name) addChange(change, "block", `ブロック「${before.block.name}」→「${after.block.name}」`);
    else if (blockKey(before.block) !== blockKey(after.block)) addChange(change, "block", `ブロック「${after.block.name}」の定義の変更`);
    if (!sameValue(before.xref, after.xref)) addChange(change, "other", "外部参照の表示・ロック");
    if ((before.machineHidden === true) !== (after.machineHidden === true)) addChange(change, "other", "機械の図の表示");
    return;
  }
  if (before.type === "TEXT" && after.type === "TEXT") {
    if (!samePoint(before.position, after.position)) addChange(change, "moved", movedDetail(before.position, after.position));
    if (!sameAngle(before.rotation, after.rotation)) addChange(change, "rotated", `回転 ${degrees(angleDelta(before.rotation, after.rotation))}`);
    if (!sameLength(before.height, after.height)) addChange(change, "resized", `文字の高さ ${formatNumber(before.height)}→${formatNumber(after.height)}`);
    if (!sameLength(before.widthFactor ?? 1, after.widthFactor ?? 1)) addChange(change, "resized", `幅係数 ${formatNumber(before.widthFactor ?? 1)}→${formatNumber(after.widthFactor ?? 1)}`);
    if (before.text !== after.text) addChange(change, "other", `文字「${shortText(before.text)}」→「${shortText(after.text)}」`);
    const { position: _p1, rotation: _r1, height: _h1, widthFactor: _w1, text: _t1, ...restBefore } = before;
    const { position: _p2, rotation: _r2, height: _h2, widthFactor: _w2, text: _t2, ...restAfter } = after;
    if (!sameValue(entityFields(restBefore as CadEntity, false, blockKey), entityFields(restAfter as CadEntity, false, blockKey))) addChange(change, "other", "文字の書式");
    return;
  }
  if (before.type === "CIRCLE" && after.type === "CIRCLE") {
    if (!samePoint(before.center, after.center)) addChange(change, "moved", movedDetail(before.center, after.center));
    if (!sameLength(before.radius, after.radius)) addChange(change, "resized", `半径 ${formatNumber(before.radius)}→${formatNumber(after.radius)}`);
    return;
  }
  if (before.type === "ARC" && after.type === "ARC") {
    if (!samePoint(before.center, after.center)) addChange(change, "moved", movedDetail(before.center, after.center));
    if (!sameLength(before.radius, after.radius)) addChange(change, "resized", `半径 ${formatNumber(before.radius)}→${formatNumber(after.radius)}`);
    const spanBefore = angleDelta(before.startAngle, before.endAngle);
    const spanAfter = angleDelta(after.startAngle, after.endAngle);
    if (!sameAngle(spanBefore, spanAfter)) addChange(change, "other", "形の変更(円弧の角度)");
    else if (!sameAngle(before.startAngle, after.startAngle)) addChange(change, "rotated", `回転 ${degrees(angleDelta(before.startAngle, after.startAngle))}`);
    return;
  }
  if (before.type === "ELLIPSE" && after.type === "ELLIPSE") {
    if (!samePoint(before.center, after.center)) addChange(change, "moved", movedDetail(before.center, after.center));
    if (!sameAngle(before.rotation, after.rotation)) addChange(change, "rotated", `回転 ${degrees(angleDelta(before.rotation, after.rotation))}`);
    const ratioBefore = before.minorRadius / before.majorRadius;
    const ratioAfter = after.minorRadius / after.majorRadius;
    if (!sameLength(ratioBefore, ratioAfter) || !sameAngle(before.startParam, after.startParam) || !sameAngle(before.endParam, after.endParam)) addChange(change, "other", "形の変更");
    else if (!sameLength(before.majorRadius, after.majorRadius)) addChange(change, "resized", `大きさ ×${formatNumber(after.majorRadius / before.majorRadius)}`);
    return;
  }
  if (before.type === "POINT" && after.type === "POINT") {
    if (!samePoint(before.position, after.position)) addChange(change, "moved", movedDetail(before.position, after.position));
    return;
  }
  if ((before.type === "LWPOLYLINE" || before.type === "POLYLINE") && (after.type === "LWPOLYLINE" || after.type === "POLYLINE")) {
    if (before.closed !== after.closed) addChange(change, "other", before.closed ? "形の変更(閉じた線を開いた)" : "形の変更(線を閉じた)");
    else comparePoints(before.vertices, after.vertices, change);
    return;
  }
  if (before.type === "SPLINE" && after.type === "SPLINE") {
    if (before.closed !== after.closed) addChange(change, "other", "形の変更");
    else comparePoints(before.points, after.points, change);
    return;
  }
  if (before.type === "DIMENSION" && after.type === "DIMENSION") {
    if (before.kind !== after.kind || (before.p3 === undefined) !== (after.p3 === undefined)) {
      addChange(change, "other", "寸法の種類");
      return;
    }
    comparePoints(pointsOf(before), pointsOf(after), change);
    if (!sameAngle(before.rotation ?? 0, after.rotation ?? 0) && !change.kinds.has("rotated")) addChange(change, "rotated", `回転 ${degrees(angleDelta(before.rotation ?? 0, after.rotation ?? 0))}`);
    if (!sameValue(before.values, after.values) || before.styleName !== after.styleName) addChange(change, "other", "寸法の設定");
    return;
  }
  if (before.type === "LINE" && after.type === "LINE") {
    comparePoints(pointsOf(before), pointsOf(after), change);
    return;
  }
  addChange(change, "other", "図形の種類");
}

const dashKeyOf = (entity: CadEntity): string => ("lineDash" in entity ? entity.lineDash?.key : undefined) ?? "";
const weightOf = (entity: CadEntity): number => ("lineWeight" in entity ? entity.lineWeight : undefined) ?? -1;

/** 2 つの図形の違い。違いが無ければ null(keysDiffer = 比べる材料がすべて同じではない。個別に調べて違いが見つからなくても、変更として残す) */
function describeChange(before: CadEntity, after: CadEntity, blockKey: (block: CadBlock) => string, keysDiffer: boolean): Change | null {
  const change: Change = { kinds: new Set(), details: [] };
  compareGeometry(before, after, change, blockKey);
  if (before.layer !== after.layer) addChange(change, "other", `レイヤー「${before.layer}」→「${after.layer}」`);
  if (before.color.toLowerCase() !== after.color.toLowerCase()) addChange(change, "other", `色 ${before.color}→${after.color}`);
  if (dashKeyOf(before) !== dashKeyOf(after)) addChange(change, "other", "線種");
  if (!sameLength(weightOf(before), weightOf(after))) addChange(change, "other", "線の太さ");
  if (!sameLength(before.lineTypeScale ?? 1, after.lineTypeScale ?? 1)) addChange(change, "other", "線種尺度");
  if ((before.byLayer ?? 0) !== (after.byLayer ?? 0)) addChange(change, "other", "ByLayer の設定");
  if (change.kinds.size === 0 && keysDiffer) {
    // 個別には調べていない項目の違い(見落とさないように、項目の名前を出す)
    const fieldsBefore = entityFields(before, true, blockKey);
    const fieldsAfter = entityFields(after, true, blockKey);
    const names = [...new Set([...Object.keys(fieldsBefore), ...Object.keys(fieldsAfter)])].sort().filter((name) => canonical(fieldsBefore[name], null) !== canonical(fieldsAfter[name], null));
    addChange(change, "other", names.length > 0 ? `項目の変更(${names.join("・")})` : "その他の変更");
  }
  return change.kinds.size === 0 ? null : change;
}

function emptyCounts(): Record<DiffKind, number> {
  return { added: 0, deleted: 0, moved: 0, rotated: 0, resized: 0, attribute: 0, block: 0, other: 0 };
}

/** 同じ数どうしの組で、すべてが同じだけ動いているなら、並びの順に組む(穴をまとめて動かした、など)。組めなければ null */
function pairByCommonOffset(others: readonly CadEntity[], currents: readonly CadEntity[], otherIdx: readonly number[], currentIdx: readonly number[]): [number, number][] | null {
  const order = (entities: readonly CadEntity[], indices: readonly number[]) =>
    indices
      .map((index) => ({ index, point: referencePoint(entities[index]) }))
      .sort((p, q) => (Math.abs(p.point.x - q.point.x) > LENGTH_TOLERANCE ? p.point.x - q.point.x : p.point.y - q.point.y));
  const a = order(others, otherIdx);
  const b = order(currents, currentIdx);
  const dx = b[0].point.x - a[0].point.x;
  const dy = b[0].point.y - a[0].point.y;
  const pairs: [number, number][] = [];
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(b[i].point.x - a[i].point.x - dx) > LENGTH_TOLERANCE || Math.abs(b[i].point.y - a[i].point.y - dy) > LENGTH_TOLERANCE) return null;
    pairs.push([a[i].index, b[i].index]);
  }
  return pairs;
}

/**
 * 比べる相手(other。以前の図面)と、今の図面(current)の差分。
 * 追加 = 今の図面だけにある図形、削除 = 相手だけにある図形
 */
export function compareDrawings(other: readonly CadEntity[], current: readonly CadEntity[]): DrawingDiff {
  const blockKey = makeBlockKey();
  const otherKeys = other.map((entity) => canonical(entityFields(entity, true, blockKey), null));
  const currentKeys = current.map((entity) => canonical(entityFields(entity, true, blockKey), null));
  const otherMatched = new Uint8Array(other.length);
  const currentMatched = new Uint8Array(current.length);
  const otherIndexById = new Map<string, number>();
  other.forEach((entity, index) => {
    if (!otherIndexById.has(entity.id)) otherIndexById.set(entity.id, index);
  });

  // 1. まったく同じ図形。同じ ID どうしを先に
  let sameIdPairs = 0;
  current.forEach((entity, i) => {
    const j = otherIndexById.get(entity.id);
    if (j !== undefined && otherMatched[j] === 0 && otherKeys[j] === currentKeys[i]) {
      otherMatched[j] = 1;
      currentMatched[i] = 1;
      sameIdPairs++;
    }
  });
  const otherByKey = new Map<string, number[]>();
  other.forEach((_, j) => {
    if (otherMatched[j] === 1) return;
    const list = otherByKey.get(otherKeys[j]);
    if (list === undefined) otherByKey.set(otherKeys[j], [j]);
    else list.push(j);
  });
  const otherNext = new Map<string, number>();
  let otherIdPairs = 0;
  current.forEach((_, i) => {
    if (currentMatched[i] === 1) return;
    const list = otherByKey.get(currentKeys[i]);
    // 先頭から順に使う(shift は、同じ図形が多いと遅いため、読む位置を進める)
    if (list === undefined) return;
    const next = otherNext.get(currentKeys[i]) ?? 0;
    if (next >= list.length) return;
    otherNext.set(currentKeys[i], next + 1);
    const j = list[next];
    otherMatched[j] = 1;
    currentMatched[i] = 1;
    otherIdPairs++;
  });
  const unchangedPairs = sameIdPairs + otherIdPairs;
  const minPairs = Math.min(ID_TRUST_MIN_PAIRS, Math.min(other.length, current.length) / 2);
  const matchedById = sameIdPairs > 0 && sameIdPairs >= minPairs && sameIdPairs / unchangedPairs >= ID_TRUST_RATIO;

  const pairs: [number, number][] = [];
  // 2. 同じ ID・同じ種類(ID が信用できるときだけ)
  if (matchedById) {
    current.forEach((entity, i) => {
      if (currentMatched[i] === 1) return;
      const j = otherIndexById.get(entity.id);
      if (j === undefined || otherMatched[j] === 1 || other[j].type !== entity.type) return;
      otherMatched[j] = 1;
      currentMatched[i] = 1;
      pairs.push([j, i]);
    });
  }

  // 3. 形で組む
  const groups = new Map<string, { others: number[]; currents: number[] }>();
  const groupOf = (key: string) => {
    let group = groups.get(key);
    if (group === undefined) {
      group = { others: [], currents: [] };
      groups.set(key, group);
    }
    return group;
  };
  other.forEach((entity, j) => {
    if (otherMatched[j] === 0) groupOf(formKey(entity, blockKey)).others.push(j);
  });
  current.forEach((entity, i) => {
    if (currentMatched[i] === 0) groupOf(formKey(entity, blockKey)).currents.push(i);
  });
  for (const group of groups.values()) {
    if (group.others.length === 0 || group.currents.length === 0 || group.others.length !== group.currents.length) continue;
    const grouped = group.others.length === 1 ? [[group.others[0], group.currents[0]] as [number, number]] : pairByCommonOffset(other, current, group.others, group.currents);
    if (grouped === null) continue;
    for (const [j, i] of grouped) {
      otherMatched[j] = 1;
      currentMatched[i] = 1;
      pairs.push([j, i]);
    }
  }

  const items: DiffItem[] = [];
  let unchanged = unchangedPairs;
  for (const [j, i] of pairs) {
    const change = describeChange(other[j], current[i], blockKey, otherKeys[j] !== currentKeys[i]);
    if (change === null) {
      unchanged++;
      continue;
    }
    const kinds = DIFF_KINDS.filter((kind) => change.kinds.has(kind));
    items.push({ kinds, currentId: current[i].id, other: other[j], type: current[i].type, layer: current[i].layer, details: change.details });
  }
  current.forEach((entity, i) => {
    if (currentMatched[i] === 0) items.push({ kinds: ["added"], currentId: entity.id, other: null, type: entity.type, layer: entity.layer, details: [] });
  });
  other.forEach((entity, j) => {
    if (otherMatched[j] === 0) items.push({ kinds: ["deleted"], currentId: null, other: entity, type: entity.type, layer: entity.layer, details: [] });
  });
  const rank = (item: DiffItem) => DIFF_KINDS.indexOf(item.kinds[0]);
  const ordered = items.map((item, index) => ({ item, index })).sort((p, q) => rank(p.item) - rank(q.item) || p.index - q.index).map((entry) => entry.item);
  const counts = emptyCounts();
  for (const item of ordered) for (const kind of item.kinds) counts[kind]++;
  return { items: ordered, counts, unchanged, matchedById, currentCount: current.length, otherCount: other.length };
}
