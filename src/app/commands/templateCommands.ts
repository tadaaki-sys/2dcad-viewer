// テンプレート(Phase 28c。要件 59)のコマンド: TEMPLATE・TEMPLATES(テンプレートのパネルを開く)・TEMPLATESAVE(いまの図面をテンプレートに登録)。
// React にも画面にも依存しない。図面は直接変更せず、依頼を返す(新しい図面を作る・登録するのは、App が行う)。
import { NOT_READY_MESSAGE } from "./editCommands";
import type { Step } from "./editCommands";
import { NO_DOCUMENT_MESSAGE } from "./types";
import type { AppCommandDefinition } from "./types";

/** TEMPLATESAVE: 名前を聞く(Enter だけ = 取り消し)。名前の検査は、依頼を受けた側で行う(同じ名前の置き換えの確認も) */
function nameStep(): Step {
  return {
    type: "prompt",
    prompt: "TEMPLATESAVE: テンプレートの名前を入力してください(図形・案件情報は入りません。Enter = 取り消し)",
    expect: "text",
    onInput: (input) => {
      const name = input.text.trim();
      if (name === "") return { type: "done", messages: ["TEMPLATESAVE を終了しました(登録していません)"] };
      return { type: "done", requests: [{ type: "saveTemplate", name }] };
    },
  };
}

export const TEMPLATE_COMMANDS: readonly AppCommandDefinition[] = [
  {
    name: "TEMPLATE",
    description: "テンプレートから新しい図面を作る(空白・コンベヤ 3 面図・工場レイアウト・自分のテンプレート・ファイル)",
    start: () => ({ type: "done", requests: [{ type: "openTemplates" }] }),
  },
  {
    name: "TEMPLATES",
    description: "テンプレートの一覧のパネルを開く(作る・名前を変える・削除・書き出し・取り込み)",
    start: () => ({ type: "done", requests: [{ type: "openTemplates" }] }),
  },
  {
    name: "TEMPLATESAVE",
    description: "いまの図面を、テンプレートとして登録する(レイヤー・スタイル・ブロック・レイアウト・図枠・表題欄。図形と案件情報は入れない)",
    start: (context) => {
      if (!context.isDocumentOpen) return { type: "done", messages: [NO_DOCUMENT_MESSAGE] };
      if (!context.editing.ready) return { type: "done", messages: [NOT_READY_MESSAGE] };
      return nameStep();
    },
  },
];
