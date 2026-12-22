// 図面差分(Phase 33。要件 84)の E2E テスト。
//  - DXF を開いて編集し、元の DXF と比べる(DIFF)。追加・削除・移動の件数、一覧、図面の上の色(緑・橙・赤)
//  - 種類で絞り込むと、一覧と印が減る。行のクリックで、今の図面の図形を選ぶ
//  - 比べたあとに図面を変えると、印を消して、比べ直しを促す。比べ直すと、新しい差分になる
//  - 保存したプロジェクトと比べる(ID で対応する)。閉じると、印も消える
//  - 500 件を超える一覧は「さらに表示」で続きを出せる。非表示のレイヤーにある、削除した図形の破線は描かない
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { circle, dxfDocument, line } from "../src/regression/fixtures";
import { calibrate, fakeFs, hasHueNear, installFakeFileSystem, openDrawing, propertyPanel } from "./helpers";
import type {} from "../src/devHooks";

const log = (page: Page) => page.getByTestId("command-line-log");
const input = (page: Page) => page.getByTestId("command-line-input");
async function typeCommand(page: Page, text: string): Promise<void> {
  await input(page).focus();
  await input(page).fill(text);
  await page.keyboard.press("Enter");
}
const ready = (page: Page) => page.waitForFunction(() => window.__cadDev?.ready() === true, undefined, { timeout: 30_000 });
const diff = (page: Page) => page.evaluate(() => window.__cadDev!.diff());
const setNextSaveName = (page: Page, name: string) => page.evaluate((n) => ((window as unknown as Record<string, unknown>).__nextSaveName = n), name);

/** 元の図面(rev A): 線 3 本と円 1 つ */
const revA = (): string => dxfDocument({ layers: [{ name: "0", color: 7 }, { name: "W", color: 7 }], entities: [line("W", 0, 0, 100, 0), line("W", 0, 50, 100, 50), circle("W", 50, 100, 10), line("W", 200, 0, 250, 0)] });

/** DIFF で、比べる相手のファイルを選び、結果が出るまで待つ */
async function compareWith(page: Page, name: string, buffer: Buffer): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await typeCommand(page, "diff");
  await (await chooser).setFiles({ name, mimeType: "application/octet-stream", buffer });
  await expect(log(page)).toContainText(`図面差分(相手: ${name})`, { timeout: 30_000 });
}

