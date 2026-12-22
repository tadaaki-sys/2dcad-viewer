// レイアウトのコマンド(LAYOUT・PAGESETUP・MVIEW・VPSCALE・VPLOCK。Phase 24)。
// React にも画面にも依存しない。図面は直接変更せず、依頼を返す(app/document/layouts.ts が適用する)。
// レイアウトのタブでは、点の指示は用紙の座標(mm。用紙の左下が原点)。モデルの作図・編集のコマンドは、レイアウトのタブでは断る(layoutTabRefusal)。
import { formatScale, isPaperSize, paperDimensions, parseScale, viewportAt, viewportPaperBounds } from "../../core/layout/layoutRules";
import { windowCorners, windowFromCorners } from "../../core/geometry/stretch";
import type { CadLayout, CadViewport, PaperOrientation, PaperSize, Point2D } from "../../types/cad";
import { isSamePoint } from "../drawing/newEntities";
import { IN_BLOCK_EDITOR_MESSAGE } from "./blockCommands";
import { endedMessage, NOT_READY_MESSAGE } from "./editCommands";
import type { Step } from "./editCommands";
import { NO_DOCUMENT_MESSAGE } from "./types";
import type { AppCommandContext, AppCommandDefinition, AppRequest } from "./types";

type Done = { type: "done"; messages: readonly string[]; requests?: readonly AppRequest[] };

const UNCHANGED = "変更はありません";

export const NOT_IN_LAYOUT_MESSAGE = "レイアウトのタブで実行してください(画面の下のタブで、レイアウトを選んでください)";

/** レイアウトのタブで使えるコマンド(それ以外は、モデルの作図・編集なので断る) */
export const LAYOUT_TAB_COMMANDS: ReadonlySet<string> = new Set([
  "OPEN",
  "CLOSE",
  "NEW",
  "QSAVE",
  "SAVEAS",
  "DXFOUT",
  "PLOT",
  "PRINTSTYLE",
  "RECOVER",
  "FIT",
  "FULLSCREEN",
  "UNDO",
  "REDO",
  "OSNAP",
  "SNAP",
  "GRID",
  "ORTHO",
  "POLAR",
  "OTRACK",
  "XREF",
  "LAYOUT",
  "PAGESETUP",
  "MVIEW",
  "VPSCALE",
  "VPLOCK",
  "PROJINFO",
  "TITLEBLOCK",
  "REVISION",
]);

/** レイアウトのタブで、モデルの作図・編集のコマンドを断るときの文 */
export function layoutTabRefusal(name: string): string {
  return `${name} は、レイアウトのタブでは使えません(モデルの作図・編集は、モデルのタブで行ってください)`;
}

/** 図面がある・準備ができている・ブロック編集中でない。満たさなければ、断りの結果 */
function blocked(context: AppCommandContext): Done | null {
  if (!context.isDocumentOpen) return { type: "done", messages: [NO_DOCUMENT_MESSAGE] };
  if (!context.editing.ready) return { type: "done", messages: [NOT_READY_MESSAGE] };
  if (context.blockEditing !== undefined && context.blockEditing !== null) return { type: "done", messages: [IN_BLOCK_EDITOR_MESSAGE] };
  return null;
}

/** 表示中のレイアウト。モデルのタブなら、断りの結果 */
function currentLayout(context: AppCommandContext): CadLayout | Done {
  const layout = context.layout?.layout;
  return layout === undefined ? { type: "done", messages: [NOT_IN_LAYOUT_MESSAGE] } : layout;
}

const isDone = (value: unknown): value is Done => typeof value === "object" && value !== null && (value as { type?: unknown }).type === "done";

// ---- LAYOUT ----

/** レイアウトの名前を聞く(Enter = 表示中のレイアウト) */
function layoutNameStep(context: AppCommandContext, action: string, next: (name: string) => Step | Done): Step {
  const names = context.layoutNames ?? [];
  const fallback = context.layout?.layout.name;
  const step: Step = {
    type: "prompt",
    prompt: `${action}レイアウトの名前を入力してください(${names.join("・")})${fallback === undefined ? "" : `(Enter = ${fallback})`}`,
    expect: "text",
    onInput: (input) => {
      const text = input.text.trim();
      if (text === "" && fallback !== undefined) return next(fallback);
      const name = names.find((item) => item.toUpperCase() === text.toUpperCase());
      if (name === undefined) return { ...step, messages: [text === "" ? "レイアウトの名前を入力してください" : `レイアウト「${text}」はありません`] };
      return next(name);
    },
    onCancel: () => ({ type: "done", messages: [endedMessage("LAYOUT", UNCHANGED)] }),
  };
  return step;
}

