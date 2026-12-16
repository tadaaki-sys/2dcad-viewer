// パラメトリックなブロックのコマンド(Phase 27): CONVEYOR(標準コンベヤを置く。長さ L・幅 W → 挿入点 → 回転角)。
// BPARAMETER(ブロックにパラメータを付ける・範囲を変える・削除する。Phase 27b)・BRULE(ブロック編集中に、部品ごとの伸び縮みのきまりを決める。Phase 27b)。
// React にも画面にも依存しない。図面は直接変更せず、依頼を返す(app/document/parametric.ts が適用する)。
// 前回の長さ・幅を覚えておき、Enter で同じ寸法にできる。寸法は、置いたあとにプロパティ欄でも変えられる。
import { STANDARD_CONVEYOR_LENGTH, STANDARD_CONVEYOR_WIDTH } from "../../core/block/standardConveyor";
import { DEFAULT_MACHINE_GAP, MAX_MACHINE_GAP } from "../../core/machine/machineRules";
import { machineOutlinePreview } from "../../core/machine/machinePreview";
import { formatParameter, MAX_PARAMETER_VALUE, MAX_PARAMETERS, parameterNameProblem, parameterValueProblem, roundParameter, RULE_LABELS } from "../../core/block/parametric";
import type { CadBlockParameter, CadParametricRule, Point2D } from "../../types/cad";
import { isSamePoint } from "../drawing/newEntities";
import { IN_BLOCK_EDITOR_MESSAGE } from "./blockCommands";
import { endedMessage, guideLine, NOT_READY_MESSAGE, startWithTargets } from "./editCommands";
import type { Step } from "./editCommands";
import { NO_DOCUMENT_MESSAGE } from "./types";
import type { AppCommandContext, AppCommandDefinition, AppRequest, ParametricInfo } from "./types";

type Size = { length: number; width: number };

function rotationStep(context: AppCommandContext, size: Size, picked: Point2D): Step {
  const preview = context.editing.createConveyorPreview(size.length, size.width);
  const finish = (rotation: number) => ({ type: "done" as const, requests: [{ type: "placeConveyor" as const, position: picked, rotation, ...size }] });
  const step: Step = {
    type: "prompt",
    prompt: "向き(流れの方向)を指示するか、数値(度)で入力してください(Enter = 0度)",
    expect: "point",
    acceptsEnter: true,
    acceptsDistance: true,
    numberMeaning: "angle",
    basePoint: picked,
    preview: (cursor) => {
      if (isSamePoint(picked, cursor)) return preview(picked, 0);
      return [...preview(picked, Math.atan2(cursor.y - picked.y, cursor.x - picked.x)), guideLine(picked, cursor)];
    },
    onInput: (input) => {
      if (input.kind === "enter") return finish(0);
      if (input.kind === "distance") {
        if (!Number.isFinite(input.value)) return { ...step, messages: ["角度が正しくありません"] };
        return finish(((input.value % 360) * Math.PI) / 180);
      }
      if (input.kind !== "point") return step;
      if (isSamePoint(picked, input.point)) return { ...step, messages: ["挿入点と同じ点です(向きが決まりません)。別の点を指示してください"] };
      return finish(Math.atan2(input.point.y - picked.y, input.point.x - picked.x));
    },
  };
  return step;
}

function pointStep(context: AppCommandContext, size: Size): Step {
  const preview = context.editing.createConveyorPreview(size.length, size.width);
  const step: Step = {
    type: "prompt",
    prompt: `コンベヤ(L=${formatParameter(size.length)}・W=${formatParameter(size.width)})の尾端の中心を指示してください`,
    expect: "point",
    acceptsEnter: true,
    preview: (cursor) => preview(cursor, 0),
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("CONVEYOR", "コンベヤは置かれませんでした")] };
      if (input.kind !== "point") return step;
      return rotationStep(context, size, input.point);
    },
  };
  return step;
}

/** 数を聞く(Enter = 前回の値) */
function sizeStep(parameter: CadBlockParameter, label: string, fallback: number, next: (value: number) => Step): Step {
  const step: Step = {
    type: "prompt",
    prompt: `${label} ${parameter.name} を入力してください(${formatParameter(parameter.min)}〜${formatParameter(parameter.max)} mm。Enter = ${formatParameter(fallback)})`,
    expect: "point",
    acceptsEnter: true,
    acceptsDistance: true,
    numberMeaning: "plain",
    onInput: (input) => {
      if (input.kind === "enter") return next(fallback);
      if (input.kind !== "distance") return { ...step, messages: [`${label}は、数値で入力してください`] };
      const problem = parameterValueProblem(parameter, input.value);
      if (problem !== null) return { ...step, messages: [problem] };
      return next(input.value);
    },
  };
  return step;
}

