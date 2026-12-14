// PDF の書き出し・印刷スタイル(Phase 25。要件 55・56)の E2E テスト。保存先は、ページに入れた偽物のファイルシステム。
//  - PRINTSTYLE: 内蔵のスタイルを複写 → 色の扱い・レイヤーの線の太さ・印刷しないレイヤーを変える(どれも Undo の 1 段階)
//  - レイアウトに印刷スタイルを選ぶ(ビューポートのパネル)。スタイルの名前を変えると、レイアウトも追従する
//  - Ctrl+P(PLOT)→ モデルとレイアウトを選ぶ → 2 ページの PDF。日本語の文字は、部分フォントで埋め込む。書き出しても、未保存のまま
//  - 保存したプロジェクトから、別の図面へ、印刷スタイルを取り込む
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { unzlibSync } from "fflate";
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
const setNextSaveName = (page: Page, name: string) => page.evaluate((n) => ((window as unknown as Record<string, unknown>).__nextSaveName = n), name);
const styles = (page: Page) => page.evaluate(() => window.__cadDev!.printStyles());
const layouts = (page: Page) => page.evaluate(() => window.__cadDev!.layouts());

/** PDF のページの中身(Flate を戻した描く命令)を、ページの順に */
function pdfPages(bytes: Uint8Array): string[] {
  const text = Buffer.from(bytes).toString("latin1");
  const pageContentIds = [...text.matchAll(/<< \/Type \/Page [^]*?\/Contents (\d+) 0 R >>/g)].map((match) => Number(match[1]));
  return pageContentIds.map((id) => {
    const at = text.indexOf(`\n${id} 0 obj\n`);
    const streamAt = text.indexOf("stream\n", at) + 7;
    const length = Number(/\/Length (\d+)/.exec(text.slice(at, streamAt))?.[1]);
    return Buffer.from(unzlibSync(bytes.subarray(streamAt, streamAt + length))).toString("utf8");
  });
}

async function newDrawing(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByTestId("start-new").click();
  await expect(page.locator(".status-bar")).toContainText("新規図面", { timeout: 30_000 });
  await ready(page);
  // レイヤー「下書き」を作る(図形は 0 レイヤーの線と、文字)
  await typeCommand(page, "layer");
  await page.getByTestId("layer-new-name").fill("下書き");
  await page.getByTestId("layer-new").click();
  await expect(page.getByTestId("layer-row-下書き")).toBeVisible();
  await page.getByTestId("layer-manager-close").click();
  await page.evaluate(() => {
    const d = window.__cadDev!;
    d.addLine(0, 0, 4000, 0, "#ff0000");
    d.addLine(0, 0, 4000, 3000, "#ffffff");
  });
  await typeCommand(page, "text");
  await typeCommand(page, "0,3200");
  await typeCommand(page, "");
  await page.getByTestId("text-input-field").fill("平面図 A-101");
  await page.getByTestId("text-input-field").press("Enter");
  await expect(log(page)).toContainText("文字を追加しました");
}

