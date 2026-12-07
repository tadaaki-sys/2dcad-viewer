// クリップボード(Phase 20c)の E2E テスト。見本図面に、開発用の入口で線を足して、Ctrl+C / Ctrl+X / Ctrl+V / Ctrl+Shift+C と、
// COPYCLIP・PASTECLIP・PASTEORIG・PASTEBLOCK を、実際のブラウザで確かめる。別の図面を開き直してからの貼り付け(ブロックと名前付きの基準点)も。
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { factoryLayoutDxf } from "../src/regression/fixtures";
import { calibrate, openDrawing, propertyPanel } from "./helpers";
import type { Mapping } from "./helpers";
// window.__cadDev の型を取り込む(読み込むだけで、実行はしない)
import type {} from "../src/devHooks";

const log = (page: Page) => page.getByTestId("command-line-log");
const input = (page: Page) => page.getByTestId("command-line-input");

async function openEditable(page: Page): Promise<Mapping> {
  await openDrawing(page, "factory.dxf", factoryLayoutDxf());
  await page.waitForFunction(() => window.__cadDev?.ready() === true, undefined, { timeout: 30_000 });
  return calibrate(page);
}
/** ページを開き直さずに、別の図面を開く(クリップボードは、このタブの中に残る)。未保存の確認は、破棄して進む */
async function openAnother(page: Page, fileName: string): Promise<Mapping> {
  page.once("dialog", (dialog) => void dialog.accept());
  await page.locator('input[type="file"]').first().setInputFiles({ name: fileName, mimeType: "application/dxf", buffer: Buffer.from(factoryLayoutDxf(), "utf8") });
  await expect(page.locator(".status-bar")).toContainText(fileName, { timeout: 30_000 });
  await page.waitForFunction(() => window.__cadDev?.ready() === true, undefined, { timeout: 30_000 });
  return calibrate(page);
}
async function typeCommand(page: Page, text: string): Promise<void> {
  await input(page).focus();
  await input(page).fill(text);
  await page.keyboard.press("Enter");
}
async function click(page: Page, mapping: Mapping, x: number, y: number): Promise<void> {
  const p = mapping.toPage({ x, y });
  await page.mouse.click(p.x, p.y);
}
/** 入力欄から離れて、図面へのキーとして押す */
async function press(page: Page, keys: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(keys);
}
const count = (page: Page) => page.evaluate(() => window.__cadDev!.entityCount());

/** 線 (20,250)-(120,250) を足して、選ぶ */
async function addAndSelectLine(page: Page, mapping: Mapping): Promise<void> {
  await page.evaluate(() => window.__cadDev!.addLine(20, 250, 120, 250));
  await click(page, mapping, 70, 250);
  await expect(propertyPanel(page)).toContainText("LINE");
}

