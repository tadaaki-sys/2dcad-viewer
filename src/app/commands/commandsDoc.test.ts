// コマンド一覧(docs/commands.md)が、登録簿(BUILTIN_COMMANDS)と食い違っていないことを確かめる(Phase 29)。
// 一覧は、登録簿から自動で作る。コマンドを足したり、説明を変えたら、次で書き直す:
//   CAD_UPDATE_DOCS=1 npx vitest run src/app/commands/commandsDoc.test.ts
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUILTIN_COMMANDS } from "./builtinCommands";

const DOC = join(process.cwd(), "docs", "commands.md");

/** 一覧の文章。登録簿の並びのまま(コマンドの種類ごとに、ファイルの中でまとまっている) */
export function commandsMarkdown(): string {
  const lines: string[] = [
    "# コマンド一覧",
    "",
    "このファイルは、コマンドの登録簿(`src/app/commands/builtinCommands.ts` の `BUILTIN_COMMANDS`)から自動で作ります。手で直さないでください。",
    "コマンドや説明を変えたら、次で書き直します(変更を忘れると、単体テストが失敗します)。",
    "",
    "```powershell",
    "$env:CAD_UPDATE_DOCS = '1'; npx vitest run src/app/commands/commandsDoc.test.ts",
    "```",
    "",
    `コマンドは ${BUILTIN_COMMANDS.length} 個。コマンド欄に名前(大文字小文字は区別しない)か別名を入力して、Enter で実行します。`,
    "",
    "| コマンド | 別名 | 説明 |",
    "|---|---|---|",
  ];
  for (const command of BUILTIN_COMMANDS) {
    const aliases = (command.aliases ?? []).join("・");
    const description = command.description.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
    lines.push(`| ${command.name} | ${aliases} | ${description} |`);
  }
  return `${lines.join("\n")}\n`;
}

describe("docs/commands.md", () => {
  it("matches the command registry (rewrite with CAD_UPDATE_DOCS=1)", () => {
    const expected = commandsMarkdown();
    if (process.env.CAD_UPDATE_DOCS === "1") {
      writeFileSync(DOC, expected, "utf8");
      return;
    }
    // 改行コードの違い(Windows の CRLF)では、失敗にしない
    const actual = readFileSync(DOC, "utf8").replace(/\r\n/g, "\n");
    expect(actual).toBe(expected);
  });

  it("every command has a name, no duplicate name or alias, and a description", () => {
    const seen = new Map<string, string>();
    for (const command of BUILTIN_COMMANDS) {
      expect(command.name, "name").not.toBe("");
      expect(command.description.trim(), `${command.name} description`).not.toBe("");
      for (const key of [command.name, ...(command.aliases ?? [])].map((name) => name.toUpperCase())) {
        expect(seen.has(key) ? `${key} は ${seen.get(key)} と重なっています` : null).toBeNull();
        seen.set(key, command.name);
      }
    }
  });
});
