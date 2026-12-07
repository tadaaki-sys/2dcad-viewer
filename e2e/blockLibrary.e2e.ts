// ブロックライブラリと名前付きの基準点(Phase 20b)のE2Eテスト。
// 見本図面に、開発用の入口で線を足して、BLOCK で定義し、BPOINT・INSERT の基準点・ライブラリの登録・ページを開き直してからの挿入・
// ファイルの書き出しと読み込み・同じ名前の扱い(LIBINSERT)を、実際のブラウザ(IndexedDB)で確かめる。
import { readFile } from "node:fs/promises";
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

/** L 字の2本の線 (20,250)-(120,250)・(20,250)-(20,290) から、ブロック「Conv」(基準点 (20,250))を作る。参照は、選ばれていない状態で終わる */
async function makeBlock(page: Page, mapping: Mapping): Promise<void> {
  await page.evaluate(() => window.__cadDev!.addLine(20, 250, 120, 250));
  await page.evaluate(() => window.__cadDev!.addLine(20, 250, 20, 290));
  await click(page, mapping, 70, 250);
  await click(page, mapping, 20, 280, ["Control"]);
  await expect(propertyPanel(page)).toContainText("2 entities selected");
  await typeCommand(page, "block");
  await typeCommand(page, "Conv");
  await typeCommand(page, "");
  await click(page, mapping, 20, 250);
  await expect(log(page)).toContainText("ブロック「Conv」を作成しました(2 個の図形)");
  await click(page, mapping, 900, 330);
}

/** ブロック「Conv」に、名前付きの基準点「Mid」を (70, 270)(線の無い所)に付ける */
async function addMidPoint(page: Page, mapping: Mapping): Promise<void> {
  await typeCommand(page, "bpoint");
  await expect(log(page)).toContainText("ブロックの参照をクリックしてください");
  await click(page, mapping, 70, 250);
  await typeCommand(page, "Mid");
  await typeCommand(page, "70,270");
  await expect(log(page)).toContainText("ブロック「Conv」に基準点「Mid」を付けました(定義の座標 70, 270");
}