function createConveyorCommand(): AppCommandDefinition {
  let last: Size = { length: STANDARD_CONVEYOR_LENGTH, width: STANDARD_CONVEYOR_WIDTH };
  return {
    name: "CONVEYOR",
    aliases: ["CONV"],
    description: "標準コンベヤ(上面)を置く(長さ L・幅 W。置いたあとも、プロパティ欄で寸法を変えられる)",
    start: (context) => {
      if (!context.isDocumentOpen) return { type: "done", messages: [NO_DOCUMENT_MESSAGE] };
      if (!context.editing.ready) return { type: "done", messages: [NOT_READY_MESSAGE] };
      // 図面に定義が無ければ、ブロック表に足すので、ブロック編集の最中は断る
      if (context.blockEditing !== undefined && context.blockEditing !== null) return { type: "done", messages: [IN_BLOCK_EDITOR_MESSAGE] };
      if (!context.drawTarget.ok) return { type: "done", messages: [context.drawTarget.reason] };
      // 範囲の確かめは、図面の定義の範囲で行う(BPARAMETER で範囲を変えたものも。置くときにも、もう一度確かめる)
      const { length: lengthParameter, width: widthParameter } = context.editing.conveyorParameters();
      return sizeStep(lengthParameter, "長さ", last.length, (length) =>
        sizeStep(widthParameter, "幅", last.width, (width) => {
          last = { length, width };
          return pointStep(context, last);
        }),
      );
    },
  };
}

// ---- MACHINE(Phase 28) ----

function machinePointStep(size: Size, gap: number): Step {
  const step: Step = {
    type: "prompt",
    prompt: `機械(L=${formatParameter(size.length)}・W=${formatParameter(size.width)}・隙間 ${formatParameter(gap)})の、正面図の基点(尾端の床の位置)を指示してください`,
    expect: "point",
    acceptsEnter: true,
    preview: (cursor) => machineOutlinePreview(cursor, size, gap),
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("MACHINE", "機械は置かれませんでした")] };
      if (input.kind !== "point") return step;
      return { type: "done", requests: [{ type: "placeMachine", position: input.point, ...size, gap }] };
    },
  };
  return step;
}

function createMachineCommand(): AppCommandDefinition {
  let last: Size & { gap: number } = { length: STANDARD_CONVEYOR_LENGTH, width: STANDARD_CONVEYOR_WIDTH, gap: DEFAULT_MACHINE_GAP };
  return {
    name: "MACHINE",
    aliases: ["MACH"],
    description: "コンベヤの機械を置く(平面・正面・側面の 3 つの図。L・W は、どの図で変えても 3 つとも変わる)",
    start: (context) => {
      if (!context.isDocumentOpen) return { type: "done", messages: [NO_DOCUMENT_MESSAGE] };
      if (!context.editing.ready) return { type: "done", messages: [NOT_READY_MESSAGE] };
      // 図面に定義が無ければ、ブロック表に足すので、ブロック編集の最中は断る
      if (context.blockEditing !== undefined && context.blockEditing !== null) return { type: "done", messages: [IN_BLOCK_EDITOR_MESSAGE] };
      if (!context.drawTarget.ok) return { type: "done", messages: [context.drawTarget.reason] };
      const { length: lengthParameter, width: widthParameter } = context.editing.conveyorParameters();
      return sizeStep(lengthParameter, "長さ", last.length, (length) =>
        sizeStep(widthParameter, "幅", last.width, (width) =>
          numberStep(
            `図の間の隙間を入力してください(0〜${formatParameter(MAX_MACHINE_GAP)} mm。Enter = ${formatParameter(last.gap)})`,
            last.gap,
            (value) => (value >= 0 && value <= MAX_MACHINE_GAP ? null : `隙間は、0〜${formatParameter(MAX_MACHINE_GAP)} mm にしてください`),
            (gap) => {
              last = { length, width, gap };
              return machinePointStep({ length, width }, gap);
            },
            "機械は置かれませんでした",
          ),
        ),
      );
    },
  };
}

// ---- BPARAMETER ----

type Done = { type: "done"; requests?: readonly AppRequest[]; messages?: readonly string[] };

