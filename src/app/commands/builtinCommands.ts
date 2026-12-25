// アプリに最初から入っているコマンド。React にも画面にも依存しない(依頼を返すだけ)。
// 依頼(AppRequest)を実際に実行するのは画面の側(App.tsx)。
import { CommandRegistry, CommandSession } from "../../core/commands";
import { BLOCK_COMMANDS } from "./blockCommands";
import { MACHINE_COMMANDS } from "./machineCommands";
import { TEMPLATE_COMMANDS } from "./templateCommands";
import { PARAMETRIC_COMMANDS } from "./parametricCommands";
import { REFERENCE_COMMANDS } from "./referenceCommands";
import { LAYOUT_COMMANDS, LAYOUT_TAB_COMMANDS, layoutTabRefusal } from "./layoutCommands";
import { CLIPBOARD_COMMANDS } from "./clipboardCommands";
import { ARRAY_COMMANDS } from "./arrayCommands";
import { ATTRIBUTE_COMMANDS } from "./attributeCommands";
import { DIFF_COMMANDS } from "./diffCommands";
import { CONSTRAINT_COMMANDS } from "./constraintCommands";
import { CIRCLE_ARC_COMMANDS } from "./circleArcCommands";
import { DIMENSION_COMMANDS } from "./dimensionCommands";
import { DRAW_COMMANDS } from "./drawCommands";
import { EDIT_COMMANDS } from "./editCommands";
import { FILLET_COMMANDS } from "./filletCommands";
import { formatCoordinate } from "./format";
import { GRIP_COMMANDS } from "./gripCommands";
import { GROUP_COMMANDS } from "./groupCommands";
import { LAYER_COMMANDS } from "./layerCommands";
import { OFFSET_COMMANDS } from "./offsetCommands";
import { TEXT_COMMANDS } from "./textCommands";
import { TRANSFORM_COMMANDS } from "./transformCommands";
import { TRIM_COMMANDS } from "./trimCommands";
import { NO_DOCUMENT_MESSAGE } from "./types";
import type { AppCommandContext, AppCommandDefinition, AppCommandSession, AppRequest } from "./types";

// 画面の側や、テストが、ここから型と座標の表示を使えるようにする
export { formatCoordinate } from "./format";
export type {
  AppCommandContext,
  AppCommandDefinition,
  AppCommandSession,
  AppRequest,
  AppEditing,
  DrawTarget,
  EditTargetsInfo,
  SnapToggleSetting,
  TrackingToggleSetting,
} from "./types";

/** 図面が開いているときだけ、依頼を返すコマンドを作る */
function documentCommand(
  name: string,
  aliases: readonly string[],
  description: string,
  request: AppRequest,
): AppCommandDefinition {
  return {
    name,
    aliases,
    description,
    start: (context) =>
      context.isDocumentOpen
        ? { type: "done", requests: [request] }
        : { type: "done", messages: [NO_DOCUMENT_MESSAGE] },
  };
}

