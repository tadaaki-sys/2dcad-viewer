// 機械(Phase 28b。要件 44)の図ごとの操作: 表示/非表示(MSHOW)・整列(MALIGN)・投影基準線(表示専用の補助線)。
// React にも画面にも依存しない。どれも、DocumentSession.apply を通る1つの変更(Undo は1段階)。
// 非表示は、図の参照の目印(CadInsert.machineHidden)。連動と保存には、ふつうに加わる(見えないだけ)。
import { parameterValues } from "../../core/block/parametric";
import { MACHINE_HEIGHT, MACHINE_VIEW_KINDS, MACHINE_VIEW_LABELS, machineViewPositions } from "../../core/machine/machineRules";
import type { MachineSize } from "../../core/machine/machineRules";
import { getEntity } from "../../core/model";
import type { CadDocument } from "../../core/model";
import type { Change } from "../../core/history";
import type { CadInsert, CadMachine, CadMachineViewKind, Point2D } from "../../types/cad";
import type { MachineInfo } from "../commands/types";
import type { DocumentSession } from "./documentSession";
import type { Editability } from "./editability";
import type { EditOutcome } from "./editing";
import { frameOf } from "./machine";

const fail = (message: string): EditOutcome => ({ ok: false, message });

/** 名前(大文字・小文字を区別しない)で、機械を探す */
export function findMachine(document: CadDocument, name: string): CadMachine | undefined {
  const key = name.trim().toUpperCase();
  return document.machines.find((machine) => machine.name.toUpperCase() === key);
}

/** 機械の図(参照)。無い・参照でないときは undefined */
export function machineViewInsert(document: CadDocument, machine: CadMachine, kind: CadMachineViewKind): CadInsert | undefined {
  const id = machine.views[kind];
  const entity = id === undefined ? undefined : getEntity(document, id);
  return entity !== undefined && entity.type === "INSERT" ? entity : undefined;
}

/** 機械の寸法(L は正面図か平面図、W は平面図か側面図の値)。どの図にも無いときは null */
export function machineSize(document: CadDocument, machine: CadMachine): MachineSize | null {
  let length: number | undefined;
  let width: number | undefined;
  for (const kind of ["front", "top", "side"] as const) {
    const insert = machineViewInsert(document, machine, kind);
    if (insert === undefined) continue;
    const values = parameterValues(insert);
    length ??= values.L;
    width ??= values.W;
  }
  return length === undefined || width === undefined ? null : { length, width };
}

/** 図面の機械の一覧(MSHOW・MALIGN・機械のパネル用) */
export function machineInfos(document: CadDocument): MachineInfo[] {
  return document.machines.map((machine) => {
    const size = machineSize(document, machine);
    const views: Partial<Record<CadMachineViewKind, { id: string; shown: boolean }>> = {};
    for (const kind of MACHINE_VIEW_KINDS) {
      const insert = machineViewInsert(document, machine, kind);
      if (insert !== undefined) views[kind] = { id: insert.id, shown: insert.machineHidden !== true };
    }
    return { name: machine.name, length: size?.length ?? null, width: size?.width ?? null, gap: machine.gap, views };
  });
}

/** 図の表示の状態(非表示にしているか) */
export const isMachineViewHidden = (insert: CadInsert): boolean => insert.machineHidden === true;

/**
 * 機械の図を、表示・非表示にする。visibility = 種類 → 表示するか(書いていない図は、そのまま)。
 * 変わる図が、編集できないとき(ロックなど)は、何も変えずに断る。非表示の図も、L・W の連動には加わる
 */
export function setMachineViewsVisible(session: DocumentSession, editability: Editability, machineName: string, visibility: Partial<Record<CadMachineViewKind, boolean>>): EditOutcome {
  const NAME = "機械の表示を切り替え";
  const document = session.document;
  const machine = findMachine(document, machineName);
  if (machine === undefined) return fail(`${NAME}られません: 機械「${machineName}」がありません`);
  const changes: Change[] = [];
  const hiding: string[] = [];
  const showing: string[] = [];
  for (const kind of MACHINE_VIEW_KINDS) {
    const wanted = visibility[kind];
    const insert = machineViewInsert(document, machine, kind);
    if (wanted === undefined || insert === undefined) continue;
    if (wanted === !isMachineViewHidden(insert)) continue;
    const reason = editability.reasonFor(insert.id);
    if (reason !== null) return fail(`${NAME}られません: ${MACHINE_VIEW_LABELS[kind]}が編集できません(${reason})`);
    const { machineHidden: _hidden, ...rest } = insert;
    void _hidden;
    const after: CadInsert = wanted ? rest : { ...rest, machineHidden: true };
    const at = document.indexById.get(insert.id);
    if (at === undefined) continue;
    changes.push({ kind: "replace", before: insert, after, index: at });
    (wanted ? showing : hiding).push(MACHINE_VIEW_LABELS[kind]);
  }
  if (changes.length === 0) return fail(`${NAME}る図がありません(すでに、その表示になっています)`);
  const parts = [hiding.length > 0 ? `${hiding.join("・")}を非表示` : "", showing.length > 0 ? `${showing.join("・")}を表示` : ""].filter((part) => part !== "");
  const label = `機械「${machine.name}」の${parts.join("・")}`;
  const outcome = session.apply({ label, changes });
  if (!outcome.ok) return fail(`${NAME}られませんでした: ${outcome.error}`);
  return { ok: true, message: `${label}にしました。非表示の図は、見えず・直接は選べず・吸着もしませんが、グループ単位の選択と L・W の連動には加わります(MSHOW か、機械のパネルで、表示に戻せます)` };
}

