// 外部参照のコマンド(XATTACH・XREFPLACE・XREF・XDETACH。Phase 23a。XRELOAD・XBIND。Phase 23b)。
// React にも画面にも依存しない。図面は直接変更せず、依頼を返す(app/document/references.ts が適用する)。
// XATTACH はファイルの選択を頼むだけで、読み込みが終わると、画面の側が XREFPLACE を始めて、置く位置・倍率・回転を聞く。
import { validateInsertScale } from "../../core/block/blockRules";
import { windowCorners, windowFromCorners } from "../../core/geometry/stretch";
import type { Point2D } from "../../types/cad";
import { isSamePoint } from "../drawing/newEntities";
import { IN_BLOCK_EDITOR_MESSAGE } from "./blockCommands";
import { endedMessage, guideLine, NOT_READY_MESSAGE } from "./editCommands";
import type { Step } from "./editCommands";
import { NO_DOCUMENT_MESSAGE } from "./types";
import type { AppCommandContext, AppCommandDefinition, AppRequest } from "./types";

type Done = { type: "done"; messages: readonly string[]; requests?: readonly AppRequest[] };

/** 外部参照を置く前提(図面がある・準備ができている・ブロック編集中でない・描くレイヤーがある)。満たさなければ、断りの結果 */
function notReady(context: AppCommandContext): Done | null {
  if (!context.isDocumentOpen) return { type: "done", messages: [NO_DOCUMENT_MESSAGE] };
  if (!context.editing.ready) return { type: "done", messages: [NOT_READY_MESSAGE] };
  if (context.blockEditing !== undefined && context.blockEditing !== null) return { type: "done", messages: [IN_BLOCK_EDITOR_MESSAGE] };
  if (!context.drawTarget.ok) return { type: "done", messages: [context.drawTarget.reason] };
  return null;
}

const CANCELLED = (name: string): Done => ({ type: "done", messages: [endedMessage("XREFPLACE", `外部参照「${name}」は置かれませんでした`)], requests: [{ type: "cancelReference" }] });

function rotationStep(context: AppCommandContext, name: string, position: Point2D, scale: number): Step {
  const preview = context.editing.createBlockPreview(name, "reference");
  const finish = (rotation: number): Done => ({ type: "done", messages: [], requests: [{ type: "placeReference", position, scale, rotation }] });
  const step: Step = {
    type: "prompt",
    prompt: "回転角を指示するか、数値(度)で入力してください(Enter = 0度)",
    expect: "point",
    acceptsEnter: true,
    acceptsDistance: true,
    numberMeaning: "angle",
    basePoint: position,
    preview: (cursor) => {
      if (isSamePoint(position, cursor)) return preview(position, scale, 0);
      const rotation = Math.atan2(cursor.y - position.y, cursor.x - position.x);
      return [...preview(position, scale, rotation), guideLine(position, cursor)];
    },
    onInput: (input) => {
      if (input.kind === "enter") return finish(0);
      if (input.kind === "distance") {
        if (!Number.isFinite(input.value)) return { ...step, messages: ["角度が正しくありません"] };
        return finish(((input.value % 360) * Math.PI) / 180);
      }
      if (input.kind !== "point") return step;
      if (isSamePoint(position, input.point)) return { ...step, messages: ["挿入点と同じ点です(角度が決まりません)。別の点を指示してください"] };
      return finish(Math.atan2(input.point.y - position.y, input.point.x - position.x));
    },
    onCancel: () => CANCELLED(name),
  };
  return step;
}

function scaleStep(context: AppCommandContext, name: string, position: Point2D): Step {
  const step: Step = {
    type: "prompt",
    prompt: "尺度を入力してください(Enter = 1)",
    expect: "point",
    acceptsEnter: true,
    acceptsDistance: true,
    numberMeaning: "plain",
    onInput: (input) => {
      if (input.kind === "enter") return rotationStep(context, name, position, 1);
      if (input.kind !== "distance") return { ...step, messages: ["尺度は、数値で入力してください"] };
      const scale = validateInsertScale(input.value);
      if (!scale.ok) return { ...step, messages: [scale.error.replace("倍率", "尺度")] };
      return rotationStep(context, name, position, scale.value);
    },
    onCancel: () => CANCELLED(name),
  };
  return step;
}

/** 読み込んだ外部参照の、挿入点を聞く(Enter = 置かずに終える) */
function pointStep(context: AppCommandContext, name: string): Step {
  const preview = context.editing.createBlockPreview(name, "reference");
  const step: Step = {
    type: "prompt",
    prompt: `外部参照「${name}」の挿入点を指示してください(参照したファイルの原点が、ここに来ます。Enter = 置かずに終える)`,
    expect: "point",
    acceptsEnter: true,
    preview: (cursor) => preview(cursor, 1, 0),
    onInput: (input) => {
      if (input.kind === "enter") return CANCELLED(name);
      if (input.kind !== "point") return step;
      return scaleStep(context, name, input.point);
    },
    onCancel: () => CANCELLED(name),
  };
  return step;
}

