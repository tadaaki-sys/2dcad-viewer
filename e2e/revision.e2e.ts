// 改訂(Phase 32。要件 83)の E2E テスト。
//  - REVISION の画面: 次の記号・今日の日付・設計者が最初から入る。足すと、案件情報の「改訂」(表題欄)も変わる。直す・消す・重なる記号は断る
//  - どの操作も Undo の 1 段階
//  - レイアウトのパネルで改訂表を置く(表題欄の上)。行は改訂から作る。はみ出すと知らせる
//  - PDF に改訂表が入る。保存 → 開き直す で同じ
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { unzlibSync } from "fflate";
import { fakeFs, installFakeFileSystem } from "./helpers";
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
const layouts = (page: Page) => page.evaluate(() => window.__cadDev!.layouts());
const revisions = (page: Page) => page.evaluate(() => window.__cadDev!.revisions());
const projectInfo = (page: Page) => page.evaluate(() => window.__cadDev!.projectInfo());
const setNextSaveName = (page: Page, name: string) => page.evaluate((n) => ((window as unknown as Record<string, unknown>).__nextSaveName = n), name);
const clearNextSaveName = (page: Page) => page.evaluate(() => delete (window as unknown as Record<string, unknown>).__nextSaveName);

/** レイアウトの画面の、白に近い画素の数(改訂表・表題欄の線と文字) */
const whitePixels = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="layout-canvas-element"]') as HTMLCanvasElement;
    const data = (canvas.getContext("2d") as CanvasRenderingContext2D).getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 230 && data[i + 1] > 230 && data[i + 2] > 230) count++;
    return count;
  });

/** PDF のページの中身(Flate を戻した描く命令) */
function firstPage(bytes: Uint8Array): string {
  const text = Buffer.from(bytes).toString("latin1");
  const id = Number(/<< \/Type \/Page [^]*?\/Contents (\d+) 0 R >>/.exec(text)?.[1]);
  const at = text.indexOf(`\n${id} 0 obj\n`);
  const streamAt = text.indexOf("stream\n", at) + 7;
  const length = Number(/\/Length (\d+)/.exec(text.slice(at, streamAt))?.[1]);
  return Buffer.from(unzlibSync(bytes.subarray(streamAt, streamAt + length))).toString("utf8");
}