function layoutOptionStep(context: AppCommandContext): Step {
  const hasLayouts = (context.layoutNames ?? []).length > 0;
  const needLayout = (): Done => ({ type: "done", messages: ["レイアウトがありません(新規(N)で作ってください)"] });
  const step: Step = {
    type: "prompt",
    prompt: "レイアウトの操作を選んでください [新規(N)/名前変更(R)/複写(C)/削除(D)/一覧(L)](Enter = 一覧)",
    expect: "text",
    onInput: (input) => {
      const answer = input.text.trim().toUpperCase();
      if (answer === "" || answer === "L" || answer === "一覧") return { type: "done", messages: [], requests: [{ type: "openLayoutPanel" }] };
      if (answer === "N" || answer === "新規") {
        const nameStep: Step = {
          type: "prompt",
          prompt: "新しいレイアウトの名前を入力してください(Enter = 自動で付ける)",
          expect: "text",
          onInput: (nameInput) => {
            const name = nameInput.text.trim();
            return { type: "done", messages: [], requests: [name === "" ? { type: "createLayout" } : { type: "createLayout", name }] };
          },
          onCancel: () => ({ type: "done", messages: [endedMessage("LAYOUT", UNCHANGED)] }),
        };
        return nameStep;
      }
      if (!hasLayouts && ["R", "C", "D", "名前変更", "複写", "削除"].includes(answer)) return needLayout();
      if (answer === "R" || answer === "名前変更") {
        return layoutNameStep(context, "名前を変える", (from) => {
          const toStep: Step = {
            type: "prompt",
            prompt: `レイアウト「${from}」の新しい名前を入力してください`,
            expect: "text",
            onInput: (toInput) => {
              const to = toInput.text.trim();
              if (to === "") return { ...toStep, messages: ["新しい名前を入力してください"] };
              return { type: "done", messages: [], requests: [{ type: "renameLayout", from, to }] };
            },
            onCancel: () => ({ type: "done", messages: [endedMessage("LAYOUT", UNCHANGED)] }),
          };
          return toStep;
        });
      }
      if (answer === "C" || answer === "複写") return layoutNameStep(context, "複写する", (from) => ({ type: "done", messages: [], requests: [{ type: "copyLayout", from }] }));
      if (answer === "D" || answer === "削除") return layoutNameStep(context, "削除する", (name) => ({ type: "done", messages: [], requests: [{ type: "deleteLayout", name }] }));
      return { ...step, messages: ["新規(N)・名前変更(R)・複写(C)・削除(D)・一覧(L)のどれかを入力してください"] };
    },
    onCancel: () => ({ type: "done", messages: [endedMessage("LAYOUT", UNCHANGED)] }),
  };
  return step;
}

// ---- PAGESETUP ----

const ORIENTATION_LABEL: Readonly<Record<PaperOrientation, string>> = { landscape: "横", portrait: "縦" };

function orientationStep(layout: CadLayout, paper: PaperSize): Step {
  const step: Step = {
    type: "prompt",
    prompt: `用紙の向きを選んでください [横(L)/縦(P)](Enter = ${ORIENTATION_LABEL[layout.orientation]})`,
    expect: "text",
    onInput: (input) => {
      const answer = input.text.trim().toUpperCase();
      const orientation: PaperOrientation | null = answer === "" ? layout.orientation : answer === "L" || answer === "横" ? "landscape" : answer === "P" || answer === "縦" ? "portrait" : null;
      if (orientation === null) return { ...step, messages: ["横(L)か縦(P)を入力してください"] };
      return { type: "done", messages: [], requests: [{ type: "setPageSetup", layout: layout.name, paper, orientation }] };
    },
    onCancel: () => ({ type: "done", messages: [endedMessage("PAGESETUP", UNCHANGED)] }),
  };
  return step;
}

