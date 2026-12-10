// 外部参照(Phase 23a。要件 #60〜#62)の E2E テスト。
// 見本図面を開き、XATTACH で小さな DXF(線1本)を選んで、挿入点・尺度・回転を指示して置く。
//  - 一覧(XREF)で、表示・非表示、ロックを切り替える(非表示・ロックの参照は、クリックで選べない)
//  - 元に戻す(Undo)で、置く前に戻る
//  - 同じファイルをもう一度置くと、定義を共有する(外部参照は1つのまま)
//  - プロジェクトに保存して、閉じて開き直すと、外部参照(中身・表示・ロック)が残る
//  - XDETACH で外すと、置いた参照がすべて消える
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { factoryLayoutDxf, smallDxf } from "../src/regression/fixtures";
import { calibrate, fakeFs, installFakeFileSystem, openDrawing, propertyPanel } from "./helpers";
import type { Mapping } from "./helpers";
// window.__cadDev の型を取り込む(読み込むだけで、実行はしない)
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
async function press(page: Page, keys: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(keys);
}
const ready = (page: Page) => page.waitForFunction(() => window.__cadDev?.ready() === true, undefined, { timeout: 30_000 });
const tables = (page: Page) => page.evaluate(() => window.__cadDev!.tables());
const xrefs = (page: Page) => page.evaluate(() => window.__cadDev!.xrefs());

/** XATTACH で、ファイル(線1本の DXF)を選ぶ。読み込みが終わり、挿入点を聞かれるまで待つ */
async function attach(page: Page, fileName: string): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await typeCommand(page, "xattach");
  await (await chooser).setFiles({ name: fileName, mimeType: "application/dxf", buffer: Buffer.from(smallDxf(), "utf8") });
  await expect(log(page)).toContainText("の挿入点を指示してください", { timeout: 30_000 });
}