/** 数を聞く。fallback があれば、Enter = その値 */
function numberStep(prompt: string, fallback: number | null, check: (value: number) => string | null, next: (value: number) => Step | Done, cancelled: string): Step {
  const step: Step = {
    type: "prompt",
    prompt,
    expect: "point",
    acceptsEnter: true,
    acceptsDistance: true,
    numberMeaning: "plain",
    onInput: (input) => {
      if (input.kind === "enter") {
        if (fallback === null) return { type: "done", messages: [endedMessage("BPARAMETER", cancelled)] };
        return next(fallback);
      }
      if (input.kind !== "distance") return { ...step, messages: ["数値で入力してください"] };
      const value = roundParameter(input.value);
      const problem = check(value);
      return problem === null ? next(value) : { ...step, messages: [problem] };
    },
  };
  return step;
}

const NOT_ADDED = "パラメータは付けられませんでした";

function rangeSteps(parameter: CadBlockParameter, done: (min: number, max: number) => Done): Step {
  return numberStep(
    `パラメータ「${parameter.name}」の最小値を入力してください(0 より大きく、作図した長さ ${formatParameter(parameter.base)} 以下。Enter = ${formatParameter(parameter.min)})`,
    parameter.min,
    (min) => (min > 0 && min <= parameter.base ? null : `最小値は、0 より大きく ${formatParameter(parameter.base)} 以下にしてください`),
    (min) =>
      numberStep(
        `パラメータ「${parameter.name}」の最大値を入力してください(${formatParameter(parameter.base)} 以上 ${formatParameter(MAX_PARAMETER_VALUE)} 以下。Enter = ${formatParameter(parameter.max)})`,
        parameter.max,
        (max) => (max >= parameter.base && max <= MAX_PARAMETER_VALUE ? null : `最大値は、${formatParameter(parameter.base)} 以上 ${formatParameter(MAX_PARAMETER_VALUE)} 以下にしてください`),
        (max) => done(min, max),
        "範囲は変わりませんでした",
      ),
    "範囲は変わりませんでした",
  );
}

function confirmRemoveStep(id: string, info: ParametricInfo, parameter: CadBlockParameter): Step {
  const count = info.customized[parameter.name] ?? 0;
  const step: Step = {
    type: "prompt",
    prompt: `パラメータ「${parameter.name}」を削除しますか?${count > 0 ? `寸法を変えてある参照 ${count} 個は、作図した長さの形に戻ります。` : ""}[はい(Y)/いいえ(N)](Enter = いいえ)`,
    expect: "text",
    onInput: (input) => {
      const answer = input.text.trim().toUpperCase();
      if (answer === "Y" || answer === "はい") return { type: "done", requests: [{ type: "removeBlockParameter", id, name: parameter.name }] };
      if (answer === "" || answer === "N" || answer === "いいえ") return { type: "done", messages: [endedMessage("BPARAMETER", "パラメータは削除されませんでした")] };
      return { ...step, messages: ["Y(はい)か N(いいえ)で答えてください"] };
    },
  };
  return step;
}

function existingParameterStep(id: string, info: ParametricInfo, parameter: CadBlockParameter): Step {
  const step: Step = {
    type: "prompt",
    prompt: `パラメータ「${parameter.name}」(作図した長さ ${formatParameter(parameter.base)}・範囲 ${formatParameter(parameter.min)}〜${formatParameter(parameter.max)})を、[範囲を変える(R)/削除(D)](Enter = 中止)`,
    expect: "text",
    onInput: (input) => {
      const answer = input.text.trim().toUpperCase();
      if (answer === "R" || answer === "範囲") return rangeSteps(parameter, (min, max) => ({ type: "done", requests: [{ type: "setParameterRange", id, name: parameter.name, min, max }] }));
      if (answer === "D" || answer === "削除") return confirmRemoveStep(id, info, parameter);
      if (answer === "") return { type: "done", messages: [endedMessage("BPARAMETER", "パラメータは変更されませんでした")] };
      return { ...step, messages: ["R(範囲を変える)か D(削除)で答えてください。作図した長さ・方向・伸縮線を変えるときは、削除してから付け直してください"] };
    },
  };
  return step;
}

type Draft = { name: string; axis: "x" | "y"; mode: "end" | "both"; splitAt: Point2D; base: number };

function maxStep(id: string, draft: Draft, min: number): Step {
  const fallback = roundParameter(Math.min(MAX_PARAMETER_VALUE, draft.base * 10));
  return numberStep(
    `最大値を入力してください(${formatParameter(draft.base)} 以上 ${formatParameter(MAX_PARAMETER_VALUE)} 以下。Enter = ${formatParameter(fallback)})`,
    fallback,
    (max) => (max >= draft.base && max <= MAX_PARAMETER_VALUE ? null : `最大値は、${formatParameter(draft.base)} 以上 ${formatParameter(MAX_PARAMETER_VALUE)} 以下にしてください`),
    (max) => ({ type: "done", requests: [{ type: "addBlockParameter", id, spec: { ...draft, min, max } }] }),
    NOT_ADDED,
  );
}

