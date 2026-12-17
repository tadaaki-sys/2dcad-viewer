// 要件 94(Project Save Test)の全状態の E2E テスト(Phase 29)。
//   テンプレートから作成 → 作図 → ブロック → グループ → 機械 → 外部参照 → 案件情報 → 保存 → 閉じる → 開き直す
// で、図面・表・機械・レイアウト(図枠・表題欄)・外部参照・案件情報が、すべて同じに戻ることを確かめる。
// 開き直したものをもう一度保存して開き直しても、何も変わらない(保存のたびに内容がずれない)こと、
// 開き直した図面を編集できる(Undo の履歴は空から始まる)ことも確かめる。
// ファイルの保存先(File System Access API)は、ページに偽物を入れて、メモリの中のファイルとして確かめる。
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { smallDxf } from "../src/regression/fixtures";
import { calibrate, fakeFs, installFakeFileSystem, propertyPanel } from "./helpers";
import type { Mapping } from "./helpers";
// window.__cadDev の型を取り込む(読み込むだけで、実行はしない)
import type {} from "../src/devHooks";

const log = (page: Page) => page.getByTestId("command-line-log");
const input = (page: Page) => page.getByTestId("command-line-input");
const ready = (page: Page) => page.waitForFunction(() => window.__cadDev?.ready() === true, undefined, { timeout: 30_000 });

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
async function press(page: Page, keys: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(keys);
}

/** 図面の全状態(開発用の入口から読める、すべての表と図形の並び) */
async function snapshot(page: Page) {
  return page.evaluate(() => {
    const d = window.__cadDev!;
    return {
      order: d.entityOrder(),
      tables: { ...d.tables(), dirty: false },
      machines: d.machines(),
      layouts: d.layouts(),
      projectInfo: d.projectInfo(),
      xrefs: d.xrefs(),
      inserts: d.inserts(),
      printStyles: d.printStyles(),
    };
  });
}

/** 図面を開き直した直後は、表示の準備でカーソルの座標が消える。座標が出るまでマウスを動かす */
async function waitForCoordinates(page: Page): Promise<void> {
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("canvasが見つかりません");
  await expect(async () => {
    await page.mouse.move(box.x + box.width / 2 + Math.random() * 20, box.y + box.height / 2);
    await expect(page.locator(".status-bar__coords")).toContainText(/X:\s*-?\d/, { timeout: 200 });
  }).toPass({ timeout: 10_000 });
}

async function closeAndReopen(page: Page, name: string): Promise<void> {
  await typeCommand(page, "close");
  await expect(page.getByTestId("start-new")).toBeVisible();
  await page.evaluate((n) => ((window as unknown as Record<string, unknown>).__nextOpenName = n), name);
  await page.getByRole("button", { name: "ファイルを選択" }).click();
  await expect(page.locator(".status-bar")).toContainText(name, { timeout: 30_000 });
  await ready(page);
  await waitForCoordinates(page);
}

