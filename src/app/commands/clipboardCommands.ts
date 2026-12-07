// クリップボードのコマンド(Phase 20c): COPYCLIP・COPYBASE・CUTCLIP・PASTECLIP・PASTEORIG・PASTEBLOCK。React にも画面にも依存しない。
// 図面もクリップボードも直接は変えず、依頼を返す(写す・貼り付けるのは、画面の側)。
// 貼り付けの位置の段階では、クリップボードの中の参照の名前付きの基準点(仕様 41)を、基点の代わりに選べる(B)。
import type { Point2D } from "../../types/cad";
import { endedMessage, NOT_READY_MESSAGE, startWithTargets } from "./editCommands";
import type { Step } from "./editCommands";
import { NO_DOCUMENT_MESSAGE } from "./types";
import type { AppCommandContext, AppCommandDefinition, ClipboardInfo } from "./types";

export const EMPTY_CLIPBOARD_MESSAGE = "クリップボードが空です(COPYCLIP・COPYBASE・CUTCLIP で写してから、お試しください)";

type Anchor = { label: string; point: Point2D } | null;

/** 貼り付けの前の検査。続けられなければ、終了の結果 */
function pasteReady(context: AppCommandContext): { info: ClipboardInfo } | { type: "done"; messages: string[] } {
  if (!context.isDocumentOpen) return { type: "done", messages: [NO_DOCUMENT_MESSAGE] };
  if (!context.editing.ready) return { type: "done", messages: [NOT_READY_MESSAGE] };
  const info = context.editing.clipboardInfo();
  if (info === null) return { type: "done", messages: [EMPTY_CLIPBOARD_MESSAGE] };
  return { info };
}

/** 指示した点に合わせる基準点を選ぶ(Enter = クリップボードの基点) */
function pasteAnchorStep(context: AppCommandContext, name: string, info: ClipboardInfo, asBlock: boolean): Step {
  const step: Step = {
    type: "prompt",
    prompt: `指示した点に合わせる基準点を入力してください(Enter = 写したときの基点)(${info.anchors.map((anchor) => anchor.label).join("・")})`,
    expect: "text",
    onInput: (input) => {
      const text = input.text.trim();
      if (text === "") return pastePointStep(context, name, info, null, asBlock);
      const found = info.anchors.find((anchor) => anchor.label.toUpperCase() === text.toUpperCase());
      if (found === undefined) return { ...step, messages: [`基準点「${text}」はありません`] };
      return pastePointStep(context, name, info, found, asBlock);
    },
  };
  return step;
}

/** 貼り付ける位置を指示する段階。anchor があれば、その点(無ければ、写したときの基点)が、指示した点に来る */
function pastePointStep(context: AppCommandContext, name: string, info: ClipboardInfo, anchor: Anchor, asBlock: boolean): Step {
  const preview = context.editing.createClipboardPreview();
  const reference = anchor?.point ?? info.basePoint;
  const offsetTo = (point: Point2D): Point2D => ({ x: point.x - reference.x, y: point.y - reference.y });
  const where = anchor === null ? "" : `(基準点「${anchor.label}」を合わせます)`;
  const option = info.anchors.length > 0 ? " [基準点(B)]" : "";
  const what = asBlock ? "ブロックとして貼り付ける" : "貼り付ける";
  const step: Step = {
    type: "prompt",
    prompt: `${what}位置を指示してください${where}${option}`,
    expect: "point",
    acceptsEnter: true,
    ...(info.anchors.length > 0 ? { keywords: ["B"] } : {}),
    preview: (cursor) => preview(offsetTo(cursor)),
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage(name, "貼り付けませんでした")] };
      if (input.kind === "keyword") return pasteAnchorStep(context, name, info, asBlock);
      if (input.kind !== "point") return step;
      return { type: "done", requests: [{ type: "pasteClipboard", offset: offsetTo(input.point), asBlock }] };
    },
  };
  return step;
}

function startPaste(context: AppCommandContext, name: string, asBlock: boolean) {
  const ready = pasteReady(context);
  if (!("info" in ready)) return ready;
  return { ...pastePointStep(context, name, ready.info, null, asBlock), messages: [`クリップボードの ${ready.info.count} 個の図形`] };
}

/** COPYBASE の基点の段階(名前付きの基準点にも吸着する) */
function copyBaseStep(targets: readonly string[], notice: readonly string[]): Step {
  return {
    type: "prompt",
    prompt: "基点を指示してください(貼り付けで、指示した点に来る点)",
    expect: "point",
    acceptsEnter: true,
    messages: notice,
    onInput: (input) => {
      if (input.kind !== "point") return { type: "done", messages: [endedMessage("COPYBASE", "クリップボードは変わりませんでした")] };
      return { type: "done", requests: [{ type: "copyToClipboard", ids: targets, base: input.point, cut: false }] };
    },
  };
}

export const CLIPBOARD_COMMANDS: readonly AppCommandDefinition[] = [
  {
    name: "COPYCLIP",
    aliases: [],
    description: "選んだ図形をクリップボードに写す(Ctrl+C。基点は範囲の左下)",
    start: (context) =>
      startWithTargets("COPYCLIP", context, (targets, notice) => ({ type: "done", messages: notice, requests: [{ type: "copyToClipboard", ids: targets, base: null, cut: false }] })),
  },
  {
    name: "COPYBASE",
    aliases: [],
    description: "基点を指示して、選んだ図形をクリップボードに写す(Ctrl+Shift+C)",
    start: (context) => startWithTargets("COPYBASE", context, (targets, notice) => copyBaseStep(targets, notice)),
  },
  {
    name: "CUTCLIP",
    aliases: [],
    description: "選んだ図形をクリップボードに写して、消す(Ctrl+X)",
    start: (context) =>
      startWithTargets("CUTCLIP", context, (targets, notice) => ({ type: "done", messages: notice, requests: [{ type: "copyToClipboard", ids: targets, base: null, cut: true }] })),
  },
  {
    name: "PASTECLIP",
    aliases: [],
    description: "クリップボードの図形を貼り付ける(Ctrl+V)",
    start: (context) => startPaste(context, "PASTECLIP", false),
  },
  {
    name: "PASTEORIG",
    aliases: [],
    description: "クリップボードの図形を、写したときと同じ座標に貼り付ける",
    start: (context) => {
      const ready = pasteReady(context);
      if (!("info" in ready)) return ready;
      return { type: "done", requests: [{ type: "pasteClipboard", offset: { x: 0, y: 0 }, asBlock: false }] };
    },
  },
  {
    name: "PASTEBLOCK",
    aliases: [],
    description: "クリップボードの図形を、新しいブロック(名前は自動)の参照として貼り付ける",
    start: (context) => startPaste(context, "PASTEBLOCK", true),
  },
];