function minStep(id: string, draft: Draft): Step {
  const fallback = Math.max(0.001, roundParameter(draft.base / 10));
  return numberStep(
    `最小値を入力してください(0 より大きく、作図した長さ以下。Enter = ${formatParameter(fallback)})`,
    fallback,
    (min) => (min > 0 && min <= draft.base ? null : `最小値は、0 より大きく ${formatParameter(draft.base)} 以下にしてください`),
    (min) => maxStep(id, draft, min),
    NOT_ADDED,
  );
}

function baseStep(id: string, draft: Omit<Draft, "base">): Step {
  return numberStep(
    "作図した長さ(いま図面に描いてある、その方向の全長。mm)を入力してください",
    null,
    (base) => (base > 0 && base <= MAX_PARAMETER_VALUE ? null : `作図した長さは、0 より大きく ${formatParameter(MAX_PARAMETER_VALUE)} 以下にしてください`),
    (base) => minStep(id, { ...draft, base }),
    NOT_ADDED,
  );
}

function splitStep(id: string, draft: Pick<Draft, "name" | "axis" | "mode">): Step {
  const step: Step = {
    type: "prompt",
    prompt: `伸縮線の位置を、参照の上で指示してください(${draft.axis === "x" ? "X" : "Y"} が、この点より大きい側が動きます。両側のときは、小さい側も逆向きに動きます)`,
    expect: "point",
    acceptsEnter: true,
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("BPARAMETER", NOT_ADDED)] };
      if (input.kind !== "point") return step;
      return baseStep(id, { ...draft, splitAt: input.point });
    },
  };
  return step;
}

function modeStep(id: string, draft: Pick<Draft, "name" | "axis">): Step {
  const step: Step = {
    type: "prompt",
    prompt: "伸び方を選んでください [終端(E): 伸縮線より先が動く/両側(B): 両側へ半分ずつ動く](Enter = 終端)",
    expect: "text",
    onInput: (input) => {
      const answer = input.text.trim().toUpperCase();
      if (answer === "" || answer === "E" || answer === "終端") return splitStep(id, { ...draft, mode: "end" });
      if (answer === "B" || answer === "両側") return splitStep(id, { ...draft, mode: "both" });
      return { ...step, messages: ["E(終端)か B(両側)で答えてください"] };
    },
  };
  return step;
}

function axisStep(id: string, name: string): Step {
  const step: Step = {
    type: "prompt",
    prompt: `パラメータ「${name}」で伸ばす方向を選んでください [X(ブロックの横)/Y(ブロックの縦)](回転する前の、定義の向き)`,
    expect: "text",
    onInput: (input) => {
      const answer = input.text.trim().toUpperCase();
      if (answer === "X") return modeStep(id, { name, axis: "x" });
      if (answer === "Y") return modeStep(id, { name, axis: "y" });
      if (answer === "") return { type: "done", messages: [endedMessage("BPARAMETER", NOT_ADDED)] };
      return { ...step, messages: ["X か Y で答えてください"] };
    },
  };
  return step;
}

function parameterNameStep(id: string, info: ParametricInfo): Step {
  const current = info.parameters.length === 0 ? "" : `(いまのパラメータ: ${info.parameters.map((parameter) => parameter.name).join("・")})`;
  const step: Step = {
    type: "prompt",
    prompt: `ブロック「${info.blockName}」のパラメータの名前を入力してください(新しい名前で追加、いまの名前で範囲変更・削除。例: L・W)${current}`,
    expect: "text",
    onInput: (input) => {
      const name = input.text.trim().toUpperCase();
      if (name === "") return { type: "done", messages: [endedMessage("BPARAMETER", "パラメータは変更されませんでした")] };
      const existing = info.parameters.find((parameter) => parameter.name === name);
      if (existing !== undefined) return existingParameterStep(id, info, existing);
      const problem = parameterNameProblem(name);
      if (problem !== null) return { ...step, messages: [problem] };
      if (info.parameters.length >= MAX_PARAMETERS) return { type: "done", messages: [`1つのブロックに付けられるパラメータは ${MAX_PARAMETERS} 個までです`] };
      // 寸法を変えてある参照の上では、伸縮線の位置を定義の座標に戻せない
      if (info.hasCustomValues) return { type: "done", messages: ["この参照は寸法を変えてあります(プロパティ欄で、作図した長さに戻してから、もう一度お試しください)"] };
      return axisStep(id, name);
    },
  };
  return step;
}