function paperStep(layout: CadLayout): Step {
  const step: Step = {
    type: "prompt",
    prompt: `レイアウト「${layout.name}」の用紙の大きさを選んでください [A4/A3/A2/A1](Enter = ${layout.paper})`,
    expect: "text",
    onInput: (input) => {
      const answer = input.text.trim().toUpperCase();
      const paper = answer === "" ? layout.paper : answer;
      if (!isPaperSize(paper)) return { ...step, messages: ["A4・A3・A2・A1 のどれかを入力してください"] };
      return orientationStep(layout, paper);
    },
    onCancel: () => ({ type: "done", messages: [endedMessage("PAGESETUP", UNCHANGED)] }),
  };
  return step;
}

// ---- MVIEW ----

function mviewSecondStep(layout: CadLayout, first: Point2D): Step {
  const step: Step = {
    type: "prompt",
    prompt: "ビューポートのもう一方の角を指示してください",
    expect: "point",
    basePoint: first,
    preview: (cursor) => [{ kind: "polyline", points: windowCorners(windowFromCorners(first, cursor)), closed: true }],
    onInput: (input) => {
      if (input.kind !== "point") return step;
      if (isSamePoint(first, input.point)) return { ...step, messages: ["最初の角と同じ点です。別の点を指示してください"] };
      return { type: "done", messages: [], requests: [{ type: "addViewport", layout: layout.name, a: first, b: input.point }] };
    },
    onCancel: () => ({ type: "done", messages: [endedMessage("MVIEW", "ビューポートは置かれませんでした")] }),
  };
  return step;
}

function mviewFirstStep(layout: CadLayout): Step {
  const { width, height } = paperDimensions(layout.paper, layout.orientation);
  const step: Step = {
    type: "prompt",
    prompt: `ビューポートの1つ目の角を、用紙の上で指示してください(用紙 ${layout.paper}: ${width} × ${height} mm。左下が 0,0)`,
    expect: "point",
    onInput: (input) => (input.kind === "point" ? mviewSecondStep(layout, input.point) : step),
    onCancel: () => ({ type: "done", messages: [endedMessage("MVIEW", "ビューポートは置かれませんでした")] }),
  };
  return step;
}

// ---- VPSCALE・VPLOCK: 対象のビューポート ----

/**
 * 対象のビューポートを決める: 選んでいるビューポート、ビューポートが1つだけならそれ、そうでなければクリックで指してもらう。
 * next に、決まったビューポートを渡す
 */
function withViewport(layout: CadLayout, context: AppCommandContext, command: string, next: (viewport: CadViewport) => Step | Done): Step | Done {
  if (layout.viewports.length === 0) return { type: "done", messages: ["ビューポートがありません(MVIEW で置いてください)"] };
  const selectedId = context.layout?.selectedViewportId ?? null;
  const selected = layout.viewports.find((viewport) => viewport.id === selectedId);
  if (selected !== undefined) return next(selected);
  if (layout.viewports.length === 1) return next(layout.viewports[0]);
  const step: Step = {
    type: "prompt",
    prompt: "対象のビューポートを、用紙の上でクリックしてください",
    expect: "point",
    rawPoints: true,
    onInput: (input) => {
      if (input.kind !== "point") return step;
      const viewport = viewportAt(layout, input.point);
      if (viewport === undefined) return { ...step, messages: ["クリックした所に、ビューポートがありません"] };
      return next(viewport);
    },
    onCancel: () => ({ type: "done", messages: [endedMessage(command, UNCHANGED)] }),
  };
  return step;
}

function scaleStep(layout: CadLayout, viewport: CadViewport): Step | Done {
  if (viewport.locked) return { type: "done", messages: [`ビューポート ${viewport.id} はロックされています(尺度は変えられません。VPLOCK で解除してください)`] };
  const step: Step = {
    type: "prompt",
    prompt: `ビューポート ${viewport.id} の尺度を入力してください(例: 1:50、1/100、2:1。いま ${formatScale(viewport.scale)})`,
    expect: "text",
    onInput: (input) => {
      const scale = parseScale(input.text);
      if (!scale.ok) return { ...step, messages: [scale.error] };
      return { type: "done", messages: [], requests: [{ type: "setViewportScale", layout: layout.name, id: viewport.id, scale: scale.value }] };
    },
    onCancel: () => ({ type: "done", messages: [endedMessage("VPSCALE", UNCHANGED)] }),
  };
  return step;
}

