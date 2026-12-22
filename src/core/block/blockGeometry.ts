// ブロックの参照(INSERT)の形(Phase 20): 定義の中身を、参照の位置・回転・倍率・鏡像で、図面の座標へ写す。
// 画面にも図面データの保存にも依存しない純粋な処理。結果は、参照のオブジェクトごとに覚えておく(参照・定義は変更のたびに新しいオブジェクトになるので、古くならない)。
import { BYLAYER_COLOR, BYLAYER_LINETYPE, BYLAYER_LINEWEIGHT, byLayerMaskOf } from "../style/byLayer";
import { composeAffine, transformEntityGeometry } from "../geometry/transform";
import type { Affine2D, CadBlock, CadEntity, CadInsert, CadXrefState, Point2D } from "../../types/cad";
import { attributeShown } from "./blockAttributes";
import { effectiveBlock } from "./parametric";

/** 入れ子のブロックを展開する深さの上限(取り込みの MAX_INSERT_DEPTH と同じ) */
export const MAX_BLOCK_DEPTH = 64;

/** 中身のうち、参照のレイヤー・色などを受け継ぐ図形のレイヤー名 */
export const INHERITING_LAYER = "0";

/** 定義の座標から、図面の座標への変換(基準点 → 原点 → 鏡像 → 拡大 → 回転 → 挿入点) */
export function insertMatrix(insert: CadInsert): Affine2D {
  const { basePoint } = insert.block;
  const cos = Math.cos(insert.rotation);
  const sin = Math.sin(insert.rotation);
  const s = insert.scale;
  const m = insert.mirrored === true ? -1 : 1;
  // 線形部分 = 回転 × 拡大 × 鏡像(Y を反転)。列ベクトル: X 軸 → s(cos, sin)、Y 軸 → m·s(-sin, cos)
  const linear: Affine2D = [s * cos, s * sin, -m * s * sin, m * s * cos, 0, 0];
  const toOrigin: Affine2D = [1, 0, 0, 1, -basePoint.x, -basePoint.y];
  const toPosition: Affine2D = [1, 0, 0, 1, insert.position.x, insert.position.y];
  return composeAffine(composeAffine(toOrigin, linear), toPosition);
}

/**
 * 中身の図形に、参照のレイヤー・色などを受け継がせる(レイヤー "0" の図形だけ)。ByLayer の属性は、参照の値になり、
 * 参照のその属性も ByLayer なら、印を残す(参照のレイヤーに従う)。参照が自分で指定した属性なら、印を外す(分解しても、見た目と ByLayer の規則が食い違わない)。
 */
export function inheritFromInsert(child: CadEntity, insert: CadInsert): CadEntity {
  if (child.layer !== INHERITING_LAYER) return child;
  const bits = byLayerMaskOf(child);
  const insertBits = byLayerMaskOf(insert as { byLayer?: number });
  let nextBits = bits;
  const next = { ...child, layer: insert.layer } as CadEntity & { lineDash?: unknown; lineWeight?: unknown; byLayer?: number };
  const take = (bit: number): void => {
    if ((insertBits & bit) === 0) nextBits &= ~bit;
  };
  if ((bits & BYLAYER_COLOR) !== 0) {
    next.color = insert.color;
    take(BYLAYER_COLOR);
  }
  if ((bits & BYLAYER_LINETYPE) !== 0 && child.type !== "POINT" && child.type !== "TEXT") {
    if (insert.lineDash === undefined) delete next.lineDash;
    else next.lineDash = insert.lineDash;
    take(BYLAYER_LINETYPE);
  }
  if ((bits & BYLAYER_LINEWEIGHT) !== 0 && child.type !== "POINT" && child.type !== "TEXT" && child.type !== "DIMENSION") {
    if (insert.lineWeight === undefined) delete next.lineWeight;
    else next.lineWeight = insert.lineWeight;
    take(BYLAYER_LINEWEIGHT);
  }
  if (nextBits === 0) delete next.byLayer;
  else next.byLayer = nextBits;
  return next as CadEntity;
}

/** 外部参照(Phase 23)として置いた参照か */
export function isXref(entity: CadEntity): entity is CadInsert & { xref: CadXrefState } {
  return entity.type === "INSERT" && entity.xref !== undefined;
}

/** 非表示の参照か: 非表示の外部参照(Phase 23)・非表示にした機械の図(Phase 28)。描かず、選べず、吸着もしない */
export function isHiddenInsert(entity: CadEntity): boolean {
  return entity.type === "INSERT" && (entity.xref?.hidden === true || entity.machineHidden === true);
}

/** ロックされた外部参照か(薄く描き、選べず、編集できない。吸着はできる) */
export function isLockedXref(entity: CadEntity): boolean {
  return entity.type === "INSERT" && entity.xref?.locked === true;
}

/**
 * 外部参照の中身を、置いた参照のレイヤーにする(Phase 23)。色・線種・線の太さは、参照したファイルで決まったものをそのまま使い、
 * ByLayer の印は外す(図面のレイヤーの設定を変えても、外部参照の中身の色は変わらない)。
 */