function bparameterStart(context: AppCommandContext): Step | Done {
  if (!context.isDocumentOpen) return { type: "done", messages: [NO_DOCUMENT_MESSAGE] };
  if (!context.editing.ready) return { type: "done", messages: [NOT_READY_MESSAGE] };
  // ブロックの定義を変えるので、ブロック編集の最中は断る
  if (context.blockEditing !== undefined && context.blockEditing !== null) return { type: "done", messages: [IN_BLOCK_EDITOR_MESSAGE] };
  const chosen = (id: string): Step | Done => {
    const info = context.editing.parametricInfoOf(id);
    return info === null ? { type: "done", messages: ["ブロックの参照ではありません"] } : parameterNameStep(id, info);
  };
  const selected = context.editing.getSelection();
  if (selected.length === 1 && context.editing.blockNameOf(selected[0]) !== null) {
    const targets = context.editing.resolveTargets(selected);
    if (targets.editable.length === 1) return chosen(targets.editable[0]);
  }
  const step: Step = {
    type: "prompt",
    prompt: "パラメータを付ける(変える)、ブロックの参照をクリックしてください",
    expect: "point",
    acceptsEnter: true,
    rawPoints: true,
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("BPARAMETER", "パラメータは変更されませんでした")] };
      if (input.kind !== "point") return step;
      const picked = context.editing.pickEntity(input.point, "パラメータの変更", "insert");
      return picked.ok ? chosen(picked.id) : { ...step, messages: [picked.message] };
    },
  };
  return step;
}

// ---- BRULE ----

const RULE_ANSWERS: Readonly<Record<string, CadParametricRule>> = { A: "auto", 自動: "auto", P: "proportional", 比例: "proportional", S: "start", 始端: "start", E: "end", 終端: "end", F: "fixed", 固定: "fixed" };

function ruleStep(ids: readonly string[], axes: readonly ("x" | "y")[], current: (axis: "x" | "y") => string, chosen: { x?: CadParametricRule; y?: CadParametricRule }, notice: readonly string[]): Step {
  const [axis, ...rest] = axes;
  const label = axis === "x" ? "X" : "Y";
  const step: Step = {
    type: "prompt",
    prompt: `${label} 方向のきまりを選んでください [自動(A)/比例(P)/始端(S)/終端(E)/固定(F)](Enter = 変えない)${current(axis)}`,
    expect: "text",
    messages: notice,
    onInput: (input) => {
      const text = input.text.trim().toUpperCase();
      const rule = text === "" ? undefined : RULE_ANSWERS[text];
      if (text !== "" && rule === undefined) return { ...step, messages: ["A(自動)・P(比例)・S(始端)・E(終端)・F(固定)のどれかで答えてください"] };
      const next = rule === undefined ? chosen : { ...chosen, [axis]: rule };
      if (rest.length > 0) return ruleStep(ids, rest, current, next, []);
      if (next.x === undefined && next.y === undefined) return { type: "done", messages: [endedMessage("BRULE", "きまりは変わりませんでした")] };
      return { type: "done", requests: [{ type: "setPartRules", ids, ...next }] };
    },
  };
  return step;
}

function bruleStart(context: AppCommandContext) {
  if (context.blockEditing === undefined || context.blockEditing === null) return { type: "done" as const, messages: ["BRULE は、ブロック編集中(BEDIT)に使います"] };
  const info = context.editing.partRulesInEditor();
  if (info === null || info.axes.length === 0) return { type: "done" as const, messages: ["このブロックには、パラメータがありません(BCLOSE で閉じて、BPARAMETER で付けてから、BEDIT し直してください)"] };
  return startWithTargets("BRULE", context, (targets, notice) => {
    const rules = info.rules;
    // 1つだけ選んだときは、いまのきまりを見せる
    const current = (axis: "x" | "y"): string => (targets.length === 1 ? `(いま: ${RULE_LABELS[rules[targets[0]]?.[axis] ?? "auto"]})` : "");
    return ruleStep(targets, info.axes, current, {}, notice);
  });
}

export const PARAMETRIC_COMMANDS: readonly AppCommandDefinition[] = [
  createConveyorCommand(),
  createMachineCommand(),
  {
    name: "BPARAMETER",
    aliases: ["BPARAM"],
    description: "ブロックに、パラメータ(L・W など)を付ける・範囲を変える・削除する(置いた参照を選ぶ)",
    start: (context) => bparameterStart(context),
  },
  {
    name: "BRULE",
    description: "ブロック編集中に、選んだ部品の伸び縮みのきまり(自動・比例・始端・終端・固定)を決める",
    start: (context) => bruleStart(context),
  },
];