export const BUILTIN_COMMANDS: readonly AppCommandDefinition[] = [
  { name: "OPEN", description: "図面を開く", start: () => ({ type: "done", requests: [{ type: "openFile" }] }) },
  documentCommand("CLOSE", [], "図面を閉じる", { type: "closeDocument" }),
  { name: "NEW", description: "白紙の図面を作る", start: () => ({ type: "done", requests: [{ type: "newDocument" }] }) },
  documentCommand("QSAVE", ["SAVE"], "上書き保存(プロジェクトファイル)", { type: "saveProject", saveAs: false }),
  documentCommand("SAVEAS", [], "名前を付けて保存(プロジェクトファイル)", { type: "saveProject", saveAs: true }),
  documentCommand("DXFOUT", [], "DXF に書き出す", { type: "exportDxf" }),
  documentCommand("PLOT", ["PDFOUT"], "PDF に書き出す(印刷)", { type: "plotPdf" }),
  documentCommand("PRINTSTYLE", [], "印刷スタイル(色・線の太さ・印刷しないレイヤー)", { type: "openPrintStyles" }),
  { name: "RECOVER", description: "自動バックアップから復元する", start: () => ({ type: "done", requests: [{ type: "recoverBackup" }] }) },
  documentCommand("FIT", ["F"], "全体表示", { type: "fitDrawing" }),
  documentCommand("MEASURE", ["M", "DI"], "測定の開始・終了", { type: "toggleMeasurement" }),
  { name: "FULLSCREEN", description: "全画面表示の切り替え", start: () => ({ type: "done", requests: [{ type: "toggleFullscreen" }] }) },
  documentCommand("UNDO", ["U"], "元に戻す", { type: "undo" }),
  documentCommand("REDO", [], "やり直し", { type: "redo" }),
  ...DRAW_COMMANDS,
  ...CIRCLE_ARC_COMMANDS,
  ...EDIT_COMMANDS,
  ...TRANSFORM_COMMANDS,
  ...TRIM_COMMANDS,
  ...OFFSET_COMMANDS,
  ...FILLET_COMMANDS,
  ...ARRAY_COMMANDS,
  ...TEXT_COMMANDS,
  ...DIMENSION_COMMANDS,
  ...LAYER_COMMANDS,
  ...GRIP_COMMANDS,
  ...GROUP_COMMANDS,
  ...BLOCK_COMMANDS,
  ...PARAMETRIC_COMMANDS,
  ...MACHINE_COMMANDS,
  ...TEMPLATE_COMMANDS,
  ...CLIPBOARD_COMMANDS,
  ...ATTRIBUTE_COMMANDS,
  ...REFERENCE_COMMANDS,
  ...LAYOUT_COMMANDS,
  ...DIFF_COMMANDS,
  ...CONSTRAINT_COMMANDS,
  documentCommand("TOFRONT", [], "選択中の新しい図形を最前面へ", { type: "reorder", direction: "front" }),
  documentCommand("TOBACK", [], "選択中の新しい図形を最背面へ", { type: "reorder", direction: "back" }),
  documentCommand("OSNAP", [], "図形への吸着(端点・中点など)のオン・オフ", { type: "toggleSnapSetting", setting: "objectSnap" }),
  documentCommand("SNAP", [], "格子点への吸着のオン・オフ", { type: "toggleSnapSetting", setting: "gridSnap" }),
  documentCommand("GRID", [], "格子点の表示のオン・オフ", { type: "toggleSnapSetting", setting: "gridDisplay" }),
  documentCommand("ORTHO", [], "直交(水平・垂直)のオン・オフ", { type: "toggleTrackingSetting", setting: "ortho" }),
  documentCommand("POLAR", [], "極トラッキングのオン・オフ", { type: "toggleTrackingSetting", setting: "polar" }),
  documentCommand("OTRACK", [], "オブジェクトスナップトラッキングのオン・オフ", { type: "toggleTrackingSetting", setting: "objectTracking" }),
  {
    // 点の指示(図面のクリックと座標の入力)の動作確認用のコマンド。図面は変更しない
    name: "ID",
    description: "点の座標を表示",
    start: (context) =>
      context.isDocumentOpen
        ? {
            type: "prompt",
            prompt: "点を指示してください",
            expect: "point",
            onInput: (input) =>
              input.kind === "point"
                ? { type: "done", messages: [`X = ${formatCoordinate(input.point.x)}, Y = ${formatCoordinate(input.point.y)}`] }
                : { type: "done" },
          }
        : { type: "done", messages: [NO_DOCUMENT_MESSAGE] },
  },
];

/**
 * レイアウトのタブ(Phase 24)では、モデルの作図・編集のコマンドを断る(レイアウトのタブの点の指示は用紙の座標なので、モデルを描くと位置が違う)。
 * レイアウトのタブで使えるのは LAYOUT_TAB_COMMANDS だけ
 */
function guardedInLayoutTab(definition: AppCommandDefinition): AppCommandDefinition {
  if (LAYOUT_TAB_COMMANDS.has(definition.name)) return definition;
  return {
    ...definition,
    start: (context) => (context.layout !== undefined && context.layout !== null ? { type: "done", messages: [layoutTabRefusal(definition.name)] } : definition.start(context)),
  };
}

export function createAppCommandRegistry(): CommandRegistry<AppRequest, AppCommandContext> {
  const registry = new CommandRegistry<AppRequest, AppCommandContext>();
  for (const definition of BUILTIN_COMMANDS) registry.register(guardedInLayoutTab(definition));
  return registry;
}

/** コマンドの実行の状態を作る。getContext は、コマンドを始めるたびに、そのときのアプリの状態を返す */
export function createAppCommandSession(getContext: () => AppCommandContext): AppCommandSession {
  return new CommandSession(createAppCommandRegistry(), getContext);
}

export type AppCommands = {
  session: AppCommandSession;
  /** アプリの状態が変わったときに知らせる(次にコマンドを始めるときから反映される) */
  setContext: (context: AppCommandContext) => void;
};

/** 画面の側が使う入口。アプリの状態は setContext で更新する */
export function createAppCommands(initialContext: AppCommandContext): AppCommands {
  let context = initialContext;
  return {
    session: createAppCommandSession(() => context),
    setContext: (next) => {
      context = next;
    },
  };
}
