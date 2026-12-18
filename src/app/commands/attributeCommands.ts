// ブロックの属性のコマンド(Phase 20d。仕様 46・47): ATTDEF・ATTEDIT・ATTEXT と、INSERT で属性の値を順に聞く段階。
// React にも画面にも依存しない。図面は直接変更せず、依頼を返す。
//
// ATTDEF : タグ → 問い(Enter = タグ)→ 既定値(Enter = 空)→ 非表示にするか(Enter = いいえ)→ 挿入点 → 回転角(Enter = 0度)。
//          現在の文字スタイルで、属性定義(タグを表示する文字)を1つ描く。BLOCK で、ほかの図形と一緒に選ぶと、ブロックの属性になる。
// ATTEDIT: 参照を選び(選択中の参照が1つなら、それ)、属性ごとに新しい値を順に聞く(Enter = いまの値のまま)。変えた値を、まとめて1回で直す。
// ATTEXT : 属性の一覧(設備一覧)を CSV に書き出すパネルを開く。
import { normalizeCommandName } from "../../core/commands";
import type { PreviewShape } from "../../core/commands";
import { validateAttributeTag, validateAttributeText } from "../../core/block/blockAttributes";
import type { TextStyle } from "../../core/text/textStyle";
import type { Point2D } from "../../types/cad";
import { isSamePoint, makeText } from "../drawing/newEntities";
import type { DrawingStyle } from "../drawing/newEntities";
import { drawingStyleOf } from "./drawCommands";
import { endedMessage, NOT_READY_MESSAGE } from "./editCommands";
import type { Step } from "./editCommands";
import { NO_DOCUMENT_MESSAGE } from "./types";
import type { AppCommandContext, AppCommandDefinition, AppRequest, BlockAttributeInfo } from "./types";

type Done = { type: "done"; messages?: readonly string[]; requests?: readonly AppRequest[] };

const TWO_PI = Math.PI * 2;
const radiansOf = (degrees: number): number => ((((degrees % 360) + 360) % 360) * Math.PI) / 180;

/** 値の表示(空なら、そうと分かるように) */
const shown = (value: string): string => (value === "" ? "(空)" : `「${value}」`);

// ---- 属性の値を順に聞く(INSERT・ATTEDIT) ----

/**
 * 属性の値を、定義の順に1つずつ聞く段階。Enter = 既定(INSERT では既定値、ATTEDIT では、いまの値)。
 * 最後まで聞いたら、finish に値(タグ → 値)を渡す。
 */
export function attributeValuesStep(attributes: readonly { tag: string; prompt: string; fallback: string }[], finish: (values: Record<string, string>) => Step | Done): Step | Done {
  const values: Record<string, string> = {};
  const ask = (index: number): Step | Done => {
    if (index >= attributes.length) return finish(values);
    const attribute = attributes[index];
    const label = attribute.prompt.trim() === "" ? attribute.tag : attribute.prompt;
    const step: Step = {
      type: "prompt",
      prompt: `${label}(属性 ${attribute.tag}。${index + 1}/${attributes.length})を入力してください(Enter = ${shown(attribute.fallback)})`,
      expect: "text",
      onInput: (input) => {
        const value = input.text === "" ? attribute.fallback : input.text;
        const checked = validateAttributeText(value);
        if (!checked.ok) return { ...step, messages: [checked.error] };
        values[attribute.tag] = checked.value;
        return ask(index + 1);
      },
    };
    return step;
  };
  return ask(0);
}

/** INSERT の最後: ブロックに属性があれば、値を順に聞いてから、依頼を返す */
export function withAttributeValues(definitions: readonly BlockAttributeInfo[], finish: (values: Record<string, string> | undefined) => Done): Step | Done {
  if (definitions.length === 0) return finish(undefined);
  return attributeValuesStep(
    definitions.map((definition) => ({ tag: definition.tag, prompt: definition.prompt, fallback: definition.defaultValue })),
    (values) => finish(values),
  );
}

// ---- ATTDEF ----

type DefinitionDraft = { tag: string; prompt: string; defaultValue: string; invisible: boolean };