function xrefLeaf(child: CadEntity, layer: string): CadEntity {
  const next = { ...child, layer } as CadEntity & { byLayer?: number };
  delete next.byLayer;
  return next;
}

const expandCache = new WeakMap<CadInsert, readonly CadEntity[]>();

/**
 * 参照の中身を、図面の座標へ写した図形(1段だけ。中身の参照は、写した参照のまま)。ID は「参照の ID/中身の ID」。
 * レイヤー "0" の中身は、参照のレイヤー・色などを受け継ぐ。写せない(桁あふれ)中身は、除く。
 * 属性定義は、参照の値の文字になる(非表示・値が空のものは、除く)。
 */
export function expandInsert(insert: CadInsert): readonly CadEntity[] {
  let children = expandCache.get(insert);
  if (children === undefined) {
    const matrix = insertMatrix(insert);
    const result: CadEntity[] = [];
    // 非表示の外部参照(Phase 23)・非表示の機械の図(Phase 28)は、中身を持たないものとして扱う(描画・選択・吸着・範囲のどれにも出ない)
    // パラメトリックなブロック(Phase 27)は、参照のパラメータの値で伸び縮みさせた中身
    const definitionChildren = insert.xref?.hidden === true || insert.machineHidden === true ? [] : effectiveBlock(insert).entities;
    for (const definitionChild of definitionChildren) {
      // 属性定義(Phase 20d)は、参照の値の文字に置き換える(非表示・空の値は描かない)
      const child = attributeShown(definitionChild, insert);
      if (child === null) continue;
      try {
        const moved = { ...transformEntityGeometry(child, matrix), id: `${insert.id}/${child.id}` } as CadEntity;
        result.push(insert.xref !== undefined ? xrefLeaf(moved, insert.layer) : inheritFromInsert(moved, insert));
      } catch {
        // 倍率 0・桁あふれなど、写せない中身は描かない(図面のデータは変えない)
      }
    }
    children = result;
    expandCache.set(insert, children);
  }
  return children;
}

const flattenCache = new WeakMap<CadInsert, readonly CadEntity[]>();

/** 参照の中身を、入れ子も含めて、参照ではない図形だけにしたもの(描画・選択・スナップ・範囲が使う)。深さの上限を超えた入れ子は、描かない */
export function flattenInsert(insert: CadInsert): readonly CadEntity[] {
  let leaves = flattenCache.get(insert);
  if (leaves === undefined) {
    const result: CadEntity[] = [];
    const visit = (entity: CadInsert, depth: number): void => {
      for (const child of expandInsert(entity)) {
        if (child.type !== "INSERT") result.push(child);
        else if (depth + 1 < MAX_BLOCK_DEPTH) visit(child, depth + 1);
      }
    };
    visit(insert, 0);
    leaves = result;
    flattenCache.set(insert, leaves);
  }
  return leaves;
}

/** 図形の一覧のうち、参照を中身(参照ではない図形)に置き換えたもの。参照が無ければ、渡した一覧そのもの */
export function flattenEntities(entities: readonly CadEntity[]): readonly CadEntity[] {
  if (!entities.some((entity) => entity.type === "INSERT")) return entities;
  const result: CadEntity[] = [];
  for (const entity of entities) {
    if (entity.type === "INSERT") result.push(...flattenInsert(entity));
    else result.push(entity);
  }
  return result;
}

const nestedCache = new WeakMap<CadBlock, boolean>();

/** 定義の中身に、参照(入れ子)があるか */
function hasNestedInsert(block: CadBlock): boolean {
  let nested = nestedCache.get(block);
  if (nested === undefined) {
    nested = block.entities.some((entity) => entity.type === "INSERT");
    nestedCache.set(block, nested);
  }
  return nested;
}

/**
 * 参照の中身のうち、表示する図形(描画・スナップが使う)。非表示のレイヤーにある参照は、入れ子も含めて、その中身ごと除く
 * (参照のレイヤーを非表示にすると、中身が別のレイヤーでも、まとめて消える)。中身の図形自身のレイヤーは、ここでは見ない(呼び出し側が見る)。
 */
export function visibleLeaves(insert: CadInsert, visibleLayerNames: Pick<ReadonlySet<string>, "has">): readonly CadEntity[] {
  if (!visibleLayerNames.has(insert.layer)) return [];
  // 入れ子が無ければ、覚えておいた展開をそのまま使う
  if (!hasNestedInsert(insert.block)) return flattenInsert(insert);
  const result: CadEntity[] = [];
  const visit = (entity: CadInsert, depth: number): void => {
    for (const child of expandInsert(entity)) {
      if (child.type !== "INSERT") result.push(child);
      else if (depth + 1 < MAX_BLOCK_DEPTH && visibleLayerNames.has(child.layer)) visit(child, depth + 1);
    }
  };
  visit(insert, 0);
  return result;
}

