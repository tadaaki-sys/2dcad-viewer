// 拘束のコマンド(要件 35)。第 1 段(Phase 34): GCHORIZONTAL・GCVERTICAL・GCPARALLEL・GCPERPENDICULAR。
// 第 2 段(Phase 35): GCCONCENTRIC・GCTANGENT・GCCOINCIDENT。第 3 段(Phase 36): DIMCONSTRAINT。共通: DELCONSTRAINT・CONSTRAINTBAR。
// React にも画面にも依存しない。図面は直接変えず、依頼を返す(app/document/constraints.ts が適用する)。
import { CONSTRAINT_KIND_LABELS, CONSTRAINT_POINT_LABELS, constraintPointAt } from "../../core/constraint/constraints";
import { layoutDimension } from "../../core/dimension/dimensionGeometry";
import { formatDimensionAngle, formatDimensionDiameter, formatDimensionLength, formatDimensionRadius } from "../../core/dimension/dimensionFormat";
import type { CadConstraintKind, CadConstraintPoint, CadDimension, Point2D } from "../../types/cad";
import { IN_BLOCK_EDITOR_MESSAGE } from "./blockCommands";
import { NOT_READY_MESSAGE, startWithTargets } from "./editCommands";
import type { Step } from "./editCommands";
import { NO_DOCUMENT_MESSAGE } from "./types";
import type { AppCommandContext, AppCommandDefinition, AppRequest } from "./types";

/** 拘束の番号の入力(例: 「K5」「k5」「5」。1 つだけ)。読めなければ null */
export function parseConstraintId(text: string): string | null {
  const match = /^K?(\d+)$/i.exec(text.trim());
  if (match === null || Number(match[1]) <= 0) return null;
  return `K${Number(match[1])}`;
}

/** DELCONSTRAINT: 選択があれば、その図形の拘束をすべて外す。無ければ、図形の選択か、拘束の番号を待つ(Phase 37) */
function delConstraint(context: AppCommandContext): Step | { type: "done"; requests?: readonly AppRequest[]; messages?: readonly string[] } {
  const byTargets = (targets: readonly string[], notice: readonly string[]) => ({ type: "done" as const, messages: notice, requests: [{ type: "deleteConstraints" as const, ids: targets }] });
  if (context.editing.getSelection().length > 0) return startWithTargets("DELCONSTRAINT", context, byTargets);
  const step: Step = {
    type: "prompt",
    prompt: "拘束を外す図形を選択して Enter を押すか、外す拘束の番号を 1 つ入力してください(例: K5)",
    expect: "selection",
    onInput: (input) => {
      if (input.ids.length === 0) return { ...step, messages: ["図形が選択されていません。図形を選択するか、拘束の番号を入力してください(Esc で取り消し)"] };
      const resolved = context.editing.resolveTargets(input.ids);
      if (resolved.editable.length === 0) return { type: "done", messages: [`DELCONSTRAINT: 編集できる図形が選択されていません(${resolved.reason ?? "対象がありません"})`] };
      return byTargets(resolved.editable, resolved.skipped > 0 ? [`編集できない図形 ${resolved.skipped} 個は除きました(${resolved.reason ?? ""})`] : []);
    },
    onText: (input) => {
      const id = parseConstraintId(input.text);
      if (id === null) return { ...step, messages: [`拘束の番号を読めません: ${input.text.trim()}(番号を 1 つ。例: K5)`] };
      return { type: "done", requests: [{ type: "deleteConstraintById", constraintId: id }] };
    },
  };
  return step;
}

function refused(context: AppCommandContext): { type: "done"; messages: readonly string[] } | null {
  if (!context.isDocumentOpen) return { type: "done", messages: [NO_DOCUMENT_MESSAGE] };
  // ブロックの中の図形には、拘束を付けない(ブロックの定義に戻すと、拘束は持てない)
  if (context.blockEditing !== undefined && context.blockEditing !== null) return { type: "done", messages: [IN_BLOCK_EDITOR_MESSAGE] };
  if (!context.editing.ready) return { type: "done", messages: [NOT_READY_MESSAGE] };
  return null;
}