/** 整列のしかた: rule = 規則どおりの位置へ(個別に動かした分を、元に戻す)。projection = 投影基準線だけそろえる(隙間は、そのまま) */
export type AlignMode = "rule" | "projection";

type Frame = readonly [number, number, number, number];

/** 図面の座標 → 機械の座標(正面図の基点が原点。正面図の向き・倍率を戻す) */
function toLocal(frame: Frame, origin: Point2D, point: Point2D): Point2D {
  const [a, b, c, d] = frame;
  const det = a * d - b * c;
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  return { x: (d * dx - c * dy) / det, y: (-b * dx + a * dy) / det };
}

/** 機械の座標 → 図面の座標 */
function toWorld(frame: Frame, origin: Point2D, local: Point2D): Point2D {
  const [a, b, c, d] = frame;
  return { x: origin.x + a * local.x + c * local.y, y: origin.y + b * local.x + d * local.y };
}

/**
 * 機械の図を、整列する。正面図が基準(動かさない)。kinds = 整列する図(省略 = 平面図と側面図)。
 * rule: 平面図は正面図の真上、側面図は右へ、機械の隙間どおりに。projection: 平面図は正面図と左右をそろえ、側面図は床の高さをそろえる(隙間は、そのまま)。
 * 動かす図が編集できないとき(ロックなど)は、何も変えずに断る
 */
export function alignMachine(session: DocumentSession, editability: Editability, machineName: string, mode: AlignMode, kinds?: readonly CadMachineViewKind[]): EditOutcome {
  const NAME = "機械を整列";
  const document = session.document;
  const machine = findMachine(document, machineName);
  if (machine === undefined) return fail(`${NAME}できません: 機械「${machineName}」がありません`);
  const front = machineViewInsert(document, machine, "front");
  if (front === undefined) return fail(`${NAME}できません: 正面図が無いので、基準がありません`);
  const size = machineSize(document, machine);
  if (size === null) return fail(`${NAME}できません: 機械の寸法(L・W)が分かりません`);
  const frame = frameOf(document, machine);
  const origin = front.position;
  const rule = machineViewPositions({ x: 0, y: 0 }, size, machine.gap);
  const targets: readonly CadMachineViewKind[] = (kinds ?? (["top", "side"] as const)).filter((kind) => kind !== "front");
  const changes: Change[] = [];
  const moved: string[] = [];
  for (const kind of MACHINE_VIEW_KINDS) {
    if (!targets.includes(kind)) continue;
    const insert = machineViewInsert(document, machine, kind);
    if (insert === undefined) continue;
    const current = toLocal(frame, origin, insert.position);
    const wanted: Point2D = mode === "rule" ? rule[kind] : kind === "top" ? { x: 0, y: current.y } : { x: current.x, y: 0 };
    const position = toWorld(frame, origin, wanted);
    if (Math.abs(position.x - insert.position.x) < 1e-9 && Math.abs(position.y - insert.position.y) < 1e-9) continue;
    const reason = editability.reasonFor(insert.id);
    if (reason !== null) return fail(`${NAME}できません: ${MACHINE_VIEW_LABELS[kind]}が編集できません(${reason})`);
    const at = document.indexById.get(insert.id);
    if (at === undefined) continue;
    changes.push({ kind: "replace", before: insert, after: { ...insert, position }, index: at });
    moved.push(MACHINE_VIEW_LABELS[kind]);
  }
  if (changes.length === 0) return { ok: true, message: `機械「${machine.name}」は、すでに整列しています` };
  const how = mode === "rule" ? "規則の位置へ" : "投影基準線に";
  const label = `機械「${machine.name}」を整列(${moved.join("・")}を${how})`;
  const outcome = session.apply({ label, changes });
  if (!outcome.ok) return fail(`${NAME}できませんでした: ${outcome.error}`);
  return { ok: true, message: `${label}しました` };
}

/** 投影基準線(表示専用の補助線)の 1 本。図面の座標 */
export type ProjectionGuide = { a: Point2D; b: Point2D };

/**
 * 機械の投影基準線(表示専用)。正面図の左右の端から平面図へ縦に 2 本、正面図の床と上端から側面図へ横に 2 本(機械の向きに従う)。
 * 表示している図だけを結ぶ。図面のデータには入らない(印刷にも出さない)
 */
export function projectionGuides(document: CadDocument): ProjectionGuide[] {
  const guides: ProjectionGuide[] = [];
  for (const machine of document.machines) {
    const front = machineViewInsert(document, machine, "front");
    const size = machineSize(document, machine);
    if (front === undefined || size === null || isMachineViewHidden(front)) continue;
    const frame = frameOf(document, machine);
    const origin = front.position;
    const at = (x: number, y: number): Point2D => toWorld(frame, origin, { x, y });
    const rule = machineViewPositions({ x: 0, y: 0 }, size, machine.gap);
    const top = machineViewInsert(document, machine, "top");
    const side = machineViewInsert(document, machine, "side");
    if (top !== undefined && !isMachineViewHidden(top)) {
      const far = rule.top.y + size.width / 2;
      guides.push({ a: at(0, 0), b: at(0, far) }, { a: at(size.length, 0), b: at(size.length, far) });
    }
    if (side !== undefined && !isMachineViewHidden(side)) {
      const far = rule.side.x + size.width / 2;
      guides.push({ a: at(0, 0), b: at(far, 0) }, { a: at(0, MACHINE_HEIGHT), b: at(far, MACHINE_HEIGHT) });
    }
  }
  return guides;
}