/** flattenEntities の、表示するものだけの版(非表示のレイヤーの参照は、中身ごと除く。参照でない図形は、そのまま) */
export function flattenVisibleEntities(entities: readonly CadEntity[], visibleLayerNames: ReadonlySet<string>): readonly CadEntity[] {
  if (!entities.some((entity) => entity.type === "INSERT")) return entities;
  const result: CadEntity[] = [];
  for (const entity of entities) {
    if (entity.type === "INSERT") result.push(...visibleLeaves(entity, visibleLayerNames));
    else result.push(entity);
  }
  return result;
}

/** 1つの定義(と、その入れ子)を展開したときの、中身の図形の数の上限。入れ子で数が掛け算で増える定義を作らせない(描画・選択が止まらないように) */
export const MAX_BLOCK_LEAVES = 1_000_000;

const leafCountCache = new WeakMap<CadBlock, number>();

/**
 * 定義を展開したときの、参照ではない図形の数(入れ子を含む)。定義ごとに覚えておくので、共有された入れ子を何度もたどらない。
 * 深さの上限(描かない入れ子)から先は数えない(循環した壊れたデータでも止まる)。
 */
export function blockLeafCount(block: CadBlock, depth = 0): number {
  if (depth >= MAX_BLOCK_DEPTH) return 0;
  const cached = leafCountCache.get(block);
  if (cached !== undefined) return cached;
  let count = 0;
  for (const entity of block.entities) count += entity.type === "INSERT" ? blockLeafCount(entity.block, depth + 1) : 1;
  leafCountCache.set(block, count);
  return count;
}

/** 図形の一覧を、定義の中身にしたときの、展開した図形の数 */
export function leafCountOf(entities: readonly CadEntity[]): number {
  let count = 0;
  for (const entity of entities) count += entity.type === "INSERT" ? blockLeafCount(entity.block, 1) : 1;
  return count;
}

/** 定義の座標の点を、参照の図面の座標へ */
export function insertPoint(insert: CadInsert, point: Point2D): Point2D {
  const [a, b, c, d, e, f] = insertMatrix(insert);
  return { x: a * point.x + c * point.y + e, y: b * point.x + d * point.y + f };
}

/**
 * 図形の一覧が、中身(入れ子を含む)で、ブロック target を参照しているか(自分自身を含む定義を作らないための検査)。
 * 一度調べた定義は、もう一度たどらない(共有された入れ子で、調べる量が掛け算で増えないように)。深すぎる入れ子は、参照しているとみなす(作らせない側に倒す)。
 */
export function blockUses(entities: readonly CadEntity[], target: string): boolean {
  const key = target.toUpperCase();
  const visited = new Set<CadBlock>();
  const visit = (list: readonly CadEntity[], depth: number): boolean => {
    if (depth >= MAX_BLOCK_DEPTH) return true;
    for (const entity of list) {
      if (entity.type !== "INSERT") continue;
      if (entity.block.name.toUpperCase() === key) return true;
      if (visited.has(entity.block)) continue;
      visited.add(entity.block);
      if (visit(entity.block.entities, depth + 1)) return true;
    }
    return false;
  };
  return visit(entities, 0);
}

/** 参照の、名前付きの基準点(Phase 20b)の、図面の座標。写せない(桁あふれ)点は除く */
export function insertNamedPoints(insert: CadInsert): Array<{ name: string; point: Point2D }> {
  // パラメトリックなブロック(Phase 27)の名前付きの基準点は、伸び縮みに合わせて動く
  const points = effectiveBlock(insert).basePoints;
  if (points === undefined || points.length === 0) return [];
  const result: Array<{ name: string; point: Point2D }> = [];
  for (const { name, point } of points) {
    const world = insertPoint(insert, point);
    if (Number.isFinite(world.x) && Number.isFinite(world.y)) result.push({ name, point: world });
  }
  return result;
}

/**
 * 図面の座標の点を、参照の定義の座標へ(insertPoint の逆)。倍率が正で有限な参照だけが対象で、戻せないときは null。
 * 名前付きの基準点を、置いた参照の上で指示する(BPOINT)ときに使う。
 */
export function definitionPoint(insert: CadInsert, world: Point2D): Point2D | null {
  const [a, b, c, d, e, f] = insertMatrix(insert);
  const det = a * d - b * c;
  if (!Number.isFinite(det) || det === 0) return null;
  const x = world.x - e;
  const y = world.y - f;
  const point = { x: (d * x - c * y) / det, y: (-b * x + a * y) / det };
  return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
}

/**
 * 名前付きの基準点 anchor(定義の座標)を、図面の点 picked に合わせて置くときの、参照の挿入点(基準点 basePoint が来る位置)。
 * 拡大・回転は、picked を中心に行う(倍率・回転を変えても、anchor は picked に残る)。鏡像はしない(挿入のときは、鏡像なし)。
 */
export function anchoredPosition(basePoint: Point2D, anchor: Point2D, picked: Point2D, scale: number, rotation: number): Point2D {
  const dx = (anchor.x - basePoint.x) * scale;
  const dy = (anchor.y - basePoint.y) * scale;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return { x: picked.x - (dx * cos - dy * sin), y: picked.y - (dx * sin + dy * cos) };
}
