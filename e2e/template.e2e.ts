// テンプレート(Phase 28c)の E2E テスト。スタート画面から内蔵のテンプレートで図面を作る・TEMPLATESAVE で登録して作る・
// 書き出し(.cadtmpl)→ 削除 → 取り込み → ファイルから作る・名前変更・未保存の確認・壊れたファイルを、実際のブラウザで確かめる。
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
// window.__cadDev の型を取り込む(読み込むだけで、実行はしない)
import type {} from "../src/devHooks";

const log = (page: Page) => page.getByTestId("command-line-log");
const input = (page: Page) => page.getByTestId("command-line-input");
const ready = (page: Page) => page.waitForFunction(() => window.__cadDev?.ready() === true, undefined, { timeout: 30_000 });
const panel = (page: Page) => page.getByTestId("template-panel");

async function typeCommand(page: Page, text: string): Promise<void> {
  await input(page).focus();
  await input(page).fill(text);
  await page.keyboard.press("Enter");
}

async function startNew(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByTestId("start-new").click();
  await expect(page.locator(".status-bar")).toContainText("新規図面", { timeout: 30_000 });
  await ready(page);
}

async function openPanelFromStart(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByTestId("start-templates").click();
  await expect(panel(page)).toBeVisible();
}

test.describe("templates (Phase 28c)", () => {
  test("start screen: the built-in conveyor 3-view template makes a drawing with a machine, an A3 layout, a frame and a title block", async ({ page }) => {
    await openPanelFromStart(page);
    for (const id of ["blank", "conveyor3view", "factory"]) await expect(page.getByTestId(`template-builtin-${id}`)).toBeVisible();
    await page.getByTestId("template-create-conveyor3view").click();
    await expect(page.locator(".status-bar")).toContainText("新規図面", { timeout: 30_000 });
    await ready(page);
    await expect(log(page)).toContainText("テンプレート「コンベヤ 3 面図」から新しい図面を作りました");

    const machines = await page.evaluate(() => window.__cadDev!.machines());
    expect(machines).toHaveLength(1);
    expect(Object.keys(machines[0].views).sort()).toEqual(["front", "side", "top"]);
    const inserts = await page.evaluate(() => window.__cadDev!.inserts());
    expect(inserts).toHaveLength(3);
    expect(inserts.filter((insert) => insert.attributes.L === "3000")).toHaveLength(2);
    expect(inserts.filter((insert) => insert.attributes.W === "600")).toHaveLength(2);
    const layouts = await page.evaluate(() => window.__cadDev!.layouts());
    expect(layouts).toHaveLength(1);
    expect(layouts[0]).toMatchObject({ paper: "A3", orientation: "landscape", frame: { binding: true } });
    expect(layouts[0].titleBlock).not.toBeNull();
    expect(layouts[0].viewports).toHaveLength(1);
    // 作った直後は、Undo するものが無い
    expect((await page.evaluate(() => window.__cadDev!.history())).canUndo).toBe(false);
  });

  test("the TEMPLATE command opens the panel on a drawing; the factory template has the factory layers and no entities", async ({ page }) => {
    await startNew(page);
    await typeCommand(page, "template");
    await expect(panel(page)).toBeVisible();
    await page.getByTestId("template-create-factory").click();
    await expect(log(page)).toContainText("テンプレート「工場レイアウト」から新しい図面を作りました");
    await expect(panel(page)).toBeHidden();
    const tables = await page.evaluate(() => window.__cadDev!.tables());
    expect(tables.layers).toEqual(["0", "建屋", "通り芯", "設備", "コンベヤ", "配管", "寸法", "文字"]);
    expect(await page.evaluate(() => window.__cadDev!.entityCount())).toBe(0);
    const layouts = await page.evaluate(() => window.__cadDev!.layouts());
    expect(layouts[0]).toMatchObject({ paper: "A1" });
  });

  test("TEMPLATESAVE registers the layers, layouts and title block without any entity; creating from it gives an empty drawing", async ({ page }) => {
    await openPanelFromStart(page);
    await page.getByTestId("template-create-conveyor3view").click();
    await ready(page);
    // 図形を足す(登録のあとに、テンプレートへ入っていないことを確かめるため)
    await page.evaluate(() => window.__cadDev!.addLine(0, 0, 1000, 0));
    expect(await page.evaluate(() => window.__cadDev!.entityCount())).toBeGreaterThan(3);

    await typeCommand(page, "templatesave");
    await expect(log(page)).toContainText("テンプレートの名前を入力してください");
    await typeCommand(page, "自社 A3");
    await expect(log(page)).toContainText("テンプレート「自社 A3」を登録しました(図形・案件情報は入れていません)");

    // 内蔵の名前は使えない
    await typeCommand(page, "templatesave");
    await typeCommand(page, "空白");
    await expect(log(page)).toContainText("内蔵のテンプレートの名前なので使えません");

    await typeCommand(page, "templates");
    await expect(page.getByTestId("template-user-自社 A3")).toBeVisible();
    // 未保存の変更があるので、作る前に確認が出る(やめると、図面は変わらない)
    page.once("dialog", (dialog) => void dialog.dismiss());
    await page.getByTestId("template-create-user-自社 A3").click();
    expect(await page.evaluate(() => window.__cadDev!.entityCount())).toBeGreaterThan(3);
    await expect(panel(page)).toBeVisible();
    // 承知すると、作られる
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByTestId("template-create-user-自社 A3").click();
    await expect(log(page)).toContainText("テンプレート「自社 A3」から新しい図面を作りました");
    await ready(page);
    expect(await page.evaluate(() => window.__cadDev!.entityCount())).toBe(0);
    expect(await page.evaluate(() => window.__cadDev!.machines())).toHaveLength(0);
    const layouts = await page.evaluate(() => window.__cadDev!.layouts());
    expect(layouts).toHaveLength(1);
    expect(layouts[0]).toMatchObject({ paper: "A3", frame: { binding: true } });
    expect(layouts[0].titleBlock).not.toBeNull();
  });

  test("a registered template survives a reload; rename and delete work", async ({ page }) => {
    await startNew(page);
    await typeCommand(page, "templatesave");
    await typeCommand(page, "メモ用");
    await expect(log(page)).toContainText("テンプレート「メモ用」を登録しました");
    await page.reload();
    await page.getByTestId("start-templates").click();
    await expect(page.getByTestId("template-user-メモ用")).toBeVisible();

    await page.getByTestId("template-rename-メモ用").click();
    await page.getByTestId("template-rename-input").fill("メモ用2");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("template-result")).toContainText("テンプレート「メモ用」を「メモ用2」に変えました");
    await expect(page.getByTestId("template-user-メモ用2")).toBeVisible();
    await expect(page.getByTestId("template-user-メモ用")).toHaveCount(0);

    // 内蔵の名前への変更は断る
    await page.getByTestId("template-rename-メモ用2").click();
    await page.getByTestId("template-rename-input").fill("空白");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("template-result")).toContainText("内蔵のテンプレートの名前なので使えません");
    await expect(page.getByTestId("template-user-メモ用2")).toBeVisible();

    // 削除は、確認してから
    await page.getByTestId("template-delete-メモ用2").click();
    await expect(page.getByTestId("template-delete-confirm-メモ用2")).toBeVisible();
    await page.getByTestId("template-delete-confirm-メモ用2").click();
    await expect(page.getByTestId("template-result")).toContainText("テンプレート「メモ用2」を削除しました");
    await expect(page.getByTestId("template-user-メモ用2")).toHaveCount(0);
    await page.reload();
    await page.getByTestId("start-templates").click();
    await expect(page.getByTestId("template-user-メモ用2")).toHaveCount(0);
  });

  test("export to a .cadtmpl file, delete, import it back, and create a drawing straight from the file", async ({ page }, testInfo) => {
    await startNew(page);
    await typeCommand(page, "templatesave");
    await typeCommand(page, "持ち出し");
    await expect(log(page)).toContainText("テンプレート「持ち出し」を登録しました");
    await typeCommand(page, "templates");

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("template-export-持ち出し").click()]);
    expect(download.suggestedFilename()).toBe("持ち出し.cadtmpl");
    const file = testInfo.outputPath("持ち出し.cadtmpl");
    await download.saveAs(file);

    await page.getByTestId("template-delete-持ち出し").click();
    await page.getByTestId("template-delete-confirm-持ち出し").click();
    await expect(page.getByTestId("template-user-持ち出し")).toHaveCount(0);

    await page.getByTestId("template-import-file-input").setInputFiles(file);
    await expect(page.getByTestId("template-result")).toContainText("テンプレート「持ち出し」を登録しました");
    await expect(page.getByTestId("template-user-持ち出し")).toBeVisible();

    // ファイルから、直接作る
    await page.getByTestId("template-create-file-input").setInputFiles(file);
    await expect(log(page)).toContainText("テンプレート「持ち出し」から新しい図面を作りました");
  });

  test("a file that is not a template is refused with a message, and nothing is registered", async ({ page }, testInfo) => {
    await openPanelFromStart(page);
    const broken = testInfo.outputPath("壊れた.cadtmpl");
    const fs = await import("node:fs");
    fs.writeFileSync(broken, Buffer.from("これはテンプレートではありません"));
    await page.getByTestId("template-import-file-input").setInputFiles(broken);
    await expect(page.getByTestId("template-result")).toContainText("ファイルを読めませんでした");
    await expect(page.getByTestId("template-user-壊れた")).toHaveCount(0);
  });

  test("Escape closes the panel", async ({ page }) => {
    await openPanelFromStart(page);
    await panel(page).focus();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toBeHidden();
  });
});
