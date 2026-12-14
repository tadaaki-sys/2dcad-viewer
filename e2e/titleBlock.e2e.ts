// 図枠・表題欄・案件情報(Phase 26。要件 57・58)の E2E テスト。
//  - PROJINFO の画面で案件情報を入れる(今日のボタン・PDF の名前の例)。保存は Undo の 1 段階
//  - レイアウトのパネルで、図枠(とじしろ)・標準の表題欄を置く。表題欄には案件情報と尺度が入り、レイアウトだけの上書きが優先する
//  - TITLEBLOCK の位置(P)・右下(C)・外す(R)
//  - PDF の名前は案件情報の形から。PDF に図枠と表題欄の文字が入る。保存 → 開き直す で同じ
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
const projectInfo = (page: Page) => page.evaluate(() => window.__cadDev!.projectInfo());
const setNextSaveName = (page: Page, name: string) => page.evaluate((n) => ((window as unknown as Record<string, unknown>).__nextSaveName = n), name);
const clearNextSaveName = (page: Page) => page.evaluate(() => delete (window as unknown as Record<string, unknown>).__nextSaveName);

/** レイアウトの画面の、白に近い画素の数(表題欄・図枠の線と文字) */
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

test.describe("title block and project information (Phase 26)", () => {
  test.beforeEach(async ({ page }) => {
    await installFakeFileSystem(page);
    page.on("dialog", (d) => void d.accept());
  });

  test("PROJINFO, frame and standard title block from the panel, per-layout override, TITLEBLOCK, PDF name and content, save and reopen", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("start-new").click();
    await expect(page.locator(".status-bar")).toContainText("新規図面", { timeout: 30_000 });
    await ready(page);
    await page.evaluate(() => {
      const d = window.__cadDev!;
      d.addLine(0, 0, 4000, 0);
      d.addLine(0, 0, 4000, 3000);
    });

    // 案件情報
    await typeCommand(page, "projinfo");
    const dialog = page.getByTestId("project-info-dialog");
    await expect(dialog).toBeVisible();
    await page.getByTestId("projinfo-customer").fill("山田工業");
    await page.getByTestId("projinfo-projectName").fill("新工場");
    await page.getByTestId("projinfo-drawingName").fill("全体配置図");
    await page.getByTestId("projinfo-drawingNumber").fill("K-001");
    await page.getByTestId("projinfo-today").click();
    await expect(page.getByTestId("projinfo-date")).toHaveValue(/^\d{4}\/\d{2}\/\d{2}$/);
    await expect(page.getByTestId("projinfo-pdf-sample")).toContainText("K-001_全体配置図.pdf");
    await page.getByTestId("projinfo-pdfNamePattern").fill("{図番}_{図面名}_{改訂}");
    await expect(page.getByTestId("projinfo-pdf-sample")).toContainText("K-001_全体配置図.pdf");
    await page.getByTestId("projinfo-pdfNamePattern").fill("{社名}");
    await expect(page.getByTestId("projinfo-save")).toBeDisabled();
    await page.getByTestId("projinfo-pdfNamePattern").fill("{図番}_{図面名}_{改訂}");
    await page.getByTestId("projinfo-save").click();
    await expect(dialog).toBeHidden();
    await expect(log(page)).toContainText("案件情報を変更しました");
    expect(await projectInfo(page)).toMatchObject({ customer: "山田工業", drawingNumber: "K-001", pdfNamePattern: "{図番}_{図面名}_{改訂}" });
    await press(page, "Control+z");
    expect((await projectInfo(page)).customer).toBe("");
    await press(page, "Control+y");
    expect((await projectInfo(page)).customer).toBe("山田工業");
    // 画面が開いている間は、ショートカットが効かない(Esc で閉じる)
    await typeCommand(page, "projinfo");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Control+z");
    expect((await projectInfo(page)).customer).toBe("山田工業");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // レイアウト: 図枠・とじしろ・標準の表題欄
    await page.getByTestId("layout-tab-add").click();
    await expect(page.getByTestId("layout-tab-レイアウト1")).toHaveAttribute("aria-selected", "true");
    const empty = await whitePixels(page);
    await page.getByTestId("layout-frame").check();
    await page.getByTestId("layout-frame-binding").check();
    await page.getByTestId("title-block-select").selectOption("S:");
    await expect(page.getByTestId("viewport-result")).toContainText("表題欄「表題欄_標準」を置きました");
    let [layout] = await layouts(page);
    expect(layout.frame).toEqual({ binding: true });
    expect(layout.titleBlock).toMatchObject({ block: "表題欄_標準", x: 410, y: 10, scale: 1 });
    const scale = layout.viewports[0].scale;
    expect(layout.titleBlockValues).toMatchObject({ CUSTOMER: "山田工業", PROJECT: "新工場", DWGNAME: "全体配置図", DWGNO: "K-001", SCALE: `1:${scale}` });
    await expect.poll(() => whitePixels(page)).toBeGreaterThan(empty + 2000);

    // このレイアウトだけの図面名
    await page.getByTestId("sheet-info-drawingName").fill("工場配置図");
    await page.getByTestId("sheet-info-drawingName").press("Enter");
    [layout] = await layouts(page);
    expect(layout.sheetInfo).toEqual({ drawingName: "工場配置図" });
    expect(layout.titleBlockValues?.DWGNAME).toBe("工場配置図");
    // 案件情報を変えると、表題欄も変わる(上書きしていない項目)
    await typeCommand(page, "projinfo");
    // 例の名前は、表示中のレイアウトの上書きも使う(1 枚の PDF と同じ)
    await expect(page.getByTestId("projinfo-pdf-sample")).toContainText("K-001_工場配置図.pdf");
    await page.getByTestId("projinfo-revision").fill("A");
    await page.getByTestId("projinfo-save").click();
    expect((await layouts(page))[0].titleBlockValues).toMatchObject({ REV: "A", DWGNAME: "工場配置図" });

    // 確定できない値は、欄が今の値に戻る(理由は結果の欄)
    await page.getByTestId("title-block-scale").fill("abc");
    await page.getByTestId("title-block-scale").press("Enter");
    await expect(page.getByTestId("viewport-result")).toContainText("倍率は数で入力してください");
    await expect(page.getByTestId("title-block-scale")).toHaveValue("1");

    // TITLEBLOCK: 位置 → 右下 → 外す(Undo で戻る)
    await typeCommand(page, "titleblock");
    await expect(log(page)).toContainText("位置(P)/右下(C)/外す(R)");
    await typeCommand(page, "p");
    await typeCommand(page, "300,30");
    expect((await layouts(page))[0].titleBlock).toMatchObject({ x: 300, y: 30 });
    await typeCommand(page, "tb");
    await typeCommand(page, "c");
    expect((await layouts(page))[0].titleBlock).toMatchObject({ x: 410, y: 10 });
    await typeCommand(page, "tb");
    await typeCommand(page, "r");
    expect((await layouts(page))[0].titleBlock).toBeNull();
    await press(page, "Control+z");
    expect((await layouts(page))[0].titleBlock).toMatchObject({ block: "表題欄_標準" });

    // PDF: 名前は案件情報の形から(改訂 A・このレイアウトの図面名)。図枠と表題欄が入る
    await clearNextSaveName(page);
    await press(page, "Control+p");
    await page.getByTestId("pdf-export-run").click();
    await expect(log(page)).toContainText("PDF に書き出しました: K-001_工場配置図_A.pdf", { timeout: 30_000 });
    const pdf = new Uint8Array((await fakeFs(page)).files["K-001_工場配置図_A.pdf"]);
    const content = firstPage(pdf);
    // A3 横・とじしろ付き: (20,10)–(410,287)
    expect(content).toContain("20 10 390 277 re");
    expect(Buffer.from(pdf).toString("latin1")).toContain("/FontFile2");

    // 保存 → 閉じる → 開き直す
    const before = { info: await projectInfo(page), layouts: await layouts(page) };
    await setNextSaveName(page, "titleblock.cadproj");
    await typeCommand(page, "qsave");
    await expect(log(page)).toContainText("保存しました: titleblock.cadproj", { timeout: 30_000 });
    await typeCommand(page, "close");
    await expect(page.getByTestId("start-new")).toBeVisible();
    await page.evaluate(() => ((window as unknown as Record<string, unknown>).__nextOpenName = "titleblock.cadproj"));
    await page.getByRole("button", { name: "ファイルを選択" }).click();
    await expect(page.locator(".status-bar")).toContainText("titleblock.cadproj", { timeout: 30_000 });
    await ready(page);
    expect(await projectInfo(page)).toEqual(before.info);
    expect(await layouts(page)).toEqual(before.layouts);
  });
});