test.describe("clipboard", () => {
  test("Ctrl+C copies the selection (base = lower-left of its range) and Ctrl+V pastes it at the picked point as one Undo step; Ctrl+X cuts", async ({ page }) => {
    const mapping = await openEditable(page);
    await addAndSelectLine(page, mapping);
    const before = await count(page);
    await press(page, "Control+c");
    await expect(log(page)).toContainText("1個の図形をクリップボードに写しました(基点 20, 250)");
    expect(await count(page)).toBe(before);
    await press(page, "Control+v");
    await expect(log(page)).toContainText("貼り付ける位置を指示してください");
    await click(page, mapping, 300, 300);
    await expect(log(page)).toContainText("1個の図形を貼り付けました");
    expect(await count(page)).toBe(before + 1);
    // 基点 (20,250) が (300,300) に来る: 線は (300,300)-(400,300)
    await typeCommand(page, "id");
    await click(page, mapping, 399, 301);
    await expect(log(page)).toContainText("X = 400.0, Y = 300.0");
    await press(page, "Control+z");
    await expect(log(page)).toContainText("元に戻しました: 図形を貼り付け");
    expect(await count(page)).toBe(before);

    // 切り取り: 消えて、貼り付けで戻せる。Undo は、それぞれ1段階
    // 選んだままの線の中点をクリックすると、グリップの編集になるので、いったん選択を外してから選ぶ
    await click(page, mapping, 900, 330);
    await click(page, mapping, 70, 250);
    await expect(propertyPanel(page)).toContainText("LINE");
    await press(page, "Control+x");
    await expect(log(page)).toContainText("1個の図形を切り取り、クリップボードに写しました");
    expect(await count(page)).toBe(before - 1);
    await press(page, "Control+z");
    await expect(log(page)).toContainText("元に戻しました: 図形を切り取り");
    expect(await count(page)).toBe(before);
  });

  test("Ctrl+Shift+C asks for the base point; PASTEORIG pastes at the copied place; PASTEBLOCK pastes as a new block A$C1", async ({ page }) => {
    const mapping = await openEditable(page);
    await addAndSelectLine(page, mapping);
    const before = await count(page);
    await press(page, "Control+Shift+c");
    await expect(log(page)).toContainText("基点を指示してください");
    await click(page, mapping, 120, 250);
    await expect(log(page)).toContainText("(基点 120, 250)");
    await typeCommand(page, "pasteorig");
    await expect(log(page)).toContainText("1個の図形を貼り付けました");
    expect(await count(page)).toBe(before + 1);
    await typeCommand(page, "pasteblock");
    await click(page, mapping, 300, 200);
    await expect(log(page)).toContainText("1個の図形を、ブロック「A$C1」の参照として貼り付けました");
    // 基点 (120,250) が (300,200) に来る: 線は (200,200)-(300,200)。中身をクリックすると参照が選ばれる
    await click(page, mapping, 250, 200);
    await expect(propertyPanel(page)).toContainText("A$C1");
    await expect(propertyPanel(page)).toContainText("Insertion Point X/Y300.0 mm, 200.0 mm");
  });

  test("a block with a named base point is pasted into another drawing (opened without reloading): the definition comes along, and B puts the named point on the picked point", async ({ page }) => {
    const mapping = await openEditable(page);
    // ブロック Conv(L 字の2本の線、基準点 (20,250))と、名前付きの基準点 Mid (70,270)
    await page.evaluate(() => window.__cadDev!.addLine(20, 250, 120, 250));
    await page.evaluate(() => window.__cadDev!.addLine(20, 250, 20, 290));
    await click(page, mapping, 70, 250);
    await page.keyboard.down("Control");
    await click(page, mapping, 20, 280);
    await page.keyboard.up("Control");
    await typeCommand(page, "block");
    await typeCommand(page, "Conv");
    await typeCommand(page, "");
    await click(page, mapping, 20, 250);
    await expect(log(page)).toContainText("ブロック「Conv」を作成しました");
    await click(page, mapping, 900, 330);
    await typeCommand(page, "bpoint");
    await click(page, mapping, 70, 250);
    await typeCommand(page, "Mid");
    await typeCommand(page, "70,270");
    await expect(log(page)).toContainText("基準点「Mid」を付けました");
    await click(page, mapping, 70, 250);
    await typeCommand(page, "copyclip");
    await expect(log(page)).toContainText("貼り付けで選べる基準点: Mid");

    const other = await openAnother(page, "other.dxf");
    const before = await count(page);
    await typeCommand(page, "pasteclip");
    await expect(log(page)).toContainText("[基準点(B)]");
    await typeCommand(page, "b");
    await typeCommand(page, "mid");
    await typeCommand(page, "400,300");
    await expect(log(page)).toContainText("1個の図形を貼り付けました");
    expect(await count(page)).toBe(before + 1);
    // Mid (70,270) が (400,300) に来る: 参照の挿入点は (350, 280)。定義と名前付きの点も、新しい図面に来ている
    await click(page, other, 400, 280);
    await expect(propertyPanel(page)).toContainText("Insertion Point X/Y350.0 mm, 280.0 mm");
    await expect(propertyPanel(page)).toContainText("Base Points1(Mid)");
    await press(page, "Control+z");
    await expect(log(page)).toContainText("元に戻しました: 図形を貼り付け");
    expect(await count(page)).toBe(before);
  });

  test("an empty clipboard is refused, and keys typed in the command line are not taken as clipboard keys", async ({ page }) => {
    await openEditable(page);
    await typeCommand(page, "pasteclip");
    await expect(log(page)).toContainText("クリップボードが空です");
    // 入力欄で Ctrl+V を押しても、貼り付けのコマンドは始まらない
    await input(page).focus();
    await page.keyboard.press("Control+v");
    await expect(log(page)).not.toContainText("貼り付ける位置");
  });
});