test.describe("block library and named base points", () => {
  test("BPOINT adds a named point that the insertion snap finds (with its name); INSERT can put that point on the picked point; each is one Undo step", async ({ page }) => {
    const mapping = await openEditable(page);
    await makeBlock(page, mapping);
    await addMidPoint(page, mapping);
    // 名前付きの点に吸着する(線の無い所なので、ほかの種類の吸着ではない)
    await typeCommand(page, "id");
    await click(page, mapping, 69, 271);
    await expect(log(page)).toContainText("X = 70.0, Y = 270.0");
    // プロパティ欄に、基準点の数と名前
    await click(page, mapping, 70, 250);
    await expect(propertyPanel(page)).toContainText("Base Points1(Mid)");
    await click(page, mapping, 900, 330);
    // 基準点 Mid を、(400, 300) に合わせて挿入する(挿入点 = 基準点 (20,250) の位置は、(350, 280))
    const before = await count(page);
    await typeCommand(page, "insert");
    await typeCommand(page, "Conv");
    await expect(log(page)).toContainText("[基準点(B)]");
    await typeCommand(page, "b");
    await typeCommand(page, "mid");
    await typeCommand(page, "400,300");
    await typeCommand(page, "");
    await typeCommand(page, "");
    await expect(log(page)).toContainText("ブロック「Conv」を挿入しました");
    expect(await count(page)).toBe(before + 1);
    await click(page, mapping, 400, 280);
    await expect(propertyPanel(page)).toContainText("Insertion Point X/Y350.0 mm, 280.0 mm");
    await undo(page);
    expect(await count(page)).toBe(before);
    await undo(page);
    await expect(log(page)).toContainText("元に戻しました: ブロック「Conv」の基準点「Mid」を追加");
  });

  test("a block registered in the library survives a page reload and is inserted into a newly opened drawing (definition, named point and all, one Undo step)", async ({ page }) => {
    const mapping = await openEditable(page);
    await makeBlock(page, mapping);
    await addMidPoint(page, mapping);
    await typeCommand(page, "blocks");
    await page.getByTestId("block-register-Conv").click();
    await expect(page.getByTestId("block-panel-result")).toContainText("ブロック「Conv」をライブラリに登録しました");
    await expect(page.getByTestId("block-register-Conv")).toContainText("登録済");
    await page.getByTestId("block-panel-close").click();

    // ページを開き直して、図面を開く(図面にはブロックが無い)
    const fresh = await openEditable(page);
    const before = await count(page);
    await typeCommand(page, "blocklib");
    await expect(page.getByTestId("library-row-Conv")).toContainText("2 図形");
    await page.getByTestId("library-insert-Conv").click();
    await expect(log(page)).toContainText("「Conv」の挿入点");
    await click(page, fresh, 300, 250);
    await typeCommand(page, "");
    await typeCommand(page, "");
    await expect(log(page)).toContainText("ライブラリから、ブロック「Conv」を挿入しました");
    expect(await count(page)).toBe(before + 1);
    // 名前付きの点も、一緒に来ている
    await click(page, fresh, 350, 250);
    await expect(propertyPanel(page)).toContainText("Base Points1(Mid)");
    await undo(page);
    await expect(log(page)).toContainText("元に戻しました: ライブラリからブロック「Conv」を挿入");
    expect(await count(page)).toBe(before);
    // INSERT でも、図面に無い名前は、ライブラリから探す
    await typeCommand(page, "insert");
    await typeCommand(page, "conv");
    await expect(log(page)).toContainText("ブロックライブラリから挿入します");
  });

  test("the library is written to a file and read back; deleting asks first; a file with the same name asks overwrite / skip / cancel", async ({ page }) => {
    const mapping = await openEditable(page);
    await makeBlock(page, mapping);
    await typeCommand(page, "blocks");
    await page.getByTestId("block-register-Conv").click();
    await expect(page.getByTestId("block-panel-result")).toContainText("登録しました");
    await page.getByTestId("block-panel-close").click();
    await typeCommand(page, "blocklib");
    const downloading = page.waitForEvent("download");
    await page.getByTestId("library-export").click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe("block-library.json");
    const text = await readFile((await download.path())!, "utf8");
    expect(JSON.parse(text)).toMatchObject({ format: "cad-viewer-block-library", version: 1, blocks: [{ name: "Conv" }] });

    // 同じ名前があるので、どうするか聞かれる → 中止
    await page.getByTestId("library-import-file").setInputFiles({ name: "block-library.json", mimeType: "application/json", buffer: Buffer.from(text, "utf8") });
    await expect(page.getByTestId("library-import-conflict")).toContainText("1 件は、ライブラリに同じ名前があります");
    await page.getByTestId("library-import-cancel").click();
    await expect(page.getByTestId("library-panel-result")).toContainText("中止しました");

    // 削除は、確かめてから
    await page.getByTestId("library-delete-Conv").click();
    await page.getByTestId("library-delete-confirm-Conv").click();
    await expect(page.getByTestId("library-panel-result")).toContainText("ライブラリから、ブロック「Conv」を削除しました");
    await expect(page.getByTestId("library-row-Conv")).toHaveCount(0);

    // 読み込むと戻る
    await page.getByTestId("library-import-file").setInputFiles({ name: "block-library.json", mimeType: "application/json", buffer: Buffer.from(text, "utf8") });
    await expect(page.getByTestId("library-panel-result")).toContainText("ライブラリに 1 件を読み込みました");
    await expect(page.getByTestId("library-row-Conv")).toBeVisible();

    // 壊れたファイルは、理由を示して断る
    await page.getByTestId("library-import-file").setInputFiles({ name: "bad.json", mimeType: "application/json", buffer: Buffer.from('{"format":"cad-viewer-block-library","version":1,"blocks":[{"name":"X"}]}', "utf8") });
    await expect(page.getByTestId("library-panel-result")).toContainText("読み込めませんでした");
  });

  test("inserting from the library when the drawing has the same name: Enter uses the drawing's block, R redefines it from the library (one Undo step)", async ({ page }) => {
    const mapping = await openEditable(page);
    await makeBlock(page, mapping);
    await typeCommand(page, "blocks");
    await page.getByTestId("block-register-Conv").click();
    await expect(page.getByTestId("block-panel-result")).toContainText("登録しました");
    await page.getByTestId("block-panel-close").click();
    // 図面の Conv に線を1本足して、ライブラリと違う中身にする
    await typeCommand(page, "bedit");
    await typeCommand(page, "Conv");
    await page.evaluate(() => window.__cadDev!.addLine(120, 250, 120, 290));
    await page.getByTestId("block-editor-save").click();
    await expect(log(page)).toContainText("ブロック「Conv」を保存しました(3 個の図形");

    // 図面のものを使う(Enter)
    await typeCommand(page, "libinsert");
    await typeCommand(page, "conv");
    await expect(log(page)).toContainText("図面に、ブロック「Conv」があります");
    await typeCommand(page, "");
    await click(page, mapping, 300, 250);
    await typeCommand(page, "");
    await typeCommand(page, "");
    await click(page, mapping, 350, 250);
    await expect(propertyPanel(page)).toContainText("Entities in Block3");
    await click(page, mapping, 900, 330);

    // ライブラリの内容で定義し直す(R): 図面の Conv(参照 2 個)が、2 本の線に戻る
    await typeCommand(page, "libinsert");
    await typeCommand(page, "conv");
    await typeCommand(page, "r");
    await expect(log(page)).toContainText("定義し直されます");
    await click(page, mapping, 300, 200);
    await typeCommand(page, "");
    await typeCommand(page, "");
    await expect(log(page)).toContainText("ライブラリの内容で、ブロック「Conv」を定義し直して挿入しました(図面の参照 2 個にも反映しました)");
    await click(page, mapping, 350, 250);
    await expect(propertyPanel(page)).toContainText("Entities in Block2");
    await undo(page);
    await expect(log(page)).toContainText("元に戻しました: ライブラリのブロック「Conv」で定義し直して挿入");
    await click(page, mapping, 900, 330);
    await click(page, mapping, 350, 250);
    await expect(propertyPanel(page)).toContainText("Entities in Block3");
  });
});
