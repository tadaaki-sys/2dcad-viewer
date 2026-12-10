// DXF の書き出し(DXFOUT。Phase 22)の E2E テスト。保存先は、ページに入れた偽物のファイルシステム(メモリの中のファイル)。
//  - 要件 #79・#81: 新規 → 作図 → DXFOUT → 書いた DXF を開き直すと、同じ図形になる。書き出しても、図面は未保存のまま
//  - 要件 #80: DXF から開いて、何も変えずに書き出すと、元の DXF とバイト単位で同じ
//  - 要件 #100: 開いている元の DXF のファイルには書き出せない(断って、ファイルを変えない)。
//    同じファイルか調べられない(ファイルの入力欄から開いた)ときは、中身が元と同じなら断り、名前だけが同じなら尋ねる
//  - 版の選択(2000 = AC1015)と、古い版の DXF を書き直すときの注意
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { factoryLayoutDxf } from "../src/regression/fixtures";
import { fakeFs, installFakeFileSystem, openDrawing, putFakeFile } from "./helpers";
// window.__cadDev の型を取り込む(読み込むだけで、実行はしない)
import type {} from "../src/devHooks";

const log = (page: Page) => page.getByTestId("command-line-log");
const input = (page: Page) => page.getByTestId("command-line-input");
const dialog = (page: Page) => page.getByTestId("dxf-export-dialog");

async function typeCommand(page: Page, text: string): Promise<void> {
  await input(page).focus();
  await input(page).fill(text);
  await page.keyboard.press("Enter");
}
const ready = (page: Page) => page.waitForFunction(() => window.__cadDev?.ready() === true, undefined, { timeout: 30_000 });
const order = (page: Page) => page.evaluate(() => window.__cadDev!.entityOrder());
const setNextSaveName = (page: Page, name: string) => page.evaluate((n) => ((window as unknown as Record<string, unknown>).__nextSaveName = n), name);
const fileText = async (page: Page, name: string) => Buffer.from((await fakeFs(page)).files[name] ?? []).toString("latin1");

/** OPEN(ファイルを選ぶ画面の偽物で、name を選ぶ) */
async function openFromFakeFs(page: Page, name: string): Promise<void> {
  await page.evaluate((n) => ((window as unknown as Record<string, unknown>).__nextOpenName = n), name);
  await typeCommand(page, "open");
  await expect(page.locator(".status-bar")).toContainText(name, { timeout: 30_000 });
  await ready(page);
}

/** DXFOUT → 版を選ぶ → 書き出す(保存先の名前は name) */
async function exportDxf(page: Page, name: string, version: "AC1024" | "AC1015" = "AC1024"): Promise<void> {
  await typeCommand(page, "dxfout");
  await expect(dialog(page)).toBeVisible();
  await page.getByTestId(`dxf-version-${version}`).check();
  await setNextSaveName(page, name);
  await page.getByTestId("dxf-export-run").click();
  await expect(dialog(page)).toBeHidden();
}

