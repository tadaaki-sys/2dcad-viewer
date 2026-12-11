// クリックした位置にある、編集できる図形を探す(TRIM・EXTEND・OFFSET・BREAK 共通)。React にも画面にも依存しない。
// 手順: 範囲が点の近くにあるものだけを、距離で調べる(全図形の距離を計算しない)。いちばん近い図形から順に、
// 編集できるか・対象の種類かを見て、最初に合うものを返す。合うものが無ければ、理由つきで断る。
import { FILLET_TYPES } from "../../core/geometry/fillet";
import { findEntitiesNearPoint } from "../../core/selection/Selection";
import { BOUNDS_STRIDE, computeAllEntityBounds } from "../../core/spatial/entityBounds";
import type { CadEntity, Point2D } from "../../types/cad";
import type { Editability } from "./editability";
import type { DocumentSession } from "./documentSession";

export type PickOutcome = { ok: true; entity: CadEntity } | { ok: false; message: string };

/** どの図形も「編集できる」とみなす(図形を変えない指定、描画順の基準などで使う。表示されているレイヤーの図形だけが当たる) */
export const ANY_EDITABILITY: Editability = { isEditable: () => true, reasonFor: () => null };

/** 線・円弧・円・折れ線(TRIM・OFFSET・BREAK の対象の種類) */
export const CURVE_TYPES: ReadonlySet<CadEntity["type"]> = new Set(["LINE", "ARC", "CIRCLE", "LWPOLYLINE", "POLYLINE"]);

/** 対象の種類ごとの、断りの文に入れる呼び名 */
const CURVE_LABEL = "線・円弧・円・折れ線";
const CHAIN_LABEL = "線・折れ線";
const TEXT_TYPES: ReadonlySet<CadEntity["type"]> = new Set(["TEXT"]);
const TEXT_LABEL = "文字(TEXT・MTEXT)";

const CIRCULAR_TYPES: ReadonlySet<CadEntity["type"]> = new Set(["CIRCLE", "ARC"]);
const LINE_TYPES: ReadonlySet<CadEntity["type"]> = new Set(["LINE"]);
const DIMENSION_TYPES: ReadonlySet<CadEntity["type"]> = new Set(["DIMENSION"]);
const INSERT_TYPES: ReadonlySet<CadEntity["type"]> = new Set(["INSERT"]);
/** どの種類の図形でも(描画順の基準の図形など) */
const ANY_TYPES: ReadonlySet<CadEntity["type"]> = new Set(["LINE", "ARC", "CIRCLE", "LWPOLYLINE", "POLYLINE", "ELLIPSE", "SPLINE", "TEXT", "POINT", "DIMENSION"]);

/** pickEntityAt に渡す、対象の種類と呼び名(kind: curve = 線・円弧・円・折れ線、chain = 線・折れ線、text = 文字、circular = 円・円弧、line = 線) */
export function pickTargetOf(kind: "curve" | "chain" | "text" | "circular" | "line" | "dimension" | "any" | "reference" | "insert" | "xref"): { types: ReadonlySet<CadEntity["type"]>; label: string } {
  if (kind === "any" || kind === "reference") return { types: ANY_TYPES, label: "図形" };
  if (kind === "insert") return { types: INSERT_TYPES, label: "ブロックの参照" };
  if (kind === "xref") return { types: INSERT_TYPES, label: "外部参照" };
  if (kind === "text") return { types: TEXT_TYPES, label: TEXT_LABEL };
  if (kind === "circular") return { types: CIRCULAR_TYPES, label: "円・円弧" };
  if (kind === "line") return { types: LINE_TYPES, label: "線(LINE)" };
  if (kind === "dimension") return { types: DIMENSION_TYPES, label: "寸法" };
  return kind === "chain" ? { types: FILLET_TYPES, label: CHAIN_LABEL } : { types: CURVE_TYPES, label: CURVE_LABEL };
}

/**
 * 点 point の位置にある図形(対象にできるもの)を、1つ探す。
 * @param toleranceWorld 図形を指すときの許容距離(図面上の長さ)
 * @param name 操作の名前(「トリム」など)。断りの文に使う
 * @param bounds 全図形の範囲(computeAllEntityBounds)。呼び出し側が持っているときは渡す(再計算しない)
 * @param targetLabel 対象の種類の呼び名。断りの文に使う
 */
export function pickEntityAt(
  session: DocumentSession,
  editability: Editability,
  point: Point2D,
  toleranceWorld: number,
  visibleLayerNames: ReadonlySet<string>,
  supportedTypes: ReadonlySet<CadEntity["type"]>,
  name: string,
  bounds: ArrayLike<number> = computeAllEntityBounds(session.document.entities),
  targetLabel: string = CURVE_LABEL,
): PickOutcome {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !(toleranceWorld > 0) || !Number.isFinite(toleranceWorld)) {
    return { ok: false, message: `${name}できませんでした: クリックの位置が正しくありません` };
  }
  const entities = session.document.entities;
  const near: CadEntity[] = [];
  for (let i = 0, o = 0; i < entities.length; i++, o += BOUNDS_STRIDE) {
    if (point.x >= bounds[o] - toleranceWorld && point.x <= bounds[o + 2] + toleranceWorld && point.y >= bounds[o + 1] - toleranceWorld && point.y <= bounds[o + 3] + toleranceWorld) near.push(entities[i]);
  }
  const hits = findEntitiesNearPoint(near, visibleLayerNames, point, toleranceWorld);
  if (hits.length === 0) return { ok: false, message: `${name}: クリックした所に図形がありません(図形の線の上をクリックしてください)` };
  let firstReason: string | null = null;
  for (const hit of hits) {
    const why = editability.reasonFor(hit.id);
    if (why !== null) {
      firstReason ??= why;
      continue;
    }
    if (!supportedTypes.has(hit.type)) {
      firstReason ??= `${hit.type} は、${name}できません(${targetLabel}が対象です)`;
      continue;
    }
    return { ok: true, entity: hit };
  }
  return { ok: false, message: `${name}できません: ${firstReason ?? "対象にできる図形がありません"}` };
}