function lockStep(layout: CadLayout, viewport: CadViewport): Step {
  const toggled = !viewport.locked;
  const step: Step = {
    type: "prompt",
    prompt: `ビューポート ${viewport.id} を [ロック(L)/解除(U)](Enter = ${toggled ? "ロック" : "解除"}。いま ${viewport.locked ? "ロック中" : "ロックなし"})`,
    expect: "text",
    onInput: (input) => {
      const answer = input.text.trim().toUpperCase();
      const locked = answer === "" ? toggled : answer === "L" || answer === "ロック" ? true : answer === "U" || answer === "解除" ? false : null;
      if (locked === null) return { ...step, messages: ["ロック(L)か解除(U)を入力してください"] };
      return { type: "done", messages: [], requests: [{ type: "setViewportLocked", layout: layout.name, id: viewport.id, locked }] };
    },
    onCancel: () => ({ type: "done", messages: [endedMessage("VPLOCK", UNCHANGED)] }),
  };
  return step;
}

// ---- TITLEBLOCK(Phase 26) ----

function titleBlockStep(layout: CadLayout, context: AppCommandContext): Step {
  const current = layout.titleBlock;
  const frame = layout.frame === undefined ? "なし" : layout.frame.binding ? "とじしろ付き" : "あり";
  const step: Step = {
    type: "prompt",
    prompt:
      current === undefined
        ? `表題欄 [標準(S)/ブロック(B)/ライブラリ(L)/図枠(F)](Enter = 標準。いま: 表題欄なし・図枠${frame})`
        : `表題欄 [標準(S)/ブロック(B)/ライブラリ(L)/位置(P)/右下(C)/外す(R)/図枠(F)](いま: 「${current.block}」・図枠${frame})`,
    expect: "text",
    onInput: (input) => {
      const answer = input.text.trim().toUpperCase();
      const done = (request: AppRequest): Done => ({ type: "done", messages: [], requests: [request] });
      if (answer === "S" || (answer === "" && current === undefined)) return done({ type: "placeTitleBlock", layout: layout.name, source: { kind: "standard" } });
      if (answer === "B") return namedBlockStep(layout, "ブロック", context.editing.blockNames(), (name) => ({ kind: "block", name }));
      if (answer === "L") return namedBlockStep(layout, "ライブラリのブロック", context.editing.libraryNames(), (name) => ({ kind: "library", name }));
      if (answer === "F") return frameStep(layout);
      if (current === undefined) return { ...step, messages: ["S・B・L・F のどれかを入力してください"] };
      if (answer === "P") return titleBlockPositionStep(layout);
      if (answer === "C") return done({ type: "moveTitleBlock", layout: layout.name, position: null });
      if (answer === "R") return done({ type: "removeTitleBlock", layout: layout.name });
      return { ...step, messages: ["S・B・L・P・C・R・F のどれかを入力してください"] };
    },
    onCancel: () => ({ type: "done", messages: [endedMessage("TITLEBLOCK", UNCHANGED)] }),
  };
  return step;
}

function namedBlockStep(
  layout: CadLayout,
  what: string,
  names: readonly string[],
  source: (name: string) => { kind: "block"; name: string } | { kind: "library"; name: string },
): Step | Done {
  if (names.length === 0) return { type: "done", messages: [`${what}がありません`] };
  const shown = names.length <= 12 ? names.join("・") : `${names.slice(0, 12).join("・")} ほか ${names.length - 12} 個`;
  const step: Step = {
    type: "prompt",
    prompt: `表題欄に使う${what}の名前を入力してください(${shown})`,
    expect: "text",
    onInput: (input) => {
      const name = input.text.trim();
      const found = names.find((item) => item.toUpperCase() === name.toUpperCase());
      if (found === undefined) return { ...step, messages: [`${what}「${name}」がありません`] };
      return { type: "done", messages: [], requests: [{ type: "placeTitleBlock", layout: layout.name, source: source(found) }] };
    },
    onCancel: () => ({ type: "done", messages: [endedMessage("TITLEBLOCK", UNCHANGED)] }),
  };
  return step;
}