test.describe("drawing difference (Phase 33)", () => {
  test.beforeEach(async ({ page }) => {
    await installFakeFileSystem(page);
    page.on("dialog", (d) => void d.accept());
  });

  test("DIFF lists added, deleted and moved entities, colors them, filters, selects on click, goes stale after an edit, and compares with a saved project", async ({ page }) => {
    await openDrawing(page, "rev-b.dxf", revA());
    await ready(page);
    const ids = await page.evaluate(() => window.__cadDev!.entityOrder());
    expect(ids).toHaveLength(4);
    const [, lineB, , lineD] = ids;

    // rev B: 線 B を上へ 20 動かし、線 D を消し、線を 1 本足す
    const added = await page.evaluate(
      ([b, d]) => {
        const dev = window.__cadDev!;
        dev.moveLine(b, 0, 70, 100, 70);
        dev.removeEntity(d);
        return dev.addLine(0, -40, 60, -40);
      },
      [lineB, lineD],
    );

    await compareWith(page, "rev-a.dxf", Buffer.from(revA(), "utf8"));
    await expect(log(page)).toContainText("図面差分(相手: rev-a.dxf): 追加 1・削除 1・移動 1(変わらない図形 2)");
    await expect(page.getByTestId("diff-panel")).toBeVisible();
    await expect(page.getByTestId("diff-panel")).toContainText("比べる相手: rev-a.dxf・DXF");
    let state = await diff(page);
    expect(state?.matchedById).toBe(true);
    expect(state?.items.map((item) => [item.kinds, item.currentId, item.otherId, item.details])).toEqual([
      [["added"], added, null, []],
      [["deleted"], null, lineD, []],
      [["moved"], lineB, lineB, ["移動 X0 Y+20"]],
    ]);
    expect(state?.marks).toEqual({ colored: 2, ghosts: 2 });
    await expect(page.getByTestId("diff-row-count")).toHaveText("3 件");
    await expect(page.getByTestId("diff-count-added")).toHaveText("1");

    // 図面の上の色: 足した線は緑、動かした線は橙、消した線は赤(薄い破線)。座標を読むため、パネルを一時的に見えなくして、全体を表示する
    await page.screenshot({ path: test.info().outputPath("diff.png") });
    await page.getByTestId("diff-panel").evaluate((element) => ((element as HTMLElement).style.visibility = "hidden"));
    await typeCommand(page, "fit");
    const map = await calibrate(page);
    await page.screenshot({ path: test.info().outputPath("diff-fit.png") });
    expect(await hasHueNear(page, map.toPage({ x: 30, y: -40 }), [58, 212, 107])).toBe(true);
    expect(await hasHueNear(page, map.toPage({ x: 50, y: 70 }), [255, 159, 26])).toBe(true);
    let redFound = false;
    for (const x of [205, 210, 215, 220, 225, 230, 235, 240, 245]) redFound ||= await hasHueNear(page, map.toPage({ x, y: 0 }), [255, 82, 82]);
    expect(redFound).toBe(true);
    await page.getByTestId("diff-panel").evaluate((element) => ((element as HTMLElement).style.visibility = ""));

    // 種類で絞り込む: 追加を外すと、一覧と印が減る
    await page.getByTestId("diff-kind-added").locator("input").uncheck();
    await expect(page.getByTestId("diff-row-count")).toHaveText("2 件");
    state = await diff(page);
    expect(state?.marks).toEqual({ colored: 1, ghosts: 2 });
    await page.getByTestId("diff-kind-added").locator("input").check();

    // 行のクリック: 動かした線を選ぶ(削除の行は、選択を外す)
    await page.getByTestId("diff-row-2").click();
    await expect(propertyPanel(page)).toContainText("Start X/Y0.0 mm, 70.0 mm");
    await page.getByTestId("diff-row-1").click();
    await expect(propertyPanel(page)).toContainText("選択なし");

    // 比べたあとに図面を変えると、印を消して、比べ直しを促す
    await page.evaluate(() => window.__cadDev!.addLine(300, 300, 320, 300));
    await expect(page.getByTestId("diff-stale")).toBeVisible();
    state = await diff(page);
    expect(state?.stale).toBe(true);
    expect(state?.marks).toBeNull();
    await page.getByTestId("diff-recompare").click();
    await expect(page.getByTestId("diff-stale")).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId("diff-count-added")).toHaveText("2");
    expect((await diff(page))?.marks).toEqual({ colored: 3, ghosts: 2 });

    // 保存したプロジェクトと比べる: 保存のあとに動かした線だけが、差分になる
    await setNextSaveName(page, "rev-b.cadproj");
    await typeCommand(page, "qsave");
    await expect.poll(async () => Object.keys((await fakeFs(page)).files)).toContain("rev-b.cadproj");
    const saved = Buffer.from((await fakeFs(page)).files["rev-b.cadproj"]);
    await page.evaluate((id) => window.__cadDev!.moveLine(id, 0, 10, 100, 10), ids[0]);
    await compareWith(page, "rev-b.cadproj", saved);
    await expect(page.getByTestId("diff-panel")).toContainText("比べる相手: rev-b.cadproj・プロジェクト");
    state = await diff(page);
    expect(state?.matchedById).toBe(true);
    expect(state?.items.map((item) => [item.kinds, item.currentId, item.details])).toEqual([[["moved"], ids[0], ["移動 X0 Y+10"]]]);
    expect(state?.stale).toBe(false);

    // 閉じると、印も消える
    await page.getByTestId("diff-close").click();
    await expect(page.getByTestId("diff-panel")).toHaveCount(0);
    expect(await diff(page)).toBeNull();
  });

  test("a long list is shown in steps, and deleted entities on a hidden layer are not drawn", async ({ page }) => {
    const layers = [{ name: "0", color: 7 }, { name: "W", color: 7 }];
    // 今の図面: 上下の 2 本(全体を表示したときに、線の並ぶ所が画面に入るように)
    const frame = [line("0", 100, -10, 140, -10), line("0", 100, 310, 140, 310)];
    await openDrawing(page, "rev-b.dxf", dxfDocument({ layers, entities: frame }));
    await ready(page);
    // 相手には、W のレイヤーに、短い線が 600 本ある(今の図面では、すべて削除)
    const many = Array.from({ length: 600 }, (_, k) => line("W", 100, k * 0.5, 140, k * 0.5));
    await compareWith(page, "rev-a.dxf", Buffer.from(dxfDocument({ layers, entities: [...frame, ...many] }), "utf8"));
    await expect(page.getByTestId("diff-count-deleted")).toHaveText("600");
    await expect(page.getByTestId("diff-row-count")).toContainText("600 件(画面には最初の 500 件)");
    await expect(page.getByTestId("diff-row-499")).toBeVisible();
    await expect(page.getByTestId("diff-row-500")).toHaveCount(0);
    await page.getByTestId("diff-more").click();
    await expect(page.getByTestId("diff-row-599")).toBeAttached();
    await expect(page.getByTestId("diff-more")).toHaveCount(0);
    await expect(page.getByTestId("diff-row-count")).toHaveText("600 件");

    // 削除した線は、赤の破線。W を非表示にすると、描かない
    await page.getByTestId("diff-panel").evaluate((element) => ((element as HTMLElement).style.visibility = "hidden"));
    await typeCommand(page, "fit");
    const map = await calibrate(page);
    const ghost = map.toPage({ x: 120, y: 150 });
    await expect.poll(() => hasHueNear(page, ghost, [255, 82, 82])).toBe(true);
    await page.locator(".layer-panel__item", { hasText: "W" }).locator('input[type="checkbox"]').uncheck();
    await expect.poll(() => hasHueNear(page, ghost, [255, 82, 82])).toBe(false);
  });

  test("a broken file is reported and no panel opens", async ({ page }) => {
    await openDrawing(page, "rev-b.dxf", revA());
    await ready(page);
    const chooser = page.waitForEvent("filechooser");
    await typeCommand(page, "diff");
    await (await chooser).setFiles({ name: "broken.cadproj", mimeType: "application/octet-stream", buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]) });
    await expect(log(page)).toContainText("図面差分: 比べられませんでした", { timeout: 30_000 });
    await expect(page.getByTestId("diff-panel")).toHaveCount(0);
  });
});