/** 図形をクリックする段階。onPicked は、次の段階か、終わり(依頼)か、選び直してもらう理由(文字列)を返す */
function pickLineStep(
  context: AppCommandContext,
  kind: CadConstraintKind,
  prompt: string,
  onPicked: (id: string) => Step | { type: "done"; requests: readonly AppRequest[] } | string,
  /** any = 線・円・円弧など、どの図形も */
  pickKind: "line" | "circular" | "any" = "line",
): Step {
  const label = CONSTRAINT_KIND_LABELS[kind];
  const step: Step = {
    type: "prompt",
    prompt,
    expect: "point",
    rawPoints: true,
    acceptsEnter: true,
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [`${label}の拘束を付けずに終了しました`] };
      if (input.kind !== "point") return step;
      const picked = context.editing.pickEntity(input.point, `${label}の拘束`, pickKind === "any" ? undefined : pickKind);
      if (!picked.ok) return { ...step, messages: [picked.message] };
      const next = onPicked(picked.id);
      return typeof next === "string" ? { ...step, messages: [next] } : next;
    },
  };
  return step;
}

function singleLine(kind: "horizontal" | "vertical") {
  return (context: AppCommandContext) =>
    refused(context) ??
    pickLineStep(context, kind, `${CONSTRAINT_KIND_LABELS[kind]}にする線をクリックしてください(始点を中心に回します)[Enter=終了]`, (id) => ({ type: "done", requests: [{ type: "addConstraint", kind, ids: [id] }] }));
}

function twoLines(kind: "parallel" | "perpendicular") {
  const label = CONSTRAINT_KIND_LABELS[kind];
  return (context: AppCommandContext) =>
    refused(context) ??
    pickLineStep(context, kind, `${label}の拘束: 基準の線をクリックしてください[Enter=終了]`, (first) =>
      pickLineStep(context, kind, `${label}の拘束: 合わせる線をクリックしてください(始点を中心に回します)[Enter=終了]`, (second) =>
        second === first ? "同じ線どうしには付けられません。別の線をクリックしてください" : { type: "done", requests: [{ type: "addConstraint", kind, ids: [first, second] }] },
      ),
    );
}

/** 円・円弧どうし(同心)、線・円・円弧(接線)。基準の図形 → 合わせる図形(2 つ目が動く) */
function twoShapes(kind: "concentric" | "tangent") {
  const label = CONSTRAINT_KIND_LABELS[kind];
  const pickKind = kind === "concentric" ? "circular" : "any";
  const noun = kind === "concentric" ? "円・円弧" : "図形";
  return (context: AppCommandContext) =>
    refused(context) ??
    pickLineStep(
      context,
      kind,
      `${label}の拘束: 基準の${noun}をクリックしてください[Enter=終了]`,
      (first) =>
        pickLineStep(
          context,
          kind,
          `${label}の拘束: 合わせる${noun}をクリックしてください(平行移動します)[Enter=終了]`,
          (second) => (second === first ? "同じ図形どうしには付けられません。別の図形をクリックしてください" : { type: "done", requests: [{ type: "addConstraint", kind, ids: [first, second] }] }),
          pickKind,
        ),
      pickKind,
    );
}

/** クリックした図形の、一致に使う点(線・円弧は、クリックに近い端。円は中心。center = 中心を選ぶ) */
function pointNear(context: AppCommandContext, id: string, click: Point2D, center: boolean): CadConstraintPoint | string {
  const entity = context.editing.entityOf(id);
  if (entity === null) return "図形が見つかりません";
  if (entity.type !== "LINE" && entity.type !== "CIRCLE" && entity.type !== "ARC") return "一致の拘束は、線・円・円弧にだけ付けられます";
  if (center) return entity.type === "LINE" ? "線には中心がありません(端をクリックしてください)" : "center";
  if (entity.type === "CIRCLE") return "center";
  let best: CadConstraintPoint = "start";
  let bestDistance = Infinity;
  for (const point of ["start", "end"] as const) {
    const at = constraintPointAt(entity, point);
    if (at === null) continue;
    const distance = Math.hypot(at.x - click.x, at.y - click.y);
    if (distance < bestDistance) {
      best = point;
      bestDistance = distance;
    }
  }
  return best;
}