function attdefRotationStep(context: AppCommandContext, draft: DefinitionDraft, position: Point2D, drawing: DrawingStyle, textStyle: TextStyle): Step {
  const finish = (rotation: number): Done => {
    const text = makeText(context.allocateEntityId(), position, draft.tag, rotation, textStyle, drawing);
    const entity = { ...text, attribute: { prompt: draft.prompt, defaultValue: draft.defaultValue, ...(draft.invisible ? { invisible: true } : {}) } };
    return {
      type: "done",
      messages: [`属性定義「${draft.tag}」を追加しました(BLOCK で、ほかの図形と一緒に選ぶと、ブロックの属性になります)`],
      requests: [{ type: "addEntities", entities: [entity], label: `属性定義「${draft.tag}」を追加` }],
    };
  };
  const step: Step = {
    type: "prompt",
    prompt: "回転角を指示してください(角度の数値、または点。Enter = 0度)",
    expect: "point",
    acceptsEnter: true,
    acceptsDistance: true,
    numberMeaning: "angle",
    basePoint: position,
    preview: (cursor): readonly PreviewShape[] => (isSamePoint(position, cursor) ? [] : [{ kind: "polyline", points: [position, cursor], closed: false }]),
    onInput: (input) => {
      if (input.kind === "enter") return finish(0);
      if (input.kind === "distance") {
        const rotation = radiansOf(input.value);
        return Number.isFinite(rotation) ? finish(rotation) : { ...step, messages: ["角度は、数値で入力してください"] };
      }
      if (input.kind !== "point") return step;
      if (isSamePoint(position, input.point)) return { ...step, messages: ["挿入点と同じ点です。別の点を指示するか、角度を入力してください"] };
      return finish(((Math.atan2(input.point.y - position.y, input.point.x - position.x) % TWO_PI) + TWO_PI) % TWO_PI);
    },
  };
  return step;
}

function attdefPositionStep(context: AppCommandContext, draft: DefinitionDraft, drawing: DrawingStyle, textStyle: TextStyle): Step {
  const step: Step = {
    type: "prompt",
    prompt: `属性定義「${draft.tag}」の挿入点を指示してください(高さ ${textStyle.height} mm、スタイル ${textStyle.name})`,
    expect: "point",
    acceptsEnter: true,
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("ATTDEF", "属性定義は描かれませんでした")] };
      if (input.kind !== "point") return step;
      return attdefRotationStep(context, draft, input.point, drawing, textStyle);
    },
  };
  return step;
}

function attdefModeStep(context: AppCommandContext, draft: Omit<DefinitionDraft, "invisible">, drawing: DrawingStyle, textStyle: TextStyle): Step {
  const step: Step = {
    type: "prompt",
    prompt: "参照で、値を表示しない属性にしますか? [はい(Y)/いいえ(N)](Enter = いいえ。表示する)",
    expect: "text",
    onInput: (input) => {
      const answer = normalizeCommandName(input.text);
      if (answer === "Y" || answer === "はい") return attdefPositionStep(context, { ...draft, invisible: true }, drawing, textStyle);
      if (answer === "" || answer === "N" || answer === "いいえ") return attdefPositionStep(context, { ...draft, invisible: false }, drawing, textStyle);
      return { ...step, messages: ["Y(はい)か N(いいえ)で答えてください"] };
    },
  };
  return step;
}

function attdefDefaultStep(context: AppCommandContext, tag: string, prompt: string, drawing: DrawingStyle, textStyle: TextStyle): Step {
  const step: Step = {
    type: "prompt",
    prompt: "既定値を入力してください(Enter = 空)",
    expect: "text",
    onInput: (input) => {
      const checked = validateAttributeText(input.text, "既定値");
      if (!checked.ok) return { ...step, messages: [checked.error] };
      return attdefModeStep(context, { tag, prompt, defaultValue: checked.value }, drawing, textStyle);
    },
  };
  return step;
}

function attdefPromptStep(context: AppCommandContext, tag: string, drawing: DrawingStyle, textStyle: TextStyle): Step {
  const step: Step = {
    type: "prompt",
    prompt: `挿入のときに値を聞く問いを入力してください(Enter = 「${tag}」)`,
    expect: "text",
    onInput: (input) => {
      const checked = validateAttributeText(input.text.trim() === "" ? tag : input.text, "問い");
      if (!checked.ok) return { ...step, messages: [checked.error] };
      return attdefDefaultStep(context, tag, checked.value, drawing, textStyle);
    },
  };
  return step;
}

