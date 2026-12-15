// パラメトリックなブロックのコマンド(Phase 27): CONVEYOR(標準コンベヤを置く。長さ L・幅 W → 挿入点 → 回転角)。
// React にも画面にも依存しない。図面は直接変更せず、依頼を返す(app/document/parametric.ts が適用する)。
// 前回の長さ・幅を覚えておき、Enter で同じ寸法にできる。寸法は、置いたあとにプロパティ欄でも変えられる。
import { STANDARD_CONVEYOR_LENGTH, STANDARD_CONVEYOR_WIDTH, createStandardConveyor } from "../../core/block/standardConveyor";
import { formatParameter, parameterValueProblem } from "../../core/block/parametric";
import type { CadBlockParameter, Point2D } from "../../types/cad";
import { isSamePoint } from "../drawing/newEntities";
import { IN_BLOCK_EDITOR_MESSAGE } from "./blockCommands";
import { endedMessage, guideLine, NOT_READY_MESSAGE } from "./editCommands";
import type { Step } from "./editCommands";
import { NO_DOCUMENT_MESSAGE } from "./types";
import type { AppCommandContext, AppCommandDefinition } from "./types";

/** 内蔵の定義の、L・W の範囲(入力の確かめに使う。図面の定義の範囲は、置くときに確かめ直す) */
const BUILTIN = createStandardConveyor().parametric!.parameters;
const LENGTH = BUILTIN.find((parameter) => parameter.name === "L")!;
const WIDTH = BUILTIN.find((parameter) => parameter.name === "W")!;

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
      return sizeStep(LENGTH, "長さ", last.length, (length) =>
        sizeStep(WIDTH, "幅", last.width, (width) => {
          last = { length, width };
          return pointStep(context, last);
        }),
      );
    },
  };
}

export const PARAMETRIC_COMMANDS: readonly AppCommandDefinition[] = [createConveyorCommand()];
