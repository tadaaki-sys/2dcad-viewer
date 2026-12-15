// パラメトリックなブロック(Phase 27a。要件 42)の E2E テスト。
//  - CONVEYOR で標準コンベヤを置く(長さ・幅 → 尾端の中心 → 向き)。定義と参照の追加は Undo の 1 段階
//  - 置いたコンベヤを選び、プロパティ欄で L・W を変える(拡大縮小ではなく伸び縮み。属性 L・W も変わる)。Undo・Redo
//  - 範囲の外の値は断られ、欄は元の値に戻る
//  - DXF の書き出しの画面に、パラメータは保たれない知らせが出る
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { calibrate, propertyPanel } from "./helpers";
import type { Mapping } from "./helpers";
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
async function click(page: Page, mapping: Mapping, x: number, y: number): Promise<void> {
  const p = mapping.toPage({ x, y });
  await page.mouse.click(p.x, p.y);
}
const ready = (page: Page) => page.waitForFunction(() => window.__cadDev?.ready() === true, undefined, { timeout: 30_000 });
const inserts = (page: Page) => page.evaluate(() => window.__cadDev!.inserts());
const history = (page: Page) => page.evaluate(() => window.__cadDev!.history());

test.describe("parametric conveyor (Phase 27a)", () => {
  test("CONVEYOR places a standard conveyor; the property panel stretches it by L・W as one Undo step; DXF export warns", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("start-new").click();
    await expect(page.locator(".status-bar")).toContainText("新規図面", { timeout: 30_000 });
    await ready(page);

    // 長さ 5000・幅 Enter(600)・尾端の中心 (0,0)・向き Enter(0度)
    await typeCommand(page, "conveyor");
    await expect(log(page)).toContainText("長さ L を入力してください");
    await typeCommand(page, "5000");
    await typeCommand(page, "");
    await typeCommand(page, "0,0");
    await typeCommand(page, "");
    await expect(log(page)).toContainText("コンベヤ(L=5000・W=600)を置きました。ブロック「コンベヤ_標準」を図面に足しました");
    let [placed] = await inserts(page);
    expect(placed).toMatchObject({ block: "コンベヤ_標準", parametric: true, parameters: { L: 5000 }, attributes: { L: "5000", W: "600" } });
    expect(placed.bounds![0]).toBeCloseTo(0, 6);
    expect(placed.bounds![2]).toBeCloseTo(5000, 6);
    expect((await history(page)).nextUndoLabel).toBe("コンベヤ(L=5000・W=600)を置く");

    // 全体表示して、上のフレーム(y = 260〜300)をクリックして選ぶ
    await typeCommand(page, "fit");
    const mapping = await calibrate(page);
    await click(page, mapping, 1000, 280);
    await expect(propertyPanel(page)).toContainText("Parameter L5000");
    await expect(propertyPanel(page)).toContainText("Parameter W600");

    // L を 7000 に: 長さだけ伸びる(モーター・端部はそのままの大きさで動く)
    await page.getByTestId("property-parameter-L").fill("7000");
    await page.getByTestId("property-parameter-L").press("Enter");
    await expect(propertyPanel(page)).toContainText("Parameter L7000");
    [placed] = await inserts(page);
    expect(placed.parameters).toEqual({ L: 7000 });
    expect(placed.attributes).toMatchObject({ L: "7000" });
    expect(placed.bounds![2]).toBeCloseTo(7000, 6);
    const height = placed.bounds![3] - placed.bounds![1];

    // W を 1000 に: 幅だけ、上下に 200 ずつ広がる
    await page.getByTestId("property-parameter-W").fill("1000");
    await page.getByTestId("property-parameter-W").press("Enter");
    await expect(propertyPanel(page)).toContainText("Parameter W1000");
    [placed] = await inserts(page);
    expect(placed.bounds![3] - placed.bounds![1]).toBeCloseTo(height + 400, 6);
    expect(placed.attributes).toMatchObject({ W: "1000" });

    // 範囲の外は断られ、欄は元の値に戻る
    await page.getByTestId("property-parameter-W").fill("50");
    await page.getByTestId("property-parameter-W").press("Enter");
    await expect(propertyPanel(page)).toContainText("200〜5000");
    await expect(page.getByTestId("property-parameter-W")).toHaveValue("1000");

    // Undo は 1 段階ずつ
    await press(page, "Control+z");
    await expect(log(page)).toContainText("元に戻しました: コンベヤ_標準 の寸法を変更(W=1000)");
    await expect(propertyPanel(page)).toContainText("Parameter W600");
    await press(page, "Control+z");
    await expect(propertyPanel(page)).toContainText("Parameter L5000");
    [placed] = await inserts(page);
    expect(placed.bounds![2]).toBeCloseTo(5000, 6);
    await press(page, "Control+y");
    await expect(propertyPanel(page)).toContainText("Parameter L7000");

    // DXF の書き出しの画面に、パラメータは保たれない知らせ
    await typeCommand(page, "dxfout");
    await expect(page.getByTestId("dxf-export-warnings")).toContainText("DXF では L・W などのパラメータは保たれません");
    await page.getByTestId("dxf-export-cancel").click();
  });
});
