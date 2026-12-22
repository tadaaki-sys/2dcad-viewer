// レイアウト(Phase 24。要件 51〜54)の E2E テスト。
//  - ステータスバーの左端のタブ: モデル / レイアウト / ＋。＋ で A3 横・モデル全体が入るビューポート1つのレイアウトができる
//  - レイアウトのタブでは、作図・編集のコマンドを断る(理由を出す)。MVIEW・VPSCALE・VPLOCK・PAGESETUP は使える
//  - ビューポートのレイヤーの非表示、ロック中の尺度の変更の拒否、中の操作(ホイール)が Undo の1段階になること
//  - 保存 → 閉じる → 開き直す で、レイアウトが同じになる。レイアウトの名前変更・複写・削除(Undo で戻る)。DXF 書き出しの注意
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fakeFs, installFakeFileSystem } from "./helpers";
// window.__cadDev の型を取り込む(読み込むだけで、実行はしない)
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
const history = (page: Page) => page.evaluate(() => window.__cadDev!.history());

/** レイアウトの画面の、色の付いた(黒・灰色でない)画素の数 */
const coloredPixels = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="layout-canvas-element"]') as HTMLCanvasElement;
    const data = (canvas.getContext("2d") as CanvasRenderingContext2D).getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const max = Math.max(data[i], data[i + 1], data[i + 2]);
      const min = Math.min(data[i], data[i + 1], data[i + 2]);
      if (max - min > 80) count++;
    }
    return count;
  });

async function newDrawingWithLines(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByTestId("start-new").click();
  await expect(page.locator(".status-bar")).toContainText("新規図面", { timeout: 30_000 });
  await ready(page);
  // レイヤー A を作る(図形は無い)。線は 0 レイヤーに(マゼンタ)
  await typeCommand(page, "layer");
  await page.getByTestId("layer-new-name").fill("A");
  await page.getByTestId("layer-new").click();
  await expect(page.getByTestId("layer-row-A")).toBeVisible();
  await page.getByTestId("layer-manager-close").click();
  await page.evaluate(() => {
    const d = window.__cadDev!;
    for (let i = 0; i < 5; i++) d.addLine(i * 1000, 0, i * 1000 + 800, 2000);
    d.addLine(0, 0, 5000, 3000);
  });
}