/** 外部参照の名前を聞く(XDETACH) */
function detachStep(names: readonly string[]): Step {
  const step: Step = {
    type: "prompt",
    prompt: `外す外部参照の名前を入力してください(${names.join("・")})`,
    expect: "text",
    onInput: (input) => {
      const text = input.text.trim();
      const name = names.find((item) => item.toUpperCase() === text.toUpperCase());
      if (name === undefined) return { ...step, messages: [text === "" ? "外部参照の名前を入力してください" : `外部参照「${text}」はありません`] };
      return { type: "done", messages: [], requests: [{ type: "detachReference", name }] };
    },
  };
  return step;
}

/** 外部参照を変えるコマンドの前提(図面がある・準備ができている・ブロック編集中でない・外部参照がある)。満たさなければ、断りの結果 */
function referenceTableBlocked(context: AppCommandContext): Done | null {
  if (!context.isDocumentOpen) return { type: "done", messages: [NO_DOCUMENT_MESSAGE] };
  if (!context.editing.ready) return { type: "done", messages: [NOT_READY_MESSAGE] };
  if (context.blockEditing !== undefined && context.blockEditing !== null) return { type: "done", messages: [IN_BLOCK_EDITOR_MESSAGE] };
  if (context.editing.referenceNames().length === 0) return { type: "done", messages: ["外部参照はありません"] };
  return null;
}

/**
 * 外部参照の名前を聞く(XRELOAD・XBIND の全体)。外部参照が1つだけなら、Enter でそれを選ぶ。
 * 選択中の図形に置いた外部参照があれば、Enter でその外部参照を選ぶ
 */
function referenceNameStep(context: AppCommandContext, command: string, action: string, request: (name: string) => AppRequest): Step {
  const names = context.editing.referenceNames();
  const selected = context.editing.getSelection().map((id) => context.editing.referenceNameOf(id)).find((name): name is string => name !== null);
  const fallback = selected ?? (names.length === 1 ? names[0] : undefined);
  const step: Step = {
    type: "prompt",
    prompt: `${action}外部参照の名前を入力してください(${names.join("・")})${fallback === undefined ? "" : `(Enter = ${fallback})`}`,
    expect: "text",
    onInput: (input) => {
      const text = input.text.trim();
      if (text === "" && fallback !== undefined) return { type: "done", messages: [], requests: [request(fallback)] };
      const name = names.find((item) => item.toUpperCase() === text.toUpperCase());
      if (name === undefined) return { ...step, messages: [text === "" ? "外部参照の名前を入力してください" : `外部参照「${text}」はありません`] };
      return { type: "done", messages: [], requests: [request(name)] };
    },
    onCancel: () => ({ type: "done", messages: [endedMessage(command)] }),
  };
  return step;
}

/** 一部の取り込み: 範囲のもう一方の角を聞く(左から右 = 窓、右から左 = 交差) */
function bindPartSecondCornerStep(id: string, name: string, first: Point2D): Step {
  const step: Step = {
    type: "prompt",
    prompt: "もう一方の角を指示してください(右へ = 範囲の中に全部入る図形、左へ = 範囲に掛かる図形)",
    expect: "point",
    basePoint: first,
    preview: (cursor) => [{ kind: "polyline", points: windowCorners(windowFromCorners(first, cursor)), closed: true }],
    onInput: (input) => {
      if (input.kind !== "point") return step;
      if (isSamePoint(first, input.point)) return { ...step, messages: ["最初の角と同じ点です。別の点を指示してください"] };
      const box = windowFromCorners(first, input.point);
      const mode = input.point.x >= first.x ? "window" : "crossing";
      return { type: "done", messages: [], requests: [{ type: "bindReferencePart", id, box, mode }] };
    },
    onCancel: () => ({ type: "done", messages: [endedMessage("XBIND", `外部参照「${name}」からは、取り込みませんでした`)] }),
  };
  return step;
}

function bindPartFirstCornerStep(id: string, name: string): Step {
  const step: Step = {
    type: "prompt",
    prompt: `外部参照「${name}」から取り込む図形を、範囲で選びます。最初の角を指示してください`,
    expect: "point",
    onInput: (input) => (input.kind === "point" ? bindPartSecondCornerStep(id, name, input.point) : step),
    onCancel: () => ({ type: "done", messages: [endedMessage("XBIND", `外部参照「${name}」からは、取り込みませんでした`)] }),
  };
  return step;
}

