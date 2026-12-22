// 図面差分のコマンド(DIFF。Phase 33)。比べる相手のファイルを選び、今の図面と比べて、変わった所を一覧にする
import { IN_BLOCK_EDITOR_MESSAGE } from "./blockCommands";
import { NO_DOCUMENT_MESSAGE } from "./types";
import type { AppCommandDefinition } from "./types";

export const DIFF_COMMANDS: readonly AppCommandDefinition[] = [
  {
    name: "DIFF",
    aliases: ["COMPARE"],
    description: "図面差分: 別の図面ファイル(プロジェクト・DXF・DWG)と比べ、追加・削除・移動・回転・大きさ・属性・ブロックの変更を一覧にする(クリックで、その場所へ寄せる)",
    start: (context) => {
      if (!context.isDocumentOpen) return { type: "done", messages: [NO_DOCUMENT_MESSAGE] };
      if (context.blockEditing !== undefined && context.blockEditing !== null) return { type: "done", messages: [IN_BLOCK_EDITOR_MESSAGE] };
      return { type: "done", requests: [{ type: "openDiff" }] };
    },
  },
];