function frameStep(layout: CadLayout): Step {
  const step: Step = {
    type: "prompt",
    prompt: "図枠 [描く(Y)/とじしろ付き(B)/描かない(N)](用紙の端から 10mm。とじしろ付きは左を 20mm)",
    expect: "text",
    onInput: (input) => {
      const answer = input.text.trim().toUpperCase();
      const frame = answer === "Y" ? { binding: false } : answer === "B" ? { binding: true } : answer === "N" ? null : undefined;
      if (frame === undefined) return { ...step, messages: ["Y・B・N のどれかを入力してください"] };
      return { type: "done", messages: [], requests: [{ type: "setLayoutFrame", layout: layout.name, frame }] };
    },
    onCancel: () => ({ type: "done", messages: [endedMessage("TITLEBLOCK", UNCHANGED)] }),
  };
  return step;
}

function titleBlockPositionStep(layout: CadLayout): Step {
  const step: Step = {
    type: "prompt",
    prompt: "表題欄の基準点(標準の表題欄は右下の角)を置く位置を、用紙の上で指示してください",
    expect: "point",
    onInput: (input) => (input.kind === "point" ? { type: "done", messages: [], requests: [{ type: "moveTitleBlock", layout: layout.name, position: input.point }] } : step),
    onCancel: () => ({ type: "done", messages: [endedMessage("TITLEBLOCK", UNCHANGED)] }),
  };
  return step;
}

/** レイアウトのタブでだけ動くコマンドの始め方 */
function inLayout(context: AppCommandContext, run: (layout: CadLayout) => Step | Done): Step | Done {
  const stop = blocked(context);
  if (stop !== null) return stop;
  const layout = currentLayout(context);
  return isDone(layout) ? layout : run(layout);
}

export const LAYOUT_COMMANDS: readonly AppCommandDefinition[] = [
  {
    name: "LAYOUT",
    aliases: ["LO"],
    description: "レイアウトを作る・名前を変える・複写・削除する、一覧を開く",
    start: (context) => blocked(context) ?? layoutOptionStep(context),
  },
  {
    name: "PAGESETUP",
    aliases: [],
    description: "表示中のレイアウトの、用紙の大きさ(A4〜A1)と向き(横・縦)を変える",
    start: (context) => inLayout(context, (layout) => paperStep(layout)),
  },
  {
    name: "MVIEW",
    aliases: ["MV"],
    description: "表示中のレイアウトに、ビューポートを置く(用紙の上で2点を指示する。尺度は、モデル全体が入る標準の尺度)",
    start: (context) => inLayout(context, (layout) => mviewFirstStep(layout)),
  },
  {
    name: "VPSCALE",
    aliases: [],
    description: "ビューポートの尺度を変える(1:50、1/100、2:1 など)",
    start: (context) => inLayout(context, (layout) => withViewport(layout, context, "VPSCALE", (viewport) => scaleStep(layout, viewport))),
  },
  {
    name: "VPLOCK",
    aliases: [],
    description: "ビューポートをロックする・解除する(ロック中は、尺度と映す範囲が変わらない)",
    start: (context) => inLayout(context, (layout) => withViewport(layout, context, "VPLOCK", (viewport) => lockStep(layout, viewport))),
  },
  {
    name: "PROJINFO",
    aliases: [],
    description: "案件情報(顧客・案件名・図面名・図番・設計者・日付・改訂・備考、PDF のファイル名の形)を入力する。表題欄に入る",
    start: (context) => blocked(context) ?? { type: "done", messages: [], requests: [{ type: "openProjectInfo" }] },
  },
  {
    name: "REVISION",
    aliases: ["REV"],
    description: "改訂(記号・日付・内容・設計者)を足す・直す・消す。最新の記号は案件情報の改訂に入り、レイアウトの改訂表に出る",
    start: (context) => blocked(context) ?? { type: "done", messages: [], requests: [{ type: "openRevisions" }] },
  },
  {
    name: "TITLEBLOCK",
    aliases: ["TB"],
    description: "表示中のレイアウトに、表題欄を置く・差し替える・動かす・外す。図枠を描く",
    start: (context) => inLayout(context, (layout) => titleBlockStep(layout, context)),
  },
];

/** 用紙の上の、ビューポートの枠(仮表示などに使う) */
export function viewportOutline(viewport: CadViewport): Point2D[] {
  const bounds = viewportPaperBounds(viewport);
  return windowCorners(bounds);
}