/** 一部の取り込み: 置いた外部参照をクリックしてもらう(ロックされた参照・レイヤーでも選べる。参照は変えないため) */
function bindPartPickStep(context: AppCommandContext): Step {
  const step: Step = {
    type: "prompt",
    prompt: "取り込む図形がある、外部参照をクリックしてください(Enter = 終える)",
    expect: "point",
    acceptsEnter: true,
    rawPoints: true,
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("XBIND")] };
      if (input.kind !== "point") return step;
      const picked = context.editing.pickEntity(input.point, "外部参照の一部の取り込み", "xref");
      if (!picked.ok) return { ...step, messages: [picked.message] };
      const name = context.editing.referenceNameOf(picked.id);
      if (name === null) return { ...step, messages: ["クリックしたのは、外部参照ではありません(ブロックの参照です)"] };
      return bindPartFirstCornerStep(picked.id, name);
    },
    onCancel: () => ({ type: "done", messages: [endedMessage("XBIND")] }),
  };
  return step;
}

/** 取り込み方を聞く(XBIND) */
function bindModeStep(context: AppCommandContext): Step {
  const step: Step = {
    type: "prompt",
    prompt: "取り込み方を選んでください [全体(A)/一部(P)](Enter = 全体)。全体 = 置いた参照をすべて、ブロックとして取り込む。一部 = 範囲で選んだ図形だけを写す",
    expect: "text",
    onInput: (input) => {
      const answer = input.text.trim().toUpperCase();
      if (answer === "" || answer === "A" || answer === "全体") return referenceNameStep(context, "XBIND", "取り込む", (name) => ({ type: "bindReference", name }));
      if (answer === "P" || answer === "一部") return bindPartPickStep(context);
      return { ...step, messages: ["全体(A)か一部(P)を入力してください"] };
    },
    onCancel: () => ({ type: "done", messages: [endedMessage("XBIND")] }),
  };
  return step;
}

export const REFERENCE_COMMANDS: readonly AppCommandDefinition[] = [
  {
    name: "XATTACH",
    aliases: ["XA"],
    description: "外部参照を置く(DXF・DWG のファイルを選び、挿入点・尺度・回転を指示する。中身は編集できない)",
    start: (context) => notReady(context) ?? { type: "done", messages: ["外部参照にするファイル(DXF・DWG)を選んでください"], requests: [{ type: "attachReference" }] },
  },
  {
    name: "XREFPLACE",
    aliases: [],
    description: "読み込んだ外部参照を置く(XATTACH でファイルを選んだあとに、自動で始まる)",
    start: (context) => {
      const blocked = notReady(context);
      const name = context.editing.pendingReferenceName();
      if (blocked !== null) return name === null ? blocked : { ...blocked, requests: [{ type: "cancelReference" }] };
      if (name === null) return { type: "done", messages: ["読み込んだ外部参照がありません(XATTACH から始めてください)"] };
      return pointStep(context, name);
    },
  },
  {
    name: "XREF",
    aliases: ["XR", "EXTERNALREFERENCES"],
    description: "外部参照の一覧を開く(表示・非表示、ロック、外す)",
    start: (context) => (context.isDocumentOpen ? { type: "done", messages: [], requests: [{ type: "openReferences" }] } : { type: "done", messages: [NO_DOCUMENT_MESSAGE] }),
  },
  {
    name: "XDETACH",
    aliases: [],
    description: "外部参照を外す(置いた参照を、すべて取り除く)",
    start: (context) => {
      if (!context.isDocumentOpen) return { type: "done", messages: [NO_DOCUMENT_MESSAGE] };
      if (!context.editing.ready) return { type: "done", messages: [NOT_READY_MESSAGE] };
      if (context.blockEditing !== undefined && context.blockEditing !== null) return { type: "done", messages: [IN_BLOCK_EDITOR_MESSAGE] };
      const names = context.editing.referenceNames();
      if (names.length === 0) return { type: "done", messages: ["外部参照はありません"] };
      return detachStep(names);
    },
  },
  {
    name: "XRELOAD",
    aliases: [],
    description: "外部参照を再読み込みする(ファイルを選び直して、中身だけを差し替える。置いた位置・尺度・回転は、そのまま)",
    start: (context) => referenceTableBlocked(context) ?? referenceNameStep(context, "XRELOAD", "再読み込みする", (name) => ({ type: "reloadReference", name })),
  },
  {
    name: "XBIND",
    aliases: ["XB"],
    description: "外部参照を取り込む(全体 = ブロックとして取り込み、外部参照ではなくなる。一部 = 範囲で選んだ図形を、ふつうの図形として写す)",
    start: (context) => referenceTableBlocked(context) ?? bindModeStep(context),
  },
];
