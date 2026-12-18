// ブロックの属性(Phase 20d)の E2E テスト。見本図面に、ATTDEF で属性定義を描き、開発用の入口で線を足して BLOCK にし、
// INSERT での値の入力・プロパティ欄での値の変更と Undo・ATTEDIT・EXPLODE・ATTEXT(CSV の書き出し)を、実際のブラウザで確かめる。
import { readFileSync } from "node:fs";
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
async function click(page: Page, mapping: Mapping, x: number, y: number): Promise<void> {
  const p = mapping.toPage({ x, y });
  await page.mouse.click(p.x, p.y);
}
async function drag(page: Page, mapping: Mapping, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const a = mapping.toPage(from);
  const b = mapping.toPage(to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}
/** 入力欄から離れて、図面へのキーとして押す */
async function press(page: Page, keys: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(keys);
}
const count = (page: Page) => page.evaluate(() => window.__cadDev!.entityCount());

/** 属性定義を描く(タグ・問い・既定値・表示・挿入点・回転 0) */
async function attdef(page: Page, mapping: Mapping, tag: string, prompt: string, defaultValue: string, x: number, y: number): Promise<void> {
  await typeCommand(page, "attdef");
  await typeCommand(page, tag);
  await typeCommand(page, prompt);
  await typeCommand(page, defaultValue);
  await typeCommand(page, "");
  await click(page, mapping, x, y);
  await typeCommand(page, "");
  await expect(log(page)).toContainText(`属性定義「${tag.toUpperCase()}」を追加しました`);
}

/**
 * ブロック Conv(線 (20,170)-(180,170)・属性定義 M[問い 型式・既定 CV]・L[問い 長さ・既定 1000]、基準点 (20,170))を作る。
 * 文字の高さは、既定の文字スタイルの 100mm なので、タグは1文字にして、壁と円の間の空いた所に収める
 */
async function makeConveyorBlock(page: Page, mapping: Mapping): Promise<void> {
  await page.evaluate(() => window.__cadDev!.addLine(20, 170, 180, 170));
  await attdef(page, mapping, "m", "型式", "CV", 30, 180);
  await attdef(page, mapping, "L", "長さ", "1000", 110, 180);
  // 窓選択(左から右)で、線と2つの属性定義を選ぶ
  await click(page, mapping, 900, 330);
  await drag(page, mapping, { x: 10, y: 160 }, { x: 195, y: 295 });
  await expect(propertyPanel(page)).toContainText("3 entities selected");
  await typeCommand(page, "block");
  await typeCommand(page, "Conv");
  await typeCommand(page, "");
  await click(page, mapping, 20, 170);
  await expect(log(page)).toContainText("ブロック「Conv」を作成しました");
  await expect(log(page)).toContainText("属性 2 個");
  await click(page, mapping, 900, 330);
}

/** Conv を (x, y) に置き、値を順に答える */
async function insertConveyor(page: Page, mapping: Mapping, x: number, y: number, values: string[]): Promise<void> {
  await typeCommand(page, "insert");
  await typeCommand(page, "Conv");
  await click(page, mapping, x, y);
  await typeCommand(page, "");
  await typeCommand(page, "");
  await expect(log(page)).toContainText("型式(属性 M。1/2)");
  for (const value of values) await typeCommand(page, value);
  await expect(log(page)).toContainText("ブロック「Conv」を挿入しました");
}

test.describe("block attributes", () => {
  test("ATTDEF + BLOCK make a block with attributes; INSERT asks the values; the property panel shows and edits them as one Undo step", async ({ page }) => {
    const mapping = await openEditable(page);
    await makeConveyorBlock(page, mapping);
    const before = await count(page);
    await insertConveyor(page, mapping, 600, 250, ["BC-1", ""]);
    expect(await count(page)).toBe(before + 1);
    // 基準点 (20,170) が (600,250) に来る: 線は (600,250)-(760,250)
    await click(page, mapping, 680, 250);
    await expect(propertyPanel(page)).toContainText("Attribute MBC-1");
    await expect(propertyPanel(page)).toContainText("Attribute L1000");
    await page.getByTestId("property-attribute-L").fill("2000");
    await page.getByTestId("property-attribute-L").press("Enter");
    await expect(propertyPanel(page)).toContainText("Attribute L2000");
    await press(page, "Control+z");
    await expect(log(page)).toContainText("元に戻しました: 属性「L」の値を変更");
    await expect(propertyPanel(page)).toContainText("Attribute L1000");
  });

  test("ATTEDIT changes the values of the selected insert; EXPLODE leaves the values as texts", async ({ page }) => {
    const mapping = await openEditable(page);
    await makeConveyorBlock(page, mapping);
    await insertConveyor(page, mapping, 600, 250, ["BC-2", "1500"]);
    await click(page, mapping, 680, 250);
    await expect(propertyPanel(page)).toContainText("Attribute L1500");
    await typeCommand(page, "attedit");
    await expect(log(page)).toContainText("属性 2 個を、順に直します");
    await typeCommand(page, "");
    await typeCommand(page, "3000");
    await expect(log(page)).toContainText("属性 「L」 の値を変更しました");
    await expect(propertyPanel(page)).toContainText("Attribute L3000");
    const before = await count(page);
    await typeCommand(page, "explode");
    await expect(log(page)).toContainText("ブロックの参照 1 個を分解しました(3 個の図形)");
    expect(await count(page)).toBe(before + 2);
  });

  test("ATTEXT writes a CSV of the attributes; grouped rows count equal inserts", async ({ page }) => {
    const mapping = await openEditable(page);
    await makeConveyorBlock(page, mapping);
    await insertConveyor(page, mapping, 600, 250, ["BC-1", "2000"]);
    await insertConveyor(page, mapping, 600, 20, ["BC-1", "2000"]);
    await typeCommand(page, "attext");
    const panel = page.getByTestId("attribute-export-panel");
    await expect(panel).toBeVisible();
    // 対象: BLOCK で置き換えた参照(既定値)と、置いた2つ
    await expect(page.getByTestId("attribute-export-count")).toContainText("ブロックの参照 3 個");
    await page.getByTestId("attribute-export-grouped").check();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("attribute-export-run").click()]);
    expect(download.suggestedFilename()).toBe("equipment-list.csv");
    const text = readFileSync(await download.path(), "utf8");
    expect(text.replace(/^﻿/, "").split("\r\n")).toEqual(["No,ブロック名,M,L,数量", "1,Conv,CV,1000,1", "2,Conv,BC-1,2000,2", ""]);
    await expect(page.getByTestId("attribute-export-result")).toContainText("2 行");
    await expect(log(page)).toContainText("equipment-list.csv");
  });
});
