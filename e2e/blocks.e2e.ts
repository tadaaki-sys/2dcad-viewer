// ブロック(Phase 20a)のE2Eテスト。
// 見本図面(工場レイアウト)に、開発用の入口で線を足して(新しく描いた図形)、BLOCK で定義し、INSERT で置き、EXPLODE・BEDIT・BLOCKS を確かめる。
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
async function typeCommand(page: Page, text: string): Promise<void> {
  await input(page).focus();
  await input(page).fill(text);
  await page.keyboard.press("Enter");
}
/** 図面の点をクリックする。Ctrl を押しながらのクリックは、キーを押し下げて行う(page.mouse.click は、修飾キーを付けないため) */
async function click(page: Page, mapping: Mapping, x: number, y: number, modifiers: Array<"Control"> = []): Promise<void> {
  const p = mapping.toPage({ x, y });
  for (const key of modifiers) await page.keyboard.down(key);
  await page.mouse.click(p.x, p.y);
  for (const key of modifiers) await page.keyboard.up(key);
}
async function undo(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Control+z");
}
const count = (page: Page) => page.evaluate(() => window.__cadDev!.entityCount());

/** 何も無い所に、L 字の2本の線 (20,250)-(120,250)・(20,250)-(20,290) を足し、両方を選んで、ブロック「Conv」(基準点 (20,250))を作る */
async function makeBlock(page: Page, mapping: Mapping): Promise<number> {
  await page.evaluate(() => window.__cadDev!.addLine(20, 250, 120, 250));
  await page.evaluate(() => window.__cadDev!.addLine(20, 250, 20, 290));
  const before = await count(page);
  await click(page, mapping, 70, 250);
  await click(page, mapping, 20, 280, ["Control"]);
  await expect(propertyPanel(page)).toContainText("2 entities selected");
  await typeCommand(page, "block");
  await typeCommand(page, "Conv");
  await typeCommand(page, "");
  await click(page, mapping, 20, 250);
  await expect(log(page)).toContainText("ブロック「Conv」を作成しました(2 個の図形)");
  // 2本の線が、1つの参照になる
  expect(await count(page)).toBe(before - 1);
  await click(page, mapping, 900, 330);
  return before - 1;
}