function attdefStart(context: AppCommandContext): Step | Done {
  if (!context.isDocumentOpen) return { type: "done", messages: [NO_DOCUMENT_MESSAGE] };
  if (!context.editing.ready) return { type: "done", messages: [NOT_READY_MESSAGE] };
  const drawing = drawingStyleOf(context);
  if (!drawing.ok) return { type: "done", messages: [drawing.message] };
  const textStyle = context.textStyle;
  const step: Step = {
    type: "prompt",
    prompt: "属性のタグを入力してください(例: TYPE・MODEL・L・W。空白なし。大文字になります)",
    expect: "text",
    onInput: (input) => {
      const tag = validateAttributeTag(input.text);
      if (!tag.ok) return { ...step, messages: [tag.error] };
      return attdefPromptStep(context, tag.value, drawing.style, textStyle);
    },
  };
  return step;
}

// ---- ATTEDIT ----

function attEditFor(context: AppCommandContext, id: string): Step | Done {
  const attributes = context.editing.attributesOf(id);
  if (attributes === null) return { type: "done", messages: ["ブロックの参照ではありません"] };
  const name = context.editing.blockNameOf(id) ?? "";
  if (attributes.length === 0) return { type: "done", messages: [`ブロック「${name}」には、属性がありません(ATTDEF で属性定義を描き、BEDIT か BLOCK の定義し直しで加えられます)`] };
  const current = new Map(attributes.map((attribute) => [attribute.tag, attribute.value]));
  const next = attributeValuesStep(
    attributes.map((attribute) => ({ tag: attribute.tag, prompt: attribute.prompt, fallback: attribute.value })),
    (values) => {
      const changed: Record<string, string> = {};
      for (const tag of Object.keys(values)) if (values[tag] !== current.get(tag)) changed[tag] = values[tag];
      if (Object.keys(changed).length === 0) return { type: "done", messages: [endedMessage("ATTEDIT", "属性の値は変わりませんでした")] };
      return { type: "done", requests: [{ type: "setAttributes", id, values: changed }] };
    },
  );
  return next.type === "prompt" ? { ...next, messages: [`ブロック「${name}」の属性 ${attributes.length} 個を、順に直します(Enter = いまの値のまま)`] } : next;
}

function atteditStart(context: AppCommandContext): Step | Done {
  if (!context.isDocumentOpen) return { type: "done", messages: [NO_DOCUMENT_MESSAGE] };
  if (!context.editing.ready) return { type: "done", messages: [NOT_READY_MESSAGE] };
  const selected = context.editing.getSelection();
  if (selected.length === 1 && context.editing.blockNameOf(selected[0]) !== null) {
    const targets = context.editing.resolveTargets(selected);
    if (targets.editable.length === 1) return attEditFor(context, targets.editable[0]);
  }
  const step: Step = {
    type: "prompt",
    prompt: "属性の値を直す、ブロックの参照をクリックしてください",
    expect: "point",
    acceptsEnter: true,
    rawPoints: true,
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("ATTEDIT", "属性の値は変わりませんでした")] };
      if (input.kind !== "point") return step;
      const picked = context.editing.pickEntity(input.point, "属性の編集", "insert");
      if (!picked.ok) return { ...step, messages: [picked.message] };
      return attEditFor(context, picked.id);
    },
  };
  return step;
}

export const ATTRIBUTE_COMMANDS: readonly AppCommandDefinition[] = [
  {
    name: "ATTDEF",
    aliases: ["ATT"],
    description: "ブロックの属性定義を描く(タグ・問い・既定値・表示。BLOCK で一緒に選ぶと、ブロックの属性になる)",
    start: (context) => attdefStart(context),
  },
  {
    name: "ATTEDIT",
    aliases: ["ATE"],
    description: "ブロックの参照の、属性の値を直す",
    start: (context) => atteditStart(context),
  },
  {
    name: "EQUIPLIST",
    aliases: ["ATTEXT"],
    description: "設備一覧(ブロックの属性・パラメータの表。図面が変わると作り直す)を表示し、CSV・Excel(.xlsx)のファイルに書き出す",
    start: (context) => (context.isDocumentOpen ? { type: "done", requests: [{ type: "openAttributeExport" }] } : { type: "done", messages: [NO_DOCUMENT_MESSAGE] }),
  },
];