test.describe("project save: every state comes back (requirement 94, Phase 29)", () => {
  test.beforeEach(async ({ page }) => {
    await installFakeFileSystem(page);
    page.on("dialog", (d) => void d.accept());
  });

  test("template → draw → block → group → machine → external reference → project information → save → close → reopen → the same; save again → the same", async ({ page }) => {
    // テンプレート(工場レイアウト: 工場のレイヤー + A1 のレイアウト・図枠・表題欄)
    await page.goto("/");
    await page.getByTestId("start-templates").click();
    await page.getByTestId("template-create-factory").click();
    await expect(page.locator(".status-bar")).toContainText("新規図面", { timeout: 30_000 });
    await ready(page);

    // 機械(L=3000・W=600・隙間 600・正面図の基点 (0,0))
    await typeCommand(page, "machine");
    await typeCommand(page, "3000");
    await typeCommand(page, "");
    await typeCommand(page, "");
    await typeCommand(page, "0,0");
    await expect(log(page)).toContainText("機械「機械1」");

    // 線を4本(上の2本はブロック、下の2本はグループにする)
    const lines = [
      [20000, 10000],
      [20000, 11500],
      [20000, 13000],
      [20000, 14500],
    ];
    for (const [x, y] of lines) await page.evaluate(([xx, yy]) => window.__cadDev!.addLine(xx, yy, xx + 2000, yy), [x, y]);
    await typeCommand(page, "fit");
    const mapping = await calibrate(page);
    await click(page, mapping, 21000, 10000);
    await click(page, mapping, 21000, 11500, ["Control"]);
    await expect(propertyPanel(page)).toContainText("2 entities selected");
    await typeCommand(page, "block");
    await typeCommand(page, "Conv");
    await typeCommand(page, "");
    await click(page, mapping, 20000, 10000);
    await expect(log(page)).toContainText("ブロック「Conv」を作成しました");
    await click(page, mapping, 21000, 13000);
    await click(page, mapping, 21000, 14500, ["Control"]);
    await expect(propertyPanel(page)).toContainText("2 entities selected");
    await typeCommand(page, "group");
    await typeCommand(page, "U");
    await expect(log(page)).toContainText("グループ「U」を作りました(2 個の図形)");

    // 外部参照(挿入点 (8000, 10000)・尺度 1・回転 0)
    const chooser = page.waitForEvent("filechooser");
    await typeCommand(page, "xattach");
    await (await chooser).setFiles({ name: "ref.dxf", mimeType: "application/dxf", buffer: Buffer.from(smallDxf(), "utf8") });
    await expect(log(page)).toContainText("の挿入点を指示してください", { timeout: 30_000 });
    await typeCommand(page, "8000,10000");
    await typeCommand(page, "");
    await typeCommand(page, "");
    await expect.poll(() => page.evaluate(() => window.__cadDev!.xrefs().length)).toBe(1);

    // 案件情報
    await typeCommand(page, "projinfo");
    await page.getByTestId("projinfo-customer").fill("試験用の顧客");
    await page.getByTestId("projinfo-projectName").fill("全状態の確認");
    await page.getByTestId("projinfo-drawingNumber").fill("T-094");
    await page.getByTestId("projinfo-save").click();
    await expect(log(page)).toContainText("案件情報を変更しました");

    const before = await snapshot(page);
    expect(before.machines).toHaveLength(1);
    expect(before.tables.blocks).toContain("Conv");
    expect(before.tables.groups.map((group) => group.name)).toEqual(expect.arrayContaining(["U", "機械:機械1"]));
    expect(before.tables.layers).toEqual(["0", "建屋", "通り芯", "設備", "コンベヤ", "配管", "寸法", "文字"]);
    expect(before.tables.references).toEqual(["ref"]);
    expect(before.layouts).toHaveLength(1);
    expect(before.layouts[0]).toMatchObject({ paper: "A1", frame: { binding: true } });
    expect(before.layouts[0].titleBlock).not.toBeNull();
    expect(before.layouts[0].titleBlockValues).toMatchObject({ CUSTOMER: "試験用の顧客", PROJECT: "全状態の確認", DWGNO: "T-094" });
    expect(before.projectInfo).toMatchObject({ customer: "試験用の顧客", drawingNumber: "T-094" });
    expect((await page.evaluate(() => window.__cadDev!.tables())).dirty).toBe(true);

    // 保存(名前を付けて保存)→ 閉じる → 開き直す
    await page.evaluate(() => ((window as unknown as Record<string, unknown>).__nextSaveName = "all-state.cadproj"));
    await press(page, "Control+s");
    await expect(log(page)).toContainText("保存しました: all-state.cadproj", { timeout: 30_000 });
    expect((await page.evaluate(() => window.__cadDev!.tables())).dirty).toBe(false);
    expect((await fakeFs(page)).files["all-state.cadproj"].slice(0, 2)).toEqual([0x50, 0x4b]);

    await closeAndReopen(page, "all-state.cadproj");
    expect(await snapshot(page)).toEqual(before);
    // 開き直した図面の Undo の履歴は空。編集でき、編集すると未保存になる
    expect((await page.evaluate(() => window.__cadDev!.history())).canUndo).toBe(false);
    await page.evaluate(() => window.__cadDev!.addLine(0, 30000, 1000, 30000));
    expect((await page.evaluate(() => window.__cadDev!.tables())).dirty).toBe(true);
    await press(page, "Control+z");

    // もう一度、保存 → 閉じる → 開き直す: 何も変わらない(保存のたびに内容がずれない)
    const writesBefore = (await fakeFs(page)).writes;
    await press(page, "Control+s");
    await expect.poll(async () => (await fakeFs(page)).writes, { timeout: 30_000 }).toBeGreaterThan(writesBefore);
    await closeAndReopen(page, "all-state.cadproj");
    expect(await snapshot(page)).toEqual(before);
  });
});