test.describe("blocks", () => {
  test("BLOCK turns two lines into one insert; clicking it selects the whole insert; INSERT places another; each is one Undo step", async ({ page }) => {
    const mapping = await openEditable(page);
    const afterBlock = await makeBlock(page, mapping);
    await click(page, mapping, 70, 250);
    await expect(propertyPanel(page)).toContainText("INSERT");
    await expect(propertyPanel(page)).toContainText("Conv");
    await click(page, mapping, 900, 330);
    await typeCommand(page, "insert");
    await typeCommand(page, "conv");
    await click(page, mapping, 300, 250);
    await typeCommand(page, "");
    await typeCommand(page, "");
    await expect(log(page)).toContainText("ブロック「Conv」を挿入しました");
    expect(await count(page)).toBe(afterBlock + 1);
    // 置いた参照の中身の線をクリックすると、その参照が選ばれる
    await click(page, mapping, 350, 250);
    // 何も無い所のクリックは吸着しないので、挿入点は、画面の画素の分だけずれうる
    await expect(propertyPanel(page)).toContainText(/Insertion Point X\/Y(299|300)\.\d mm, 250\.0 mm/);
    await undo(page);
    await expect(log(page)).toContainText("元に戻しました: ブロック「Conv」を挿入");
    await undo(page);
    await expect(log(page)).toContainText("元に戻しました: ブロック「Conv」を作成");
    expect(await count(page)).toBe(afterBlock + 1);
  });

  test("EXPLODE turns the insert back into two lines (one Undo step)", async ({ page }) => {
    const mapping = await openEditable(page);
    const afterBlock = await makeBlock(page, mapping);
    await click(page, mapping, 70, 250);
    await typeCommand(page, "x");
    await expect(log(page)).toContainText("ブロックの参照 1 個を分解しました(2 個の図形)");
    expect(await count(page)).toBe(afterBlock + 1);
    await click(page, mapping, 70, 250);
    await expect(propertyPanel(page)).toContainText("LINE");
    await undo(page);
    expect(await count(page)).toBe(afterBlock);
  });

  test("BEDIT shows only the contents; a line added there appears in every insert after saving; the save is one Undo step of the drawing", async ({ page }) => {
    const mapping = await openEditable(page);
    const afterBlock = await makeBlock(page, mapping);
    await typeCommand(page, "insert");
    await typeCommand(page, "Conv");
    await click(page, mapping, 300, 250);
    await typeCommand(page, "");
    await typeCommand(page, "");
    await click(page, mapping, 70, 250);
    await typeCommand(page, "be");
    await typeCommand(page, "");
    await expect(page.getByTestId("block-editor-banner")).toContainText("ブロック編集中: Conv");
    await expect(log(page)).toContainText("ブロック「Conv」を編集しています");
    // 編集中の図面は、定義の中身(2本の線)だけ
    expect(await count(page)).toBe(2);
    // 編集中は、ブロック表・レイヤー表を変えるコマンドを断る
    await typeCommand(page, "block");
    await expect(log(page)).toContainText("ブロック編集中は、使えません");
    await page.evaluate(() => window.__cadDev!.addLine(120, 250, 120, 290));
    expect(await count(page)).toBe(3);
    await page.getByTestId("block-editor-save").click();
    await expect(page.getByTestId("block-editor-banner")).toBeHidden();
    await expect(log(page)).toContainText("ブロック「Conv」を保存しました(3 個の図形。参照 2 個に反映しました)");
    expect(await count(page)).toBe(afterBlock + 1);
    // 置いた参照(300,250)にも、足した線(右端の縦線 = 400,250〜400,290)が描かれ、クリックで参照が選ばれる
    await click(page, mapping, 400, 280);
    await expect(propertyPanel(page)).toContainText("INSERT");
    await expect(propertyPanel(page)).toContainText("Entities in Block3");
    await undo(page);
    await expect(log(page)).toContainText("元に戻しました: ブロック「Conv」を編集");
  });

  test("a BEDIT save that is refused (the block placed inside itself) stays in the editor with the edits and their Undo kept", async ({ page }) => {
    const mapping = await openEditable(page);
    await makeBlock(page, mapping);
    await typeCommand(page, "bedit");
    await typeCommand(page, "Conv");
    await expect(page.getByTestId("block-editor-banner")).toContainText("ブロック編集中: Conv");
    // 編集中の中身に、Conv 自身を置く(編集中の図面では置けるが、保存すると循環になる)
    await typeCommand(page, "insert");
    await typeCommand(page, "Conv");
    await click(page, mapping, 300, 250);
    await typeCommand(page, "");
    await typeCommand(page, "");
    expect(await count(page)).toBe(3);
    await page.getByTestId("block-editor-save").click();
    await expect(log(page)).toContainText("保存できませんでした: ブロック「Conv」の中に、ブロック「Conv」自身の参照を置くことはできません");
    await expect(log(page)).toContainText("ブロック「Conv」の編集に戻りました");
    // 編集は続いている(中身もそのまま)。Undo で、置いた参照を取り消してから、保存できる
    await expect(page.getByTestId("block-editor-banner")).toContainText("ブロック編集中: Conv");
    expect(await count(page)).toBe(3);
    await undo(page);
    expect(await count(page)).toBe(2);
    await page.evaluate(() => window.__cadDev!.addLine(120, 250, 120, 290));
    await page.getByTestId("block-editor-save").click();
    await expect(page.getByTestId("block-editor-banner")).toBeHidden();
    await expect(log(page)).toContainText("ブロック「Conv」を保存しました(3 個の図形");
  });

  test("discarding BEDIT leaves the block unchanged; the BLOCKS panel lists the block, renames it, and inserts from the panel", async ({ page }) => {
    const mapping = await openEditable(page);
    await makeBlock(page, mapping);
    await typeCommand(page, "bedit");
    await typeCommand(page, "Conv");
    await page.evaluate(() => window.__cadDev!.addLine(0, 0, 10, 10));
    await page.getByTestId("block-editor-discard").click();
    await expect(log(page)).toContainText("ブロック「Conv」の編集を破棄しました");
    await typeCommand(page, "blocks");
    await expect(page.getByTestId("block-row-Conv")).toContainText("1 個");
    await expect(page.getByTestId("block-delete-Conv")).toBeDisabled();
    await page.getByTestId("block-rename-Conv").click();
    await page.getByTestId("block-name-input-Conv").fill("Conveyor");
    await page.getByTestId("block-name-input-Conv").press("Enter");
    await expect(page.getByTestId("block-row-Conveyor")).toBeVisible();
    await page.getByTestId("block-insert-Conveyor").click();
    await expect(log(page)).toContainText("「Conveyor」の挿入点");
    await click(page, mapping, 300, 250);
    await typeCommand(page, "");
    await typeCommand(page, "");
    await expect(log(page)).toContainText("ブロック「Conveyor」を挿入しました");
  });

  test("snapping: ID near the end of a line inside the insert snaps to that end", async ({ page }) => {
    const mapping = await openEditable(page);
    await makeBlock(page, mapping);
    await typeCommand(page, "id");
    await click(page, mapping, 118, 252);
    await expect(log(page)).toContainText("X = 120.0, Y = 250.0");
  });
});
