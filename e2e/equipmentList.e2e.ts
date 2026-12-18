// 設備一覧(Phase 31。要件 47・86)の E2E テスト。新規図面に MACHINE で機械を置き、EQUIPLIST のパネルで確かめる。
//  - 機械は 3 つの図を 1 台と数え、機械名・パラメータ L・W の列が出る。図面が変わると(機械を足す・Undo)、表も変わる
//  - 見出しのクリックで並べ替え(数の大きさの順)。見出しの変更。どの設定の変更も Undo の 1 段階で、図面に保存される
//  - 行のクリックで、その機械の 3 つの図を選ぶ
//  - CSV と Excel(.xlsx)の書き出し(.xlsx は ZIP を開いて、文字・数のセルを確かめる)
import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { propertyPanel } from "./helpers";
import type {} from "../src/devHooks";

const log = (page: Page) => page.getByTestId("command-line-log");
const input = (page: Page) => page.getByTestId("command-line-input");
async function typeCommand(page: Page, text: string): Promise<void> {
  await input(page).focus();
  await input(page).fill(text);
  await page.keyboard.press("Enter");
}
async function press(page: Page, keys: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(keys);
}
const ready = (page: Page) => page.waitForFunction(() => window.__cadDev?.ready() === true, undefined, { timeout: 30_000 });
const history = (page: Page) => page.evaluate(() => window.__cadDev!.history());
const headers = (page: Page) => page.getByTestId("equipment-list-table").locator("thead th").allInnerTexts();
const rowTexts = (page: Page) => page.getByTestId("equipment-list-table").locator("tbody tr").evaluateAll((rows) => rows.map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent ?? "")));

async function placeMachine(page: Page, length: number, at: string, name: string): Promise<void> {
  await typeCommand(page, "machine");
  await expect(log(page)).toContainText("長さ L を入力してください");
  await typeCommand(page, String(length));
  await typeCommand(page, "");
  await typeCommand(page, "");
  await typeCommand(page, at);
  await expect(log(page)).toContainText(`機械「${name}」(L=${length}・W=600)を置きました`);
}

test.describe("equipment list (Phase 31)", () => {
  test("EQUIPLIST lists machines once each, follows drawing changes, sorts and relabels as Undo steps, selects a machine by row, and writes CSV and XLSX", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("start-new").click();
    await expect(page.locator(".status-bar")).toContainText("新規図面", { timeout: 30_000 });
    await ready(page);
    await placeMachine(page, 4500, "0,0", "機械1");
    await placeMachine(page, 3000, "0,8000", "機械2");
    await typeCommand(page, "fit");

    await typeCommand(page, "equiplist");
    const panel = page.getByTestId("attribute-export-panel");
    await expect(panel).toBeVisible();
    await expect(page.getByTestId("attribute-export-count")).toContainText("機械 2 台は、3 つの図を 1 台と数えます");
    expect(await headers(page)).toEqual(["No", "ブロック名", "機械名", "L", "W", "TYPE"]);
    expect(await rowTexts(page)).toEqual([
      ["1", "コンベヤ_標準", "機械1", "4500", "600", "ベルトコンベヤ"],
      ["2", "コンベヤ_標準", "機械2", "3000", "600", "ベルトコンベヤ"],
    ]);

    // 見出し L のクリック: 昇順(Undo の 1 段階・図面に保存)
    await page.getByTestId("equipment-list-header-parameter:L").click();
    await expect(page.getByTestId("equipment-list-header-parameter:L")).toHaveText("L ▲");
    expect((await rowTexts(page)).map((row) => [row[0], row[2]])).toEqual([["1", "機械2"], ["2", "機械1"]]);
    expect((await history(page)).nextUndoLabel).toBe("設備一覧の並べ替えを変更");
    expect(await page.evaluate(() => window.__cadDev!.equipmentList().sort)).toEqual({ key: "parameter:L", descending: false });

    // TYPE の見出しを「種類」に
    const label = page.getByTestId("attribute-export-label-attribute:TYPE");
    await label.fill("種類");
    await label.press("Enter");
    await expect(page.getByTestId("equipment-list-header-attribute:TYPE")).toHaveText("種類");
    expect((await history(page)).nextUndoLabel).toBe("設備一覧の列の見出しを変更");
    // Undo で見出しが戻り、もう一度で並べ替えも戻る
    await press(page, "Control+z");
    await expect(page.getByTestId("equipment-list-header-attribute:TYPE")).toHaveText("TYPE");
    await press(page, "Control+z");
    await expect(page.getByTestId("equipment-list-header-parameter:L")).toHaveText("L");
    await press(page, "Control+y");
    await press(page, "Control+y");
    await expect(page.getByTestId("equipment-list-header-attribute:TYPE")).toHaveText("種類");

    // 図面が変わると、表も変わる(パネルを開いたまま、機械を足す)
    await placeMachine(page, 6000, "0,16000", "機械3");
    await expect(page.getByTestId("equipment-list-row-count")).toHaveText("3 行");
    expect((await rowTexts(page)).map((row) => row[2])).toEqual(["機械2", "機械1", "機械3"]);

    // 行のクリック: その機械の 3 つの図を選ぶ
    await page.getByTestId("equipment-list-row-1").click();
    await expect(propertyPanel(page)).toContainText("3 entities selected");
    await expect(log(page)).not.toContainText("設備一覧: 非表示");

    // CSV
    const [csvDownload] = await Promise.all([page.waitForEvent("download"), page.getByTestId("attribute-export-run").click()]);
    expect(csvDownload.suggestedFilename()).toBe("equipment-list.csv");
    const csv = readFileSync(await csvDownload.path(), "utf8");
    expect(csv.replace(/^\uFEFF/, "").split("\r\n")).toEqual(["No,ブロック名,機械名,L,W,種類", "1,コンベヤ_標準,機械2,3000,600,ベルトコンベヤ", "2,コンベヤ_標準,機械1,4500,600,ベルトコンベヤ", "3,コンベヤ_標準,機械3,6000,600,ベルトコンベヤ", ""]);
    await expect(page.getByTestId("attribute-export-result")).toContainText("3 行");

    // Excel(.xlsx): 文字は共有文字列、L・W・No は数のセル
    const [xlsxDownload] = await Promise.all([page.waitForEvent("download"), page.getByTestId("attribute-export-xlsx").click()]);
    expect(xlsxDownload.suggestedFilename()).toBe("equipment-list.xlsx");
    const parts = unzipSync(readFileSync(await xlsxDownload.path()));
    const sheet = strFromU8(parts["xl/worksheets/sheet1.xml"]);
    const shared = strFromU8(parts["xl/sharedStrings.xml"]);
    expect(shared).toContain("<t>種類</t>");
    expect(shared).toContain("<t>機械3</t>");
    expect(sheet).toContain('<c r="D4"><v>6000</v></c>');
    expect(sheet).toContain('<c r="A2"><v>1</v></c>');
    expect(sheet).not.toContain("<f>");
    await expect(log(page)).toContainText("equipment-list.xlsx");

    // ATTEXT は別名(同じパネル)
    await page.getByTestId("attribute-export-close").click();
    await expect(panel).toBeHidden();
    await typeCommand(page, "attext");
    await expect(panel).toBeVisible();
  });
});