test.describe("revisions (Phase 32)", () => {
  test.beforeEach(async ({ page }) => {
    await installFakeFileSystem(page);
    page.on("dialog", (d) => void d.accept());
  });

  test("REVISION adds, edits, deletes with undo; the project revision follows; the revision table on a layout, in the PDF, and after save and reopen", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("start-new").click();
    await expect(page.locator(".status-bar")).toContainText("新規図面", { timeout: 30_000 });
    await ready(page);
    await page.evaluate(() => window.__cadDev!.addLine(0, 0, 4000, 3000));

    // 設計者・図番(PDF の名前に使う)
    await typeCommand(page, "projinfo");
    await page.getByTestId("projinfo-designer").fill("山田");
    await page.getByTestId("projinfo-drawingNumber").fill("K-001");
    await page.getByTestId("projinfo-save").click();
    await expect(page.getByTestId("project-info-dialog")).toBeHidden();

    // 改訂の画面: 最初の値
    await typeCommand(page, "revision");
    const dialog = page.getByTestId("revision-dialog");
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("revision-empty")).toBeVisible();
    await expect(page.getByTestId("revision-new-number")).toHaveValue("A");
    await expect(page.getByTestId("revision-new-designer")).toHaveValue("山田");
    await expect(page.getByTestId("revision-new-date")).toHaveValue(/^\d{4}\/\d{2}\/\d{2}$/);
    await page.getByTestId("revision-new-description").fill("初版");
    await page.getByTestId("revision-add").click();
    await expect(page.getByTestId("revision-result")).toHaveText("改訂「A」を足しました。案件情報の改訂を「A」にしました");
    expect((await projectInfo(page)).revision).toBe("A");
    // 足す欄は、次の記号になる
    await expect(page.getByTestId("revision-new-number")).toHaveValue("B");
    await expect(page.getByTestId("revision-new-description")).toHaveValue("");
    await page.getByTestId("revision-new-description").fill("コンベヤ延長");
    await page.getByTestId("revision-add").click();
    await expect(page.getByTestId("revision-result")).toContainText("案件情報の改訂を「A」から「B」にしました");
    expect((await revisions(page)).map((revision) => revision.number)).toEqual(["A", "B"]);

    // 直す(Enter で確定)。重なる記号は断る
    await page.getByTestId("revision-0-description").fill("初版発行");
    await page.getByTestId("revision-0-description").press("Enter");
    await expect(page.getByTestId("revision-result")).toHaveText("改訂「A」の内容を変更しました");
    await page.getByTestId("revision-new-number").fill("a");
    await page.getByTestId("revision-add").click();
    await expect(page.getByTestId("revision-result")).toContainText("すでに使われています");
    expect(await revisions(page)).toHaveLength(2);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // Undo の 1 段階ずつ
    await press(page, "Control+z");
    expect((await revisions(page))[0].description).toBe("初版");
    await press(page, "Control+z");
    expect((await revisions(page)).map((revision) => revision.number)).toEqual(["A"]);
    expect((await projectInfo(page)).revision).toBe("A");
    await press(page, "Control+y");
    await press(page, "Control+y");
    expect((await revisions(page)).map((revision) => revision.description)).toEqual(["初版発行", "コンベヤ延長"]);
    expect((await projectInfo(page)).revision).toBe("B");

    // レイアウト: 改訂表(表題欄が無ければ図枠の右下)→ 表題欄を置いて、その上へ
    await page.getByTestId("layout-tab-add").click();
    await expect(page.getByTestId("layout-tab-レイアウト1")).toHaveAttribute("aria-selected", "true");
    const empty = await whitePixels(page);
    await page.getByTestId("revision-table-toggle").check();
    await expect(page.getByTestId("viewport-result")).toContainText("改訂表を置きました(改訂 2 件)");
    let [layout] = await layouts(page);
    expect(layout.revisionTable).toMatchObject({ x: 410, y: 10, scale: 1 });
    expect(layout.revisionTable?.texts).toEqual(["記号", "A", "B", "日付", expect.any(String), expect.any(String), "内容", "初版発行", "コンベヤ延長", "設計者", "山田", "山田"]);
    await expect.poll(() => whitePixels(page)).toBeGreaterThan(empty + 500);
    await page.getByTestId("title-block-select").selectOption("S:");
    await page.getByTestId("revision-table-reset").click();
    [layout] = await layouts(page);
    expect(layout.revisionTable).toMatchObject({ x: 410, y: 50 });
    expect(layout.titleBlockValues?.REV).toBe("B");

    // はみ出し・不正な倍率
    await page.getByTestId("revision-table-x").fill("100");
    await page.getByTestId("revision-table-x").press("Enter");
    await expect(page.getByTestId("revision-table-overflow")).toBeVisible();
    await page.getByTestId("revision-table-reset").click();
    await expect(page.getByTestId("revision-table-overflow")).toBeHidden();
    await page.getByTestId("revision-table-scale").fill("abc");
    await page.getByTestId("revision-table-scale").press("Enter");
    await expect(page.getByTestId("viewport-result")).toContainText("倍率は数で入力してください");
    await expect(page.getByTestId("revision-table-scale")).toHaveValue("1");

    // パネルから改訂の画面を開き、最新を消す → 表と表題欄が変わる(Undo で戻る)
    await page.getByTestId("open-revisions").click();
    await expect(dialog).toBeVisible();
    await page.getByTestId("revision-1-delete").click();
    await expect(page.getByTestId("revision-result")).toHaveText("改訂「B」を消しました。案件情報の改訂を「B」から「A」にしました");
    await page.getByTestId("revision-close").click();
    [layout] = await layouts(page);
    expect(layout.revisionTable?.texts).not.toContain("B");
    expect(layout.titleBlockValues?.REV).toBe("A");
    await press(page, "Control+z");
    [layout] = await layouts(page);
    expect(layout.revisionTable?.texts).toContain("B");
    expect(layout.titleBlockValues?.REV).toBe("B");

    // PDF に、改訂表の外形(右下 410,50。改訂 2 件で高さ 21mm)が入る
    await clearNextSaveName(page);
    await press(page, "Control+p");
    await page.getByTestId("pdf-export-run").click();
    await expect(log(page)).toContainText("PDF に書き出しました: K-001.pdf", { timeout: 30_000 });
    const content = firstPage(new Uint8Array((await fakeFs(page)).files["K-001.pdf"]));
    expect(content).toMatch(/230 50 m\s+410 50 l/);
    expect(content).toMatch(/410 71 m\s+230 71 l/);

    // 保存 → 閉じる → 開き直す
    const before = { revisions: await revisions(page), info: await projectInfo(page), layouts: await layouts(page) };
    await setNextSaveName(page, "revision.cadproj");
    await typeCommand(page, "qsave");
    await expect(log(page)).toContainText("保存しました: revision.cadproj", { timeout: 30_000 });
    await typeCommand(page, "close");
    await expect(page.getByTestId("start-new")).toBeVisible();
    await page.evaluate(() => ((window as unknown as Record<string, unknown>).__nextOpenName = "revision.cadproj"));
    await page.getByRole("button", { name: "ファイルを選択" }).click();
    await expect(page.locator(".status-bar")).toContainText("revision.cadproj", { timeout: 30_000 });
    await ready(page);
    expect(await revisions(page)).toEqual(before.revisions);
    expect(await projectInfo(page)).toEqual(before.info);
    expect(await layouts(page)).toEqual(before.layouts);
  });
});