test.describe("PDF and print styles (Phase 25)", () => {
  test.beforeEach(async ({ page }) => {
    await installFakeFileSystem(page);
    page.on("dialog", (d) => void d.accept());
  });

  test("PRINTSTYLE edits, layout style, Ctrl+P → 2-page PDF with embedded Japanese font; import styles into another drawing", async ({ page }) => {
    await newDrawing(page);

    // PRINTSTYLE: 「カラー」を複写して、グレー・0 レイヤーの太さ 1.00 mm・「下書き」を印刷しない
    await typeCommand(page, "printstyle");
    const panel = page.getByTestId("print-style-panel");
    await expect(panel).toBeVisible();
    await page.getByTestId("print-style-item-カラー").click();
    await expect(page.getByTestId("print-style-color")).toBeDisabled();
    await page.getByTestId("print-style-copy").click();
    await expect(page.getByTestId("print-style-name")).toHaveText("カラー (2)");
    await page.getByTestId("print-style-color").selectOption("grayscale");
    await page.getByTestId("print-style-layer-weight-0").selectOption("100");
    await page.getByTestId("print-style-layer-plot-下書き").uncheck();
    expect(await styles(page)).toEqual([
      { name: "カラー (2)", colorMode: "grayscale", weights: { outline: 35, annotation: 18, center: 18 }, useObjectLineWeight: true, layers: [{ layer: "0", plot: true, lineWeight: 100 }, { layer: "下書き", plot: false }] },
    ]);
    // 名前の変更(Enter で確定)
    await page.getByTestId("print-style-rename").click();
    await page.getByTestId("print-style-rename-input").fill("社内グレー");
    await page.getByTestId("print-style-rename-input").press("Enter");
    await expect(page.getByTestId("print-style-name")).toHaveText("社内グレー");
    await page.getByTestId("print-style-close").click();
    await expect(panel).toBeHidden();
    // 1 つの変更ずつ、Undo で戻る
    await press(page, "Control+z");
    expect((await styles(page))[0].name).toBe("カラー (2)");
    await press(page, "Control+y");
    expect((await styles(page))[0].name).toBe("社内グレー");

    // レイアウトを作り、印刷スタイルを選ぶ
    await page.getByTestId("layout-tab-add").click();
    await expect(page.getByTestId("layout-tab-レイアウト1")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("layout-print-style")).toHaveValue("モノクロ標準");
    await page.getByTestId("layout-print-style").selectOption("社内グレー");
    expect((await layouts(page))[0].printStyle).toBe("社内グレー");

    // Ctrl+P: 表示中のレイアウトが選ばれている。モデルも選ぶ(A4 縦・用紙に合わせる・カラー)
    await press(page, "Control+p");
    const dialog = page.getByTestId("pdf-export-dialog");
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("pdf-target-layout-レイアウト1")).toBeChecked();
    await expect(page.getByTestId("pdf-target-model")).not.toBeChecked();
    await expect(dialog).toContainText("A3 横・社内グレー");
    await page.getByTestId("pdf-target-model").check();
    await page.getByTestId("pdf-model-paper").selectOption("A4");
    await page.getByTestId("pdf-model-orientation").selectOption("portrait");
    await page.getByTestId("pdf-model-style").selectOption("カラー");
    await expect(page.getByTestId("pdf-export-run")).toHaveText("書き出す(2 ページ)");
    await setNextSaveName(page, "plan.pdf");
    await page.getByTestId("pdf-export-run").click();
    await expect(log(page)).toContainText("PDF に書き出しました: plan.pdf(2 ページ", { timeout: 30_000 });
    const bytes = new Uint8Array((await fakeFs(page)).files["plan.pdf"]);
    // 目で見て確かめるため、環境変数 PDF_DUMP_DIR があれば、書き出した PDF をそこへ書く
    if (process.env.PDF_DUMP_DIR) writeFileSync(join(process.env.PDF_DUMP_DIR, "e2e-plan.pdf"), bytes);
    const all = Buffer.from(bytes).toString("latin1");
    expect(all.startsWith("%PDF-1.7")).toBe(true);
    expect(all).toContain("/Count 2");
    expect(all).toMatch(/\/BaseFont \/[A-Z]{6}\+BIZUDGothic-Regular/);
    expect(bytes.length).toBeLessThan(300_000);
    const [modelPage, layoutPage] = pdfPages(bytes);
    // モデルのページ(A4 縦・カラー): 赤い線は赤、白い線は黒。文字は埋め込みフォント
    expect(all).toContain("/MediaBox [0 0 595.2756 841.8898]");
    expect(modelPage).toContain("1 0 0 RG");
    expect(modelPage).toContain("0 0 0 RG");
    expect(modelPage).toContain("Tj");
    // レイアウトのページ(社内グレー): 赤はグレー、0 レイヤーの太さは 1.00 mm
    expect(layoutPage).toContain("0.298 0.298 0.298 RG");
    expect(layoutPage).toContain("1 w");
    expect(layoutPage).not.toContain("1 0 0 RG");
    // 書き出しは、図面の未保存の印を変えない(未保存のまま)
    expect((await page.evaluate(() => window.__cadDev!.tables())).dirty).toBe(true);

    // スタイルの名前を変えると、レイアウトも追従する
    await typeCommand(page, "printstyle");
    await page.getByTestId("print-style-item-社内グレー").click();
    await page.getByTestId("print-style-rename").click();
    await page.getByTestId("print-style-rename-input").fill("社内");
    await page.getByTestId("print-style-rename-ok").click();
    await page.getByTestId("print-style-close").click();
    expect((await layouts(page))[0].printStyle).toBe("社内");

    // 保存して、別の新しい図面に取り込む(今の図面に無いレイヤー「下書き」の設定は除く)
    await setNextSaveName(page, "styles.cadproj");
    await typeCommand(page, "qsave");
    await expect(log(page)).toContainText("保存しました: styles.cadproj", { timeout: 30_000 });
    const project = Buffer.from((await fakeFs(page)).files["styles.cadproj"]);
    await typeCommand(page, "new");
    await expect(page.locator(".status-bar")).toContainText("新規図面", { timeout: 30_000 });
    await ready(page);
    expect(await styles(page)).toEqual([]);
    await typeCommand(page, "printstyle");
    const chooser = page.waitForEvent("filechooser");
    await page.getByTestId("print-style-import").click();
    await (await chooser).setFiles({ name: "styles.cadproj", mimeType: "application/zip", buffer: project });
    await expect(page.getByTestId("print-style-message")).toHaveText("印刷スタイルを取り込みました(追加 1 個・置き換え 0 個。この図面に無いレイヤーの設定 1 個は除きました)");
    expect(await styles(page)).toEqual([{ name: "社内", colorMode: "grayscale", weights: { outline: 35, annotation: 18, center: 18 }, useObjectLineWeight: true, layers: [{ layer: "0", plot: true, lineWeight: 100 }] }]);
  });

  test("PLOT in the model tab, cancel, and refusals", async ({ page }) => {
    await newDrawing(page);
    await typeCommand(page, "pdfout");
    await expect(page.getByTestId("pdf-target-model")).toBeChecked();
    await expect(page.getByTestId("pdf-frames")).toHaveCount(0);
    await page.getByTestId("pdf-target-model").uncheck();
    await expect(page.getByTestId("pdf-export-run")).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("pdf-export-dialog")).toBeHidden();
    // 保存先を選ぶ画面を取り消すと、書き出さない
    await page.evaluate(() => {
      (window as unknown as Record<string, unknown>).showSaveFilePicker = async () => {
        throw new DOMException("取り消し", "AbortError");
      };
    });
    await typeCommand(page, "plot");
    await page.getByTestId("pdf-export-run").click();
    await expect(log(page)).toContainText("PDF の書き出しを取り消しました");
    // 内蔵のスタイルは変えられない
    await typeCommand(page, "printstyle");
    await expect(page.getByTestId("print-style-rename")).toHaveCount(0);
    await expect(page.getByTestId("print-style-weight-outline")).toBeDisabled();
  });
});