/** 一致: 点をクリックする段階(線・円弧の端はクリックに近い方。C で円弧の中心) */
function pickPointStep(context: AppCommandContext, prompt: string, onPicked: (id: string, point: CadConstraintPoint) => Step | { type: "done"; requests: readonly AppRequest[] } | string, center = false): Step {
  const step: Step = {
    type: "prompt",
    prompt: center ? `${prompt}(中心を選びます。円・円弧をクリック)[Enter=終了]` : `${prompt}[C=円弧の中心 / Enter=終了]`,
    expect: "point",
    rawPoints: true,
    acceptsEnter: true,
    keywords: center ? [] : ["C"],
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: ["一致の拘束を付けずに終了しました"] };
      if (input.kind === "keyword") return pickPointStep(context, prompt, onPicked, true);
      if (input.kind !== "point") return step;
      const picked = context.editing.pickEntity(input.point, "一致の拘束", undefined);
      if (!picked.ok) return { ...step, messages: [picked.message] };
      const point = pointNear(context, picked.id, input.point, center);
      if (point !== "start" && point !== "end" && point !== "center") return { ...step, messages: [point] };
      const next = onPicked(picked.id, point);
      return typeof next === "string" ? { ...step, messages: [next] } : next;
    },
  };
  return step;
}

function coincident(context: AppCommandContext) {
  return (
    refused(context) ??
    pickPointStep(context, "一致の拘束: 基準の点(線・円弧の端、円の中心)をクリックしてください", (first, firstPoint) =>
      pickPointStep(context, `一致の拘束: 合わせる点をクリックしてください(基準は ${first} の${CONSTRAINT_POINT_LABELS[firstPoint]}。線の端は伸び縮み、円・円弧は平行移動します)`, (second, secondPoint) =>
        second === first ? "同じ図形どうしには付けられません。別の図形をクリックしてください" : { type: "done", requests: [{ type: "addConstraint", kind: "coincident", ids: [first, second], points: [firstPoint, secondPoint] }] },
      ),
    )
  );
}

/** 寸法の値の文字(寸法の表示と同じ単位・桁) */
function valueText(dimension: CadDimension, value: number): string {
  if (dimension.kind === "radius") return formatDimensionRadius(value, dimension.values);
  if (dimension.kind === "diameter") return formatDimensionDiameter(value, dimension.values);
  if (dimension.kind === "angular") return formatDimensionAngle(value, dimension.values);
  return formatDimensionLength(value, dimension.values);
}

/** 入力する値の単位の説明 */
function unitHint(dimension: CadDimension): string {
  if (dimension.kind === "angular") return "度";
  return dimension.values.unit;
}

