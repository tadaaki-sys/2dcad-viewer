// 拘束のコマンド(Phase 34。要件 35 の第 1 段): GCHORIZONTAL・GCVERTICAL・GCPARALLEL・GCPERPENDICULAR・DELCONSTRAINT・CONSTRAINTBAR。
// React にも画面にも依存しない。図面は直接変えず、依頼を返す(app/document/constraints.ts が適用する)。
import { CONSTRAINT_KIND_LABELS } from "../../core/constraint/constraints";
import type { CadConstraintKind } from "../../types/cad";
import { IN_BLOCK_EDITOR_MESSAGE } from "./blockCommands";
import { NOT_READY_MESSAGE, startWithTargets } from "./editCommands";
import type { Step } from "./editCommands";
import { NO_DOCUMENT_MESSAGE } from "./types";
import type { AppCommandContext, AppCommandDefinition, AppRequest } from "./types";

function refused(context: AppCommandContext): { type: "done"; messages: readonly string[] } | null {
  if (!context.isDocumentOpen) return { type: "done", messages: [NO_DOCUMENT_MESSAGE] };
  // ブロックの中の図形には、拘束を付けない(ブロックの定義に戻すと、拘束は持てない)
  if (context.blockEditing !== undefined && context.blockEditing !== null) return { type: "done", messages: [IN_BLOCK_EDITOR_MESSAGE] };
  if (!context.editing.ready) return { type: "done", messages: [NOT_READY_MESSAGE] };
  return null;
}

/** 線をクリックする段階。onPicked は、次の段階か、終わり(依頼)か、選び直してもらう理由(文字列)を返す */
function pickLineStep(context: AppCommandContext, kind: CadConstraintKind, prompt: string, onPicked: (id: string) => Step | { type: "done"; requests: readonly AppRequest[] } | string): Step {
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
      const picked = context.editing.pickEntity(input.point, `${label}の拘束`, "line");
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

export const CONSTRAINT_COMMANDS: readonly AppCommandDefinition[] = [
  { name: "GCHORIZONTAL", aliases: ["GCH"], description: "水平の拘束: 線を水平に保つ(編集しても、水平のまま)", start: singleLine("horizontal") },
  { name: "GCVERTICAL", aliases: ["GCV"], description: "垂直の拘束: 線を垂直に保つ(編集しても、垂直のまま)", start: singleLine("vertical") },
  { name: "GCPARALLEL", aliases: ["GCPA"], description: "平行の拘束: 2 本の線を平行に保つ(2 本目を 1 本目に合わせる)", start: twoLines("parallel") },
  { name: "GCPERPENDICULAR", aliases: ["GCPE"], description: "直交の拘束: 2 本の線を直角に保つ(2 本目を 1 本目に合わせる)", start: twoLines("perpendicular") },
  {
    name: "DELCONSTRAINT",
    description: "選んだ線に付いた拘束を、すべて外す(線は動かさない)",
    start: (context) => refused(context) ?? startWithTargets("DELCONSTRAINT", context, (targets, notice) => ({ type: "done", messages: notice, requests: [{ type: "deleteConstraints", ids: targets }] })),
  },
  {
    name: "CONSTRAINTBAR",
    description: "図面の上の拘束の記号(― | ∥ ⊥)を、出す・隠す",
    start: (context) => (context.isDocumentOpen ? { type: "done", requests: [{ type: "toggleConstraintMarks" }] } : { type: "done", messages: [NO_DOCUMENT_MESSAGE] }),
  },
];