test.describe("DXF export (Phase 22)", () => {
  test.beforeEach(async ({ page }) => {
    await installFakeFileSystem(page);
    // 未保存の図面から別の図面を開くときの確認は、開く
    page.on("dialog", (d) => void d.accept());
  });

  test("#79/#80/#81/#100: NEW → draw → DXFOUT → reopen; unchanged export is byte-identical; the opened DXF is never overwritten; 2000 version", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("start-new").click();
    await ready(page);
    for (const y of [0, 500, 1000]) await page.evaluate((yy) => window.__cadDev!.addLine(0, yy, 2000, yy), y);

    // 新しい図面: 標準は 2010 版。注意は無い
    await typeCommand(page, "dxfout");
    await expect(dialog(page)).toBeVisible();
    await expect(page.getByTestId("dxf-version-AC1024")).toBeChecked();
    await expect(page.getByTestId("dxf-export-mode")).toContainText("新しい DXF を作ります");
    await expect(page.getByTestId("dxf-export-warnings")).toHaveCount(0);
    // キャンセルすると、何も書かない
    await page.getByTestId("dxf-export-cancel").click();
    await expect(dialog(page)).toBeHidden();
    expect((await fakeFs(page)).saveDialogs).toBe(0);

    await exportDxf(page, "lines.dxf");
    await expect(log(page)).toContainText("DXF に書き出しました: lines.dxf", { timeout: 30_000 });
    expect(await fileText(page, "lines.dxf")).toContain("AC1024");
    // 書き出しは保存ではない: 図面は未保存のまま
    expect((await page.evaluate(() => window.__cadDev!.tables())).dirty).toBe(true);

    // 書いた DXF を開き直すと、線が 3 本
    await openFromFakeFs(page, "lines.dxf");
    expect(await order(page)).toHaveLength(3);

    // 要件 #80: 何も変えずに書き出すと、元の DXF とバイト単位で同じ
    await exportDxf(page, "lines-copy.dxf");
    await expect(log(page)).toContainText("DXF に書き出しました: lines-copy.dxf", { timeout: 30_000 });
    const files = (await fakeFs(page)).files;
    expect(files["lines-copy.dxf"]).toEqual(files["lines.dxf"]);

    // 要件 #100: 開いている元の DXF には書き出せない(ファイルは変わらない)
    await page.evaluate(() => window.__cadDev!.addLine(0, 1500, 2000, 1500));
    const writes = (await fakeFs(page)).writes;
    await exportDxf(page, "lines.dxf");
    await expect(log(page)).toContainText("開いている元の図面のファイルには、書き出せません", { timeout: 30_000 });
    expect((await fakeFs(page)).writes).toBe(writes);
    expect((await fakeFs(page)).files["lines.dxf"]).toEqual(files["lines.dxf"]);

    // 2000 版へ書き出すと、版を変える注意が出る。書いた DXF は AC1015 で、追加した線も入る
    await typeCommand(page, "dxfout");
    await page.getByTestId("dxf-version-AC1015").check();
    await expect(page.getByTestId("dxf-export-warnings")).toContainText("違う版");
    await setNextSaveName(page, "lines-2000.dxf");
    await page.getByTestId("dxf-export-run").click();
    await expect(log(page)).toContainText("DXF に書き出しました: lines-2000.dxf", { timeout: 30_000 });
    const text2000 = await fileText(page, "lines-2000.dxf");
    expect(text2000).toContain("AC1015");
    expect(text2000).toContain("ANSI_932");
    await openFromFakeFs(page, "lines-2000.dxf");
    expect(await order(page)).toHaveLength(4);
  });

  test("an old DXF (no version) is rewritten after a warning, and reopening gives the same number of figures", async ({ page }) => {
    await openDrawing(page, "factory.dxf", factoryLayoutDxf());
    await ready(page);
    const imported = await order(page);
    await typeCommand(page, "dxfout");
    await expect(page.getByTestId("dxf-export-mode")).toContainText("新しい DXF に書き直します");
    await expect(page.getByTestId("dxf-export-warnings")).toContainText("2000 より古い");
    await setNextSaveName(page, "factory-out.dxf");
    await page.getByTestId("dxf-export-run").click();
    await expect(log(page)).toContainText("DXF に書き出しました: factory-out.dxf", { timeout: 30_000 });
    await openFromFakeFs(page, "factory-out.dxf");
    expect(await order(page)).toHaveLength(imported.length);
  });

  test("#100: opened from the file input (no file handle): a file with the original content is refused; the same name only is asked first", async ({ page }) => {
    const dxfText = factoryLayoutDxf();
    await openDrawing(page, "factory.dxf", dxfText);
    await ready(page);
    // 保存先の「factory.dxf」が、開いた DXF と同じ中身(元のファイル)
    await putFakeFile(page, "factory.dxf", new Uint8Array(Buffer.from(dxfText, "utf8")));
    const writes = (await fakeFs(page)).writes;
    await exportDxf(page, "factory.dxf");
    await expect(log(page)).toContainText("開いている元の図面のファイルには、書き出せません", { timeout: 30_000 });
    expect((await fakeFs(page)).writes).toBe(writes);

    // 名前だけが同じ(中身は違う)ファイル: 上書きしてよいか尋ね、取り消すと書かない
    await putFakeFile(page, "factory.dxf", new Uint8Array([0x30]));
    page.removeAllListeners("dialog");
    const messages: string[] = [];
    page.once("dialog", (d) => {
      messages.push(d.message());
      void d.dismiss();
    });
    await exportDxf(page, "factory.dxf");
    await expect(log(page)).toContainText("DXF の書き出しを取り消しました", { timeout: 30_000 });
    expect(messages.join("")).toContain("元の図面と同じ名前です");
    expect((await fakeFs(page)).files["factory.dxf"]).toEqual([0x30]);
  });
});