/** DIMCONSTRAINT: 寸法をクリック → 値(Enter = いまの値のまま駆動寸法にする。駆動寸法なら、新しい値) */
function dimConstraint(context: AppCommandContext) {
  const denied = refused(context);
  if (denied !== null) return denied;
  const pick: Step = {
    type: "prompt",
    prompt: "駆動寸法にする寸法(図形に関連付いた寸法)をクリックしてください。駆動寸法なら、値を変えます[Enter=終了]",
    expect: "point",
    rawPoints: true,
    acceptsEnter: true,
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: ["DIMCONSTRAINT を終了しました"] };
      if (input.kind !== "point") return pick;
      const picked = context.editing.pickEntity(input.point, "駆動寸法", "dimension");
      if (!picked.ok) return { ...pick, messages: [picked.message] };
      const dimension = context.editing.entityOf(picked.id);
      if (dimension === null || dimension.type !== "DIMENSION") return { ...pick, messages: ["寸法をクリックしてください"] };
      const driving = context.editing.drivingValueOf?.(picked.id) ?? null;
      const measured = layoutDimension(dimension)?.value ?? null;
      const now = driving ?? measured;
      const nowText = now === null ? "" : `いま ${valueText(dimension, now)}。`;
      const ask: Step = {
        type: "prompt",
        prompt:
          driving === null
            ? `寸法 ${picked.id} を駆動寸法にします。値を入力してください(${nowText}単位 ${unitHint(dimension)})[Enter=いまの値のまま]`
            : `駆動寸法 ${picked.id} の新しい値を入力してください(${nowText}単位 ${unitHint(dimension)})[Enter=終了]`,
        expect: "point",
        acceptsEnter: true,
        acceptsDistance: true,
        numberMeaning: "plain",
        onInput: (value) => {
          if (value.kind === "enter") {
            return driving === null ? { type: "done", requests: [{ type: "drivingDimension", id: picked.id }] } : { type: "done", messages: ["駆動寸法の値を変えずに終了しました"] };
          }
          if (value.kind !== "distance") return { ...ask, messages: ["値は、数値で入力してください"] };
          if (!Number.isFinite(value.value) || !(value.value > 0)) return { ...ask, messages: ["値は 0 より大きい数にしてください"] };
          if (dimension.kind === "angular" && !(value.value < 180)) return { ...ask, messages: ["角度は 0° より大きく 180° より小さくしてください"] };
          return { type: "done", requests: [{ type: "drivingDimension", id: picked.id, value: value.value }] };
        },
      };
      return ask;
    },
  };
  return pick;
}

export const CONSTRAINT_COMMANDS: readonly AppCommandDefinition[] = [
  { name: "GCHORIZONTAL", aliases: ["GCH"], description: "水平の拘束: 線を水平に保つ(編集しても、水平のまま)", start: singleLine("horizontal") },
  { name: "GCVERTICAL", aliases: ["GCV"], description: "垂直の拘束: 線を垂直に保つ(編集しても、垂直のまま)", start: singleLine("vertical") },
  { name: "GCPARALLEL", aliases: ["GCPA"], description: "平行の拘束: 2 本の線を平行に保つ(2 本目を 1 本目に合わせる)", start: twoLines("parallel") },
  { name: "GCPERPENDICULAR", aliases: ["GCPE"], description: "直交の拘束: 2 本の線を直角に保つ(2 本目を 1 本目に合わせる)", start: twoLines("perpendicular") },
  { name: "GCCONCENTRIC", aliases: ["GCCON"], description: "同心の拘束: 円・円弧の中心を重ねて保つ(2 つ目を平行移動して合わせる)", start: twoShapes("concentric") },
  { name: "GCTANGENT", aliases: ["GCTAN"], description: "接線の拘束: 線と円・円弧、または円・円弧どうしが接するように保つ(2 つ目を平行移動して合わせる)", start: twoShapes("tangent") },
  { name: "GCCOINCIDENT", aliases: ["GCCO"], description: "一致の拘束: 2 つの点(線・円弧の端、円・円弧の中心)を重ねて保つ(2 つ目を合わせる)", start: coincident },
  {
    name: "DIMCONSTRAINT",
    aliases: ["DCON"],
    description: "駆動寸法: 図形に関連付いた寸法の値を保つ。値を変えると図形が動く(水平・垂直・平行・半径・直径・角度)。駆動寸法をクリックすると、値を変える",
    start: dimConstraint,
  },
  {
    name: "DELCONSTRAINT",
    description: "選んだ図形に付いた拘束を、すべて外す。図形を選ばずに始めると、拘束の番号(例: K5)を 1 つ入力して、その拘束だけを外せる(図形は動かさない)",
    start: (context) => refused(context) ?? delConstraint(context),
  },
  {
    name: "CONSTRAINTBAR",
    description: "図面の上の拘束の記号(― | ∥ ⊥ ◎ T ●・駆動寸法の印)を、出す・隠す",
    start: (context) => (context.isDocumentOpen ? { type: "done", requests: [{ type: "toggleConstraintMarks" }] } : { type: "done", messages: [NO_DOCUMENT_MESSAGE] }),
  },
];