test.describe("external references (Phase 23a)", () => {
  test.beforeEach(async ({ page }) => {
    await installFakeFileSystem(page);
  });

  test("XATTACH → place with scale → panel (hide, lock) → undo → place again shares the definition → save → reopen → XDETACH", async ({ page }) => {
    await openDrawing(page, "factory.dxf", factoryLayoutDxf());
    await ready(page);
    const mapping = await calibrate(page);
    const before = (await page.evaluate(() => window.__cadDev!.entityCount())) as number;

    // 置く: 挿入点 (300,300)・尺度 2・回転 0 → 線は (300,300)-(500,400)
    await attach(page, "ref.dxf");
    await expect(log(page)).toContainText("外部参照「ref」を読み込みました(1 個の図形");
    await typeCommand(page, "300,300");
    await typeCommand(page, "2");
    await typeCommand(page, "");
    await expect.poll(() => xrefs(page)).toEqual([expect.objectContaining({ name: "ref", hidden: false, locked: false, x: 300, y: 300, scale: 2 })]);
    expect((await tables(page)).references).toEqual(["ref"]);
    expect(await page.evaluate(() => window.__cadDev!.entityCount())).toBe(before + 1);
    expect((await page.evaluate(() => window.__cadDev!.history())).nextUndoLabel).toContain("外部参照「ref」を置く");

    // クリックで選べる(線の上)
    await click(page, mapping, 400, 350);
    await expect(propertyPanel(page)).toContainText("INSERT");
    const [placed] = await xrefs(page);

    // 一覧: 行があり、ロックすると選択から外れ、クリックしても選べない
    await typeCommand(page, "xref");
    await expect(page.getByTestId("reference-panel")).toBeVisible();
    await expect(page.getByTestId("reference-row-ref")).toContainText("ref.dxf");
    await page.getByTestId(`reference-locked-${placed.id}`).check();
    await expect.poll(async () => (await xrefs(page))[0].locked).toBe(true);
    await expect(propertyPanel(page)).not.toContainText("INSERT");
    await click(page, mapping, 400, 350);
    await expect(propertyPanel(page)).not.toContainText("INSERT");
    await page.getByTestId(`reference-locked-${placed.id}`).uncheck();
    // 非表示にすると、クリックしても選べない。表示に戻すと選べる
    await page.getByTestId(`reference-visible-${placed.id}`).uncheck();
    await expect.poll(async () => (await xrefs(page))[0].hidden).toBe(true);
    await click(page, mapping, 400, 350);
    await expect(propertyPanel(page)).not.toContainText("INSERT");
    await page.getByTestId(`reference-visible-${placed.id}`).check();
    await click(page, mapping, 400, 350);
    await expect(propertyPanel(page)).toContainText("INSERT");

    // Undo(表示・ロックの変更4回と、置いたこと) → 外部参照は無くなる
    for (let i = 0; i < 5; i++) await press(page, "Control+z");
    await expect.poll(() => xrefs(page)).toEqual([]);
    expect((await tables(page)).references).toEqual([]);
    await press(page, "Control+y");
    await expect.poll(async () => (await xrefs(page)).length).toBe(1);

    // 同じファイルをもう一度置く: 定義を共有する(外部参照は1つのまま)
    await attach(page, "ref.dxf");
    await typeCommand(page, "800,300");
    await typeCommand(page, "");
    await typeCommand(page, "90");
    await expect.poll(async () => (await xrefs(page)).length).toBe(2);
    expect((await tables(page)).references).toEqual(["ref"]);
    // 2つ目を非表示にしてから保存する
    const second = (await xrefs(page))[1];
    await page.getByTestId(`reference-visible-${second.id}`).uncheck();
    await expect.poll(async () => (await xrefs(page))[1].hidden).toBe(true);
    const saved = await xrefs(page);

    // 保存 → 閉じる → 開き直す: 外部参照(中身・表示)が残る
    await page.evaluate(() => ((window as unknown as Record<string, unknown>).__nextSaveName = "withref.cadproj"));
    await press(page, "Control+s");
    await expect(log(page)).toContainText("保存しました: withref.cadproj", { timeout: 30_000 });
    await typeCommand(page, "close");
    await expect(page.getByTestId("start-new")).toBeVisible();
    await page.evaluate(() => ((window as unknown as Record<string, unknown>).__nextOpenName = "withref.cadproj"));
    await page.getByRole("button", { name: "ファイルを選択" }).click();
    await expect(page.locator(".status-bar")).toContainText("withref.cadproj", { timeout: 30_000 });
    await ready(page);
    await expect(log(page)).toContainText("外部参照 1 個(ref)を読み込みました");
    expect(await xrefs(page)).toEqual(saved);
    expect((await tables(page)).references).toEqual(["ref"]);

    // XDETACH: 置いた参照がすべて消える
    await typeCommand(page, "xdetach");
    await typeCommand(page, "ref");
    await expect.poll(() => xrefs(page)).toEqual([]);
    expect((await tables(page)).references).toEqual([]);
  });

  test("DXFOUT: each reference is written as chosen in the dialog (a DXF reference defaults to binding; external warns that AutoCAD cannot read DXF)", async ({ page }) => {
    await openDrawing(page, "factory.dxf", factoryLayoutDxf());
    await ready(page);
    await attach(page, "ref.dxf");
    await typeCommand(page, "300,300");
    await typeCommand(page, "");
    await typeCommand(page, "");
    await expect.poll(async () => (await xrefs(page)).length).toBe(1);

    const exportAs = async (name: string, mode: "bind" | "external") => {
      await typeCommand(page, "dxfout");
      await expect(page.getByTestId("dxf-export-dialog")).toBeVisible();
      // DXF の参照の既定は「図形を取り込んで書く」
      await expect(page.getByTestId("dxf-xref-ref-bind")).toBeChecked();
      await expect(page.getByTestId("dxf-export-warnings")).toContainText("ブロックとして書き込みます");
      await page.getByTestId(`dxf-xref-ref-${mode}`).check();
      if (mode === "external") await expect(page.getByTestId("dxf-export-warnings")).toContainText("AutoCAD は、DXF を外部参照として読めません");
      await page.evaluate((n) => ((window as unknown as Record<string, unknown>).__nextSaveName = n), name);
      await page.getByTestId("dxf-export-run").click();
      await expect(log(page)).toContainText(`DXF に書き出しました: ${name}`, { timeout: 30_000 });
      return Buffer.from((await fakeFs(page)).files[name]).toString("utf8").replace(/\r\n/g, "\n");
    };
    const bound = await exportAs("bound.dxf", "bind");
    expect(bound).toContain("ref$0$0");
    await expect(log(page)).toContainText("外部参照 1 個(ref)の中身を、ブロックとして書き込みました");
    const external = await exportAs("external.dxf", "external");
    expect(external).toMatch(/\n *2\nref\n *70\n *4\n(?:.*\n)*? *1\nref\.dxf\n/);
    expect(external).not.toContain("ref$0$0");
  });
});
