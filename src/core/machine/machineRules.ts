// 機械(Phase 28。要件 43・44)の決まり: 3 つの図(平面・正面・側面)の並べ方(第三角法)と、L・W を変えたときの図の動き、機械の表の確かめ。
// 画面にもファイル形式にも依存しない純粋な処理。
//
// 並べ方(JIS の第三角法): 正面図を基準に、真上に平面図、右に側面図を置く。図の間の隙間は gap(mm)。
//   正面図の基点 = 尾端の床の位置(P)。平面図の基点 = 尾端の中心線の上、側面図の基点 = 幅の中心の床の位置。
//   正面図   P
//   平面図   (P.x,                      P.y + H + gap + W/2)    ← 尾端を正面図にそろえ、中心線は、幅 W の半分だけ上
//   側面図   (P.x + L + gap + W/2,      P.y)                    ← 正面図の右に gap あけ、幅の中心は、W の半分だけ右
//   H は、機械の高さ(固定。要件 45 の将来のパラメータ)。
// L・W が変わったときは、規則どおりの位置の差だけ、各図をずらす(利用者が個別にずらした分=オフセットは、そのまま残る)。
import type { CadMachine, CadMachineViewKind, Point2D } from "../../types/cad";

/** 機械の図の種類(平面・正面・側面の順) */
export const MACHINE_VIEW_KINDS: readonly CadMachineViewKind[] = ["top", "front", "side"];

export const MACHINE_VIEW_LABELS: Readonly<Record<CadMachineViewKind, string>> = { top: "平面図", front: "正面図", side: "側面図" };

/** 機械の高さ(mm。固定。内蔵の正面図・側面図の高さ) */
export const MACHINE_HEIGHT = 800;
/** 図の間の隙間の既定値と上限(mm) */
export const DEFAULT_MACHINE_GAP = 600;
export const MAX_MACHINE_GAP = 100_000;
/** 機械の数の上限 */
export const MAX_MACHINES = 500;
export const MAX_MACHINE_NAME_LENGTH = 40;

/** 機械の寸法(L・W)。単位は mm */
export type MachineSize = { length: number; width: number };

/** 規則どおりの、各図の基点の位置(P = 正面図の基点) */
export function machineViewPositions(origin: Point2D, size: MachineSize, gap: number): Record<CadMachineViewKind, Point2D> {
  return {
    front: { x: origin.x, y: origin.y },
    top: { x: origin.x, y: origin.y + MACHINE_HEIGHT + gap + size.width / 2 },
    side: { x: origin.x + size.length + gap + size.width / 2, y: origin.y },
  };
}

/**
 * L・W が変わったときの、各図のずれ(機械の座標。正面図の向きを基準にする)。
 * 正面図は動かない。平面図は、幅の半分だけ上へ。側面図は、長さの増えた分と、幅の半分だけ右へ。
 */
export function machineViewShift(kind: CadMachineViewKind, from: MachineSize, to: MachineSize): Point2D {
  const dw = (to.width - from.width) / 2;
  switch (kind) {
    case "front":
      return { x: 0, y: 0 };
    case "top":
      return { x: 0, y: dw };
    case "side":
      return { x: to.length - from.length + dw, y: 0 };
  }
}

/** 機械の名前の確かめ(空でない・長すぎない・制御文字が無い)。問題が無ければ null */
export function machineNameProblem(name: string): string | null {
  if (typeof name !== "string" || name.trim() === "" || name !== name.trim()) return "機械の名前が空です(前後の空白も不可)";
  if (name.length > MAX_MACHINE_NAME_LENGTH) return `機械の名前は ${MAX_MACHINE_NAME_LENGTH} 文字までです`;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return "機械の名前に、使えない文字があります";
  return null;
}

/**
 * 機械の表の確かめ(図面に適用するときも、プロジェクトファイルを読むときも、同じ決まり)。
 * 名前が重ならない・隙間が正しい・図の ID が文字列で、どの図も 1 つの機械の 1 つの図にだけ入る。問題が無ければ null
 */
export function machinesProblem(machines: readonly CadMachine[]): string | null {
  if (!Array.isArray(machines)) return "機械の表が正しくありません";
  if (machines.length > MAX_MACHINES) return `機械が多すぎます(${MAX_MACHINES} 個まで)`;
  const names = new Set<string>();
  const used = new Set<string>();
  for (const machine of machines) {
    if (typeof machine !== "object" || machine === null) return "機械が正しくありません";
    const bad = machineNameProblem(machine.name);
    if (bad !== null) return bad;
    const key = machine.name.toUpperCase();
    if (names.has(key)) return `機械の名前「${machine.name}」が重なります`;
    names.add(key);
    if (typeof machine.gap !== "number" || !Number.isFinite(machine.gap) || machine.gap < 0 || machine.gap > MAX_MACHINE_GAP) return `機械「${machine.name}」の図の間の隙間が正しくありません`;
    if (typeof machine.views !== "object" || machine.views === null || Array.isArray(machine.views)) return `機械「${machine.name}」の図が正しくありません`;
    let count = 0;
    for (const [kind, id] of Object.entries(machine.views)) {
      if (!MACHINE_VIEW_KINDS.includes(kind as CadMachineViewKind)) return `機械「${machine.name}」に、知らない図の種類があります: ${kind}`;
      if (typeof id !== "string" || id === "") return `機械「${machine.name}」の図の ID が正しくありません`;
      if (used.has(id)) return `図形 ${id} が、機械の複数の図に入ることになります`;
      used.add(id);
      count++;
    }
    if (count === 0) return `機械「${machine.name}」に、図がありません`;
  }
  return null;
}

/** 機械の図の ID → (機械の位置, 図の種類)。図形が機械の図かを、すぐ引くための表 */
export function machineViewIndex(machines: readonly CadMachine[]): Map<string, { index: number; kind: CadMachineViewKind }> {
  const index = new Map<string, { index: number; kind: CadMachineViewKind }>();
  machines.forEach((machine, at) => {
    for (const kind of MACHINE_VIEW_KINDS) {
      const id = machine.views[kind];
      if (id !== undefined) index.set(id, { index: at, kind });
    }
  });
  return index;
}

/** 機械の表から、削除された図(ids)を外す。図が無くなった機械は、表から消す。変わらなければ、同じ配列を返す */
export function pruneMachines(machines: readonly CadMachine[], removed: ReadonlySet<string>): readonly CadMachine[] {
  let changed = false;
  const result: CadMachine[] = [];
  for (const machine of machines) {
    const kept: Partial<Record<CadMachineViewKind, string>> = {};
    let count = 0;
    let dropped = false;
    for (const kind of MACHINE_VIEW_KINDS) {
      const id = machine.views[kind];
      if (id === undefined) continue;
      if (removed.has(id)) dropped = true;
      else {
        kept[kind] = id;
        count++;
      }
    }
    if (!dropped) {
      result.push(machine);
      continue;
    }
    changed = true;
    if (count > 0) result.push({ ...machine, views: kept });
  }
  return changed ? result : machines;
}