/** レイアウトの画面の中心(ビューポート1の中) */
async function layoutCenter(page: Page): Promise<{ x: number; y: number }> {
  const box = await page.getByTestId("layout-canvas-element").boundingBox();
  if (!box) throw new Error("レイアウトの画面がありません");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test.describe("layouts (Phase 24)", () => {
  test.beforeEach(async ({ page }) => {
    await installFakeFileSystem(page);
  });

  test("＋ makes an A3 layout with a fitted viewport; commands in a layout tab; viewport scale, lock, layers, wheel and undo; save and reopen", async ({ page }) => {
    await newDrawingWithLines(page);
    await expect(page.getByTestId("layout-tab-model")).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("layout-tab-add").click();
    await expect(log(page)).toContainText("レイアウト「レイアウト1」を作りました(A3 横。ビューポートの尺度 1:20)");
    await expect(page.getByTestId("layout-tab-レイアウト1")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("layout-canvas")).toBeVisible();
    await expect(page.getByTestId("viewport-panel")).toContainText("420 × 297 mm");
    expect(await layouts(page)).toEqual([
      { name: "レイアウト1", paper: "A3", orientation: "landscape", viewports: [{ id: "1", cx: 210, cy: 148.5, width: 400, height: 277, vx: 2500, vy: 1500, scale: 20, locked: false, hiddenLayers: [] }],
        printStyle: null,
        // 図枠・表題欄(Phase 26)・改訂表(Phase 32)は無い
        frame: null,
        titleBlock: null,
        sheetInfo: {},
        titleBlockValues: null,
        revisionTable: null,
      },
    ]);
    const shown = await coloredPixels(page);
    expect(shown).toBeGreaterThan(50);

    // 作図・編集のコマンドは、理由を出して断る(図形は増えない)
    await typeCommand(page, "line");
    await expect(log(page)).toContainText("LINE は、レイアウトのタブでは使えません");
    expect(await page.evaluate(() => window.__cadDev!.entityCount())).toBe(6);

    // MVIEW: 用紙の座標で2点 → ビューポート2(選ばれる) → VPSCALE 1:50
    await typeCommand(page, "mv");
    await typeCommand(page, "300,180");
    await typeCommand(page, "400,280");
    await expect(log(page)).toContainText("ビューポート 2 を置きました(尺度 1:100・100 × 100 mm)");
    await typeCommand(page, "vpscale");
    await typeCommand(page, "1:50");
    await expect(log(page)).toContainText("ビューポート 2 の尺度を 1:50 に変更しました");
    await expect(page.getByTestId("viewport-row-2")).toContainText("1:50");

    // ロック(パネル) → 尺度は変えられない
    await page.getByTestId("viewport-lock").check();
    await expect(log(page)).toContainText("ビューポート 2 をロックしました");
    await typeCommand(page, "vpscale");
    await expect(log(page)).toContainText("ビューポート 2 はロックされています");
    await expect(page.getByTestId("viewport-scale-select")).toBeDisabled();

    // ビューポート1で、レイヤー 0 を非表示にすると、そこの線が消える(ビューポート2には残る)
    await page.getByTestId("viewport-row-1").click();
    await expect(page.getByTestId("viewport-detail")).toContainText("ビューポート 1");
    const beforeHide = await coloredPixels(page);
    await page.getByTestId("viewport-layer-0").uncheck();
    await expect(log(page)).toContainText("ビューポート 1 でレイヤー「0」を非表示にしました");
    await expect.poll(() => coloredPixels(page)).toBeLessThan(beforeHide - 500);
    expect((await layouts(page))[0].viewports[0].hiddenLayers).toEqual(["0"]);
    await page.getByTestId("viewport-layer-0").check();

    // ビューポート1の中を操作: ダブルクリック → ホイール → 少し待つと、Undo の1段階になる
    const center = await layoutCenter(page);
    await page.mouse.dblclick(center.x - 100, center.y);
    await expect(page.getByTestId("viewport-active-banner")).toContainText("ビューポート 1 の中を操作中");
    await page.mouse.move(center.x - 100, center.y);
    await page.mouse.wheel(0, -300);
    await expect.poll(async () => (await history(page)).nextUndoLabel, { timeout: 5_000 }).toBe("ビューポート 1 の表示を変更");
    const zoomed = (await layouts(page))[0].viewports[0].scale;
    expect(zoomed).toBeLessThan(20);
    await press(page, "Escape");
    await expect(page.getByTestId("viewport-active-banner")).toHaveCount(0);
    await press(page, "Control+z");
    expect((await layouts(page))[0].viewports[0].scale).toBe(20);

    // 保存 → 閉じる → 開き直す: レイアウトが同じ
    const before = await layouts(page);
    await page.evaluate(() => ((window as unknown as Record<string, unknown>).__nextSaveName = "layout.cadproj"));
    await press(page, "Control+s");
    await expect(log(page)).toContainText("保存しました: layout.cadproj", { timeout: 30_000 });
    expect((await fakeFs(page)).files["layout.cadproj"].slice(0, 2)).toEqual([0x50, 0x4b]);
    await typeCommand(page, "close");
    await expect(page.getByTestId("start-new")).toBeVisible();
    await page.evaluate(() => ((window as unknown as Record<string, unknown>).__nextOpenName = "layout.cadproj"));
    await page.getByRole("button", { name: "ファイルを選択" }).click();
    await expect(page.locator(".status-bar")).toContainText("layout.cadproj", { timeout: 30_000 });
    await ready(page);
    expect(await layouts(page)).toEqual(before);
    // 開いた直後は、モデルのタブ
    await expect(page.getByTestId("layout-tab-model")).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("layout-tab-レイアウト1").click();
    await expect(page.getByTestId("viewport-panel")).toBeVisible();
    await expect.poll(() => coloredPixels(page)).toBeGreaterThan(50);
  });

  test("a locked viewport cannot be entered; rename, copy, delete (undo brings it back); page setup; DXF export warns about layouts", async ({ page }) => {
    await newDrawingWithLines(page);
    await typeCommand(page, "layout");
    await typeCommand(page, "n");
    await typeCommand(page, "平面図");
    await expect(page.getByTestId("layout-tab-平面図")).toHaveAttribute("aria-selected", "true");

    // ロック中は、中に入れない
    await typeCommand(page, "vplock");
    await typeCommand(page, "");
    await expect(log(page)).toContainText("ビューポート 1 をロックしました");
    const center = await layoutCenter(page);
    await page.mouse.dblclick(center.x, center.y);
    await expect(log(page)).toContainText("ビューポート 1 はロックされています");
    await expect(page.getByTestId("viewport-active-banner")).toHaveCount(0);

    // 用紙の設定(パネル)
    await page.getByTestId("layout-paper").selectOption("A4");
    await expect(log(page)).toContainText("用紙を A4 横 にしました");
    await expect(log(page)).toContainText("はみ出しています");
    await typeCommand(page, "pagesetup");
    await typeCommand(page, "A1");
    await typeCommand(page, "p");
    expect((await layouts(page))[0]).toMatchObject({ paper: "A1", orientation: "portrait" });

    // 一覧のパネル: 名前変更・複写・削除
    await page.getByTestId("layout-tab-平面図").dblclick();
    await expect(page.getByTestId("layout-panel")).toBeVisible();
    await page.getByTestId("layout-rename-平面図").click();
    await page.getByTestId("layout-rename-input-平面図").fill("1階");
    await page.getByTestId("layout-rename-input-平面図").press("Enter");
    await expect(page.getByTestId("layout-tab-1階")).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("layout-copy-1階").click();
    await expect(page.getByTestId("layout-tab-1階 (2)")).toBeVisible();
    await page.getByTestId("layout-delete-1階").click();
    await expect(page.getByTestId("layout-tab-1階")).toHaveCount(0);
    // 表示中のレイアウトを消したので、モデルのタブ
    await expect(page.getByTestId("layout-tab-model")).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("layout-panel-close").click();
    await press(page, "Control+z");
    await expect(page.getByTestId("layout-tab-1階")).toBeVisible();
    expect((await layouts(page)).map((layout) => layout.name)).toEqual(["1階", "1階 (2)"]);
    // 元に戻っても、ひとりでにそのタブには移らない(モデルのタブのまま。Codex レビュー)
    await expect(page.getByTestId("layout-tab-model")).toHaveAttribute("aria-selected", "true");

    // レイヤーの名前を変えると、ビューポートの表示しないレイヤーも付け替わる
    await page.getByTestId("layout-tab-1階").click();
    await page.getByTestId("viewport-row-1").click();
    await page.getByTestId("viewport-layer-A").uncheck();
    // LAYER は、レイアウトのタブでは使えない(モデルのタブで行う)
    await typeCommand(page, "layer");
    await expect(log(page)).toContainText("LAYER は、レイアウトのタブでは使えません");
    await page.getByTestId("layout-tab-model").click();
    await typeCommand(page, "layer");
    await page.getByTestId("layer-rename-A").click();
    await page.getByTestId("layer-rename-input-A").fill("壁");
    await page.getByTestId("layer-rename-input-A").press("Enter");
    await page.getByTestId("layer-manager-close").click();
    await expect.poll(async () => (await layouts(page))[0].viewports[0].hiddenLayers).toEqual(["壁"]);

    // DXF の書き出しは、モデルだけ(レイアウトは書き出さない、と知らせる)
    await typeCommand(page, "dxfout");
    await expect(page.getByTestId("dxf-export-warnings")).toContainText("レイアウトは書き出しません(レイアウト 2 個");
  });

  test("a wheel run is put in before a panel edit (undo order); choosing another viewport leaves the inside; ＋ ends a model command (Codex review)", async ({ page }) => {
    await newDrawingWithLines(page);
    // モデルのタブで LINE を始めてから ＋ を押すと、LINE は終わる(用紙の点を、モデルの点として受け取らない)
    await typeCommand(page, "line");
    await page.getByTestId("layout-tab-add").click();
    await expect(page.getByTestId("layout-tab-レイアウト1")).toHaveAttribute("aria-selected", "true");
    await typeCommand(page, "100,100");
    await typeCommand(page, "200,150");
    expect(await page.evaluate(() => window.__cadDev!.entityCount())).toBe(6);

    await typeCommand(page, "mv");
    await typeCommand(page, "300,180");
    await typeCommand(page, "400,280");
    await expect(log(page)).toContainText("ビューポート 2 を置きました");

    // ビューポート1の中でホイール → すぐに(0.4 秒より前に)パネルでレイヤーを隠す → ホイールの分が先に入り、別の段階になる
    const center = await layoutCenter(page);
    await page.getByTestId("viewport-row-1").click();
    await page.mouse.dblclick(center.x - 150, center.y);
    await expect(page.getByTestId("viewport-active-banner")).toContainText("ビューポート 1 の中を操作中");
    await page.mouse.move(center.x - 150, center.y);
    await page.mouse.wheel(0, -300);
    await page.getByTestId("viewport-layer-A").uncheck();
    await expect(log(page)).toContainText("ビューポート 1 でレイヤー「A」を非表示にしました");
    const zoomed = (await layouts(page))[0].viewports[0];
    expect(zoomed.scale).toBeLessThan(20);
    expect(zoomed.hiddenLayers).toEqual(["A"]);
    expect((await history(page)).nextUndoLabel).toBe("ビューポート 1 でレイヤー「A」を非表示に");
    await press(page, "Control+z");
    expect((await layouts(page))[0].viewports[0]).toMatchObject({ scale: zoomed.scale, hiddenLayers: [] });
    expect((await history(page)).nextUndoLabel).toBe("ビューポート 1 の表示を変更");
    await press(page, "Control+z");
    expect((await layouts(page))[0].viewports[0].scale).toBe(20);

    // 中を操作している間に、別のビューポートを選ぶと、中の操作は終わる
    await page.mouse.dblclick(center.x - 150, center.y);
    await expect(page.getByTestId("viewport-active-banner")).toBeVisible();
    await page.getByTestId("viewport-row-2").click();
    await expect(page.getByTestId("viewport-active-banner")).toHaveCount(0);
  });
});
