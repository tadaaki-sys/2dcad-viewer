// 配列(Phase 38。要件 27)の E2E テスト。
//  - ARRAYRECT: 線をクリックで選び、列・行の数と間隔 → 複写が並ぶ。Undo 1 回で全部消える
//  - ARRAYPOLAR: 中心・個数・回転(Enter = はい)・全体の角度(Enter = 360°)→ 中心のまわりに並ぶ
//  - ARRAYPATH: 経路の線をクリック(近い端が始点)→ 向き(Enter = はい)→ 個数 → 仮表示を見て Enter で確定
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { factoryLayoutDxf } from "../src/regression/fixtures";
import { calibrate, openDrawing } from "./helpers";
import type { Mapping } from "./helpers";
import type {} from "../src/devHooks";

const log = (page: Page) => page.getByTestId("command-line-log");
const input = (page: Page) => page.getByTestId("command-line-input");
async function typeCommand(page: Page, text: string): Promise<void> {
  await input(page).focus();
  await input(page).fill(text);
  await page.keyboard.press("Enter");
}
async function click(page: Page, mapping: Mapping, x: number, y: number): Promise<void> {
  const p = mapping.toPage({ x, y });
  await page.mouse.click(p.x, p.y);
}
async function undo(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Control+z");
}
const entityCount = (page: Page) => page.evaluate(() => window.__cadDev!.entityCount());
const history = (page: Page) => page.evaluate(() => window.__cadDev!.history());
/** 描画順の末尾から count 個の線の、始点・終点 */
const lastLines = (page: Page, count: number) =>
  page.evaluate((n) => {
    const hooks = window.__cadDev!;
    return hooks
      .entityOrder()
      .slice(-n)
      .map((id) => {
        const entity = hooks.entity(id);
        if (entity === null || entity.type !== "LINE") return null;
        const round = (p: { x: number; y: number }) => ({ x: Math.round(p.x * 1e6) / 1e6, y: Math.round(p.y * 1e6) / 1e6 });
        return [round(entity.start), round(entity.end)];
      });
  }, count);

async function openEditable(page: Page): Promise<Mapping> {
  await openDrawing(page, "factory.dxf", factoryLayoutDxf());
  await page.waitForFunction(() => window.__cadDev?.ready() === true, undefined, { timeout: 30_000 });
  return calibrate(page);
}

/** 線を足して、クリックで選ぶ */
async function addAndSelect(page: Page, mapping: Mapping, x1: number, y1: number, x2: number, y2: number): Promise<void> {
  await page.evaluate(([a, b, c, d]) => window.__cadDev!.addLine(a, b, c, d), [x1, y1, x2, y2]);
  await page.keyboard.press("Escape");
  await click(page, mapping, (x1 + x2) / 2, (y1 + y2) / 2);
}

test.describe("arrays (Phase 38)", () => {
  test("ARRAYRECT lays copies out in columns and rows; ONE undo takes them all back", async ({ page }) => {
    const mapping = await openEditable(page);
    await addAndSelect(page, mapping, 20, 250, 30, 250);
    const before = await entityCount(page);
    await typeCommand(page, "arrayrect");
    await expect(log(page)).toContainText("列の数(横に並べる数)を入力してください");
    await typeCommand(page, "3");
    await typeCommand(page, "2");
    await typeCommand(page, "15");
    await expect(log(page)).toContainText("行の間隔を数値で入力するか");
    await typeCommand(page, "10");
    await expect(log(page)).toContainText("1個の図形を5回、複写しました(合計 5 個を追加)");
    expect(await entityCount(page)).toBe(before + 5);
    expect(await lastLines(page, 5)).toEqual([
      [{ x: 35, y: 250 }, { x: 45, y: 250 }],
      [{ x: 50, y: 250 }, { x: 60, y: 250 }],
      [{ x: 20, y: 260 }, { x: 30, y: 260 }],
      [{ x: 35, y: 260 }, { x: 45, y: 260 }],
      [{ x: 50, y: 260 }, { x: 60, y: 260 }],
    ]);
    expect((await history(page)).nextUndoLabel).toBe("図形を矩形配列(3列×2行)");
    await undo(page);
    await expect.poll(() => entityCount(page)).toBe(before);
  });

  test("ARRAYPOLAR goes round the centre with Enter for rotation and 360°", async ({ page }) => {
    const mapping = await openEditable(page);
    await addAndSelect(page, mapping, 60, 260, 70, 260);
    const before = await entityCount(page);
    await typeCommand(page, "arraypolar");
    await expect(log(page)).toContainText("円形配列の中心を指示してください");
    await typeCommand(page, "60,250");
    await typeCommand(page, "4");
    await expect(log(page)).toContainText("図形を回転させますか");
    await typeCommand(page, "");
    await expect(log(page)).toContainText("全体の角度を数値(度)で入力するか");
    await typeCommand(page, "");
    await expect(log(page)).toContainText("1個の図形を3回、複写しました");
    expect(await entityCount(page)).toBe(before + 3);
    expect(await lastLines(page, 3)).toEqual([
      [{ x: 50, y: 250 }, { x: 50, y: 260 }],
      [{ x: 60, y: 240 }, { x: 50, y: 240 }],
      [{ x: 70, y: 250 }, { x: 70, y: 240 }],
    ]);
    expect((await history(page)).nextUndoLabel).toBe("図形を円形配列(4個・360.0度)");
  });

  test("ARRAYPATH follows a clicked line, previews the copies, and Enter confirms", async ({ page }) => {
    const mapping = await openEditable(page);
    await page.evaluate(() => window.__cadDev!.addLine(100, 240, 200, 240));
    await addAndSelect(page, mapping, 100, 245, 100, 255);
    const before = await entityCount(page);
    await typeCommand(page, "arraypath");
    await expect(log(page)).toContainText("経路(線・折れ線・円弧・円)をクリックしてください");
    await click(page, mapping, 110, 240);
    await expect(log(page)).toContainText("図形の向きを経路に沿わせますか");
    await typeCommand(page, "");
    await typeCommand(page, "5");
    await expect(log(page)).toContainText("5個で並べます。Enter で確定してください");
    expect(await entityCount(page)).toBe(before);
    await typeCommand(page, "");
    await expect(log(page)).toContainText("1個の図形を4回、複写しました");
    expect(await lastLines(page, 4)).toEqual([
      [{ x: 125, y: 245 }, { x: 125, y: 255 }],
      [{ x: 150, y: 245 }, { x: 150, y: 255 }],
      [{ x: 175, y: 245 }, { x: 175, y: 255 }],
      [{ x: 200, y: 245 }, { x: 200, y: 255 }],
    ]);
    expect((await history(page)).nextUndoLabel).toBe("図形を経路配列(5個)");
  });
});
