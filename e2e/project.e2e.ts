// プロジェクトの保存・読み込み・自動バックアップ(Phase 21)の E2E テスト。
// ファイルの保存先(File System Access API)は、ページに偽物を入れて、メモリの中のファイルとして確かめる(実際のディスクには書かない)。
//  - 要件 #94: 新規 → 作図 → ブロック(属性付き) → グループ → 保存 → 閉じる → 開き直す で、同じ図面になる
//  - Ctrl+S: 開いたプロジェクトに、尋ねずに上書きする(書いたあと読み直して確かめる)。保存すると未保存でなくなる
//  - DXF から作ったプロジェクト: 開き直しても、取り込んだ図形を編集できる。DXF には上書きしない(名前を付けて保存になる)
//  - 要件 #95: 未保存のままページが落ちたら、次に開いたとき「前回の作業を復元しますか?」と尋ね、復元すると未保存の図面として開く
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { factoryLayoutDxf } from "../src/regression/fixtures";
import { calibrate, openDrawing, propertyPanel } from "./helpers";
import type { Mapping } from "./helpers";
// window.__cadDev の型を取り込む(読み込むだけで、実行はしない)
import type {} from "../src/devHooks";

const log = (page: Page) => page.getByTestId("command-line-log");
const input = (page: Page) => page.getByTestId("command-line-input");

type FakeFs = { files: Record<string, number[]>; saveDialogs: number; writes: number };

/** File System Access API の偽物(メモリの中のファイル)を、ページを開く前に入れる。ファイルは sessionStorage に写し、再読み込みしても残す */
async function installFakeFileSystem(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const KEY = "__fakeFs";
    type State = { files: Record<string, number[]>; saveDialogs: number; writes: number };
    const load = (): State => JSON.parse(sessionStorage.getItem(KEY) ?? '{"files":{},"saveDialogs":0,"writes":0}') as State;
    const store = (state: State) => sessionStorage.setItem(KEY, JSON.stringify(state));
    const w = window as unknown as Record<string, unknown>;
    w.__fakeFs = () => load();
    const handleFor = (name: string) => ({
      kind: "file",
      name,
      async getFile() {
        const bytes = new Uint8Array(load().files[name] ?? []);
        return new File([bytes], name);
      },
      async queryPermission() {
        return "granted";
      },
      async requestPermission() {
        return "granted";
      },
      async createWritable() {
        const chunks: Uint8Array[] = [];
        return {
          async write(data: Uint8Array) {
            chunks.push(new Uint8Array(data));
          },
          async close() {
            const total = chunks.reduce((n, c) => n + c.length, 0);
            const out = new Uint8Array(total);
            let offset = 0;
            for (const c of chunks) {
              out.set(c, offset);
              offset += c.length;
            }
            const state = load();
            state.files[name] = Array.from(out);
            state.writes++;
            store(state);
          },
          async abort() {},
        };
      },
    });
    w.showSaveFilePicker = async (options?: { suggestedName?: string }) => {
      const state = load();
      state.saveDialogs++;
      store(state);
      return handleFor((w.__nextSaveName as string | undefined) ?? options?.suggestedName ?? "drawing.cadproj");
    };
    w.showOpenFilePicker = async () => [handleFor(w.__nextOpenName as string)];
  });
}

const fakeFs = (page: Page): Promise<FakeFs> => page.evaluate(() => (window as unknown as { __fakeFs: () => FakeFs }).__fakeFs());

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
/** 入力欄から離れて、図面へのキーとして押す */
async function press(page: Page, keys: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(keys);
}
const ready = (page: Page) => page.waitForFunction(() => window.__cadDev?.ready() === true, undefined, { timeout: 30_000 });
const order = (page: Page) => page.evaluate(() => window.__cadDev!.entityOrder());
const tables = (page: Page) => page.evaluate(() => window.__cadDev!.tables());

/** OPEN(ファイルを選ぶ画面の偽物で、name を選ぶ) */
async function openFromFakeFs(page: Page, name: string): Promise<void> {
  await page.evaluate((n) => ((window as unknown as Record<string, unknown>).__nextOpenName = n), name);
  await typeCommand(page, "open");
  await expect(page.locator(".status-bar")).toContainText(name, { timeout: 30_000 });
  await ready(page);
  await waitForCoordinates(page);
}

/**
 * 図面を開き直した直後は、表示の準備でカーソルの座標が消える(マウスを動かすまで「-」)。
 * マウスを図面の上で少しずつ動かし、座標が出るまで待つ(座標を読む calibrate の前に)
 */
async function waitForCoordinates(page: Page): Promise<void> {
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("canvasが見つかりません");
  await expect(async () => {
    await page.mouse.move(box.x + box.width / 2 + Math.random() * 20, box.y + box.height / 2);
    await expect(page.locator(".status-bar__coords")).toContainText(/X:\s*-?\d/, { timeout: 200 });
  }).toPass({ timeout: 10_000 });
}

test.describe("project files (Phase 21)", () => {
  test.beforeEach(async ({ page }) => {
    await installFakeFileSystem(page);
  });

  test("#94: NEW → draw → block with an attribute → group → save → close → open again gives the same drawing", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("start-new").click();
    await expect(page.locator(".status-bar")).toContainText("新規図面", { timeout: 30_000 });
    await ready(page);
    expect(await order(page)).toEqual([]);
    expect((await tables(page)).layers).toEqual(["0"]);

    // 線を4本(上の2本はブロック、下の2本はグループにする)
    for (const y of [0, 500, 1500, 2000]) await page.evaluate((yy) => window.__cadDev!.addLine(0, yy, 2000, yy), y);
    await typeCommand(page, "fit");
    const mapping = await calibrate(page);
    // 属性定義(タグ M・問い 型式・既定 CV)を、上の2本の間に置く
    await typeCommand(page, "attdef");
    await typeCommand(page, "M");
    await typeCommand(page, "型式");
    await typeCommand(page, "CV");
    await typeCommand(page, "");
    await click(page, mapping, 900, 250);
    await typeCommand(page, "");
    await expect(log(page)).toContainText("属性定義「M」を追加しました");
    // 上の2本と属性定義で、ブロック Conv を作る
    await click(page, mapping, 1000, 0);
    await click(page, mapping, 1000, 500, ["Control"]);
    await click(page, mapping, 900, 250, ["Control"]);
    await expect(propertyPanel(page)).toContainText("3 entities selected");
    await typeCommand(page, "block");
    await typeCommand(page, "Conv");
    await typeCommand(page, "");
    await click(page, mapping, 0, 0);
    await expect(log(page)).toContainText("ブロック「Conv」を作成しました");
    // 下の2本で、グループ U を作る
    await click(page, mapping, 1000, 1500);
    await click(page, mapping, 1000, 2000, ["Control"]);
    await typeCommand(page, "group");
    await typeCommand(page, "U");
    await expect(log(page)).toContainText("グループ「U」を作りました(2 個の図形)");
    const before = { order: await order(page), tables: await tables(page) };
    expect(before.tables.blocks).toEqual(["Conv"]);
    expect(before.tables.dirty).toBe(true);

    // Ctrl+S: まだ保存先が無いので、名前を付けて保存になる(保存先を選ぶ画面の偽物で drawing1.cadproj)
    await page.evaluate(() => ((window as unknown as Record<string, unknown>).__nextSaveName = "drawing1.cadproj"));
    await press(page, "Control+s");
    await expect(log(page)).toContainText("保存しました: drawing1.cadproj", { timeout: 30_000 });
    await expect(page.locator(".status-bar")).toContainText("drawing1.cadproj");
    expect((await tables(page)).dirty).toBe(false);
    const fs = await fakeFs(page);
    expect(fs.saveDialogs).toBe(1);
    // ZIP(PK)
    expect(fs.files["drawing1.cadproj"].slice(0, 2)).toEqual([0x50, 0x4b]);

    // 閉じて、開き直す
    await typeCommand(page, "close");
    await expect(page.getByTestId("start-new")).toBeVisible();
    await page.evaluate(() => ((window as unknown as Record<string, unknown>).__nextOpenName = "drawing1.cadproj"));
    await page.getByRole("button", { name: "ファイルを選択" }).click();
    await expect(page.locator(".status-bar")).toContainText("drawing1.cadproj", { timeout: 30_000 });
    await ready(page);
    expect(await order(page)).toEqual(before.order);
    expect(await tables(page)).toEqual({ ...before.tables, dirty: false });
    // ブロックの参照を選ぶと、属性の値(既定 CV)が残っている
    await click(page, mapping, 1000, 0);
    await expect(propertyPanel(page)).toContainText("INSERT");
    await expect(propertyPanel(page)).toContainText("CV");
    // 開き直した図面も、編集できる(Undo できる変更)
    await page.evaluate(() => window.__cadDev!.addLine(0, 3000, 2000, 3000));
    expect((await tables(page)).dirty).toBe(true);
  });

  test("Ctrl+S overwrites the opened project without asking (read back and checked); QSAVE on a new drawing asks once", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("start-new").click();
    await ready(page);
    await page.evaluate(() => window.__cadDev!.addLine(0, 0, 100, 0));
    await page.evaluate(() => ((window as unknown as Record<string, unknown>).__nextSaveName = "plan.cadproj"));
    await typeCommand(page, "qsave");
    await expect(log(page)).toContainText("保存しました: plan.cadproj", { timeout: 30_000 });
    // 2回目の上書き保存は、尋ねない
    await page.evaluate(() => window.__cadDev!.addLine(0, 50, 100, 50));
    await press(page, "Control+s");
    await expect.poll(async () => (await fakeFs(page)).writes).toBe(2);
    expect((await fakeFs(page)).saveDialogs).toBe(1);
    expect((await tables(page)).dirty).toBe(false);
    // 名前を付けて保存は、毎回尋ねる。以後の上書きは、新しい名前へ
    await page.evaluate(() => ((window as unknown as Record<string, unknown>).__nextSaveName = "plan-2.cadproj"));
    await press(page, "Control+Shift+s");
    await expect(log(page)).toContainText("保存しました: plan-2.cadproj", { timeout: 30_000 });
    expect((await fakeFs(page)).saveDialogs).toBe(2);
    await expect(page.locator(".status-bar")).toContainText("plan-2.cadproj");

    // 開いたプロジェクト(ファイルを選ぶ画面から)にも、尋ねずに上書きする
    await openFromFakeFs(page, "plan.cadproj");
    expect(await order(page)).toHaveLength(2);
    await page.evaluate(() => window.__cadDev!.addLine(0, 99, 100, 99));
    await press(page, "Control+s");
    await expect(log(page)).toContainText("保存しました: plan.cadproj", { timeout: 30_000 });
    expect((await fakeFs(page)).saveDialogs).toBe(2);
    await openFromFakeFs(page, "plan-2.cadproj");
    expect(await order(page)).toHaveLength(2);
    await openFromFakeFs(page, "plan.cadproj");
    expect(await order(page)).toHaveLength(3);
  });

  test("a project made from a DXF keeps the imported figures editable after opening again; the DXF is never overwritten", async ({ page }) => {
    await openDrawing(page, "factory.dxf", factoryLayoutDxf());
    await ready(page);
    const imported = await order(page);
    // DXF から開いた図面の Ctrl+S は、名前を付けて保存(候補は factory.cadproj)
    await press(page, "Control+s");
    await expect(log(page)).toContainText("保存しました: factory.cadproj", { timeout: 30_000 });
    const fs = await fakeFs(page);
    expect(Object.keys(fs.files)).toEqual(["factory.cadproj"]);

    await openFromFakeFs(page, "factory.cadproj");
    expect(await order(page)).toEqual(imported);
    await expect(log(page)).not.toContainText("取り込んだ図形は、編集できません");
    // 取り込んだ線 (100,100)-(500,100) を選んで削除できる(読み取り専用にならない)
    const mapping = await calibrate(page);
    await click(page, mapping, 300, 100);
    await expect(propertyPanel(page)).toContainText("LINE");
    await press(page, "Delete");
    expect(await order(page)).toHaveLength(imported.length - 1);
    // DXF のブロックの参照の中身(円 (850,500) 半径 20)は、DXF から開いたときと同じく、読み取り専用のまま(削除を断る)
    await click(page, mapping, 850, 520);
    await expect(propertyPanel(page)).toContainText("CIRCLE");
    await press(page, "Delete");
    await expect(log(page)).toContainText("読み取り専用");
    expect(await order(page)).toHaveLength(imported.length - 1);
  });

  test("changing a text style (saved in the project) makes the drawing unsaved; saving clears it, and the style comes back when opened", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("start-new").click();
    await ready(page);
    await page.evaluate(() => window.__cadDev!.addLine(0, 0, 100, 0));
    await page.evaluate(() => ((window as unknown as Record<string, unknown>).__nextSaveName = "style.cadproj"));
    await press(page, "Control+s");
    await expect(log(page)).toContainText("保存しました: style.cadproj", { timeout: 30_000 });
    expect((await tables(page)).dirty).toBe(false);
    await typeCommand(page, "textstyle");
    const italic = page.getByTestId("text-style-italic");
    const wasItalic = await italic.isChecked();
    await italic.click();
    await expect.poll(async () => (await tables(page)).dirty).toBe(true);
    await page.getByTestId("text-style-close").click();
    await press(page, "Control+s");
    await expect.poll(async () => (await fakeFs(page)).writes).toBe(2);
    await expect.poll(async () => (await tables(page)).dirty).toBe(false);
    // スタイルを戻してから開き直すと、保存したスタイルになる
    await typeCommand(page, "textstyle");
    await page.getByTestId("text-style-italic").click();
    await page.getByTestId("text-style-close").click();
    await expect.poll(async () => (await tables(page)).dirty).toBe(true);
    page.once("dialog", (dialog) => void dialog.accept());
    // 同じ名前のファイルなので、開き終わったことは、未保存でなくなったことで確かめる
    await openFromFakeFs(page, "style.cadproj");
    await expect.poll(async () => (await tables(page)).dirty, { timeout: 30_000 }).toBe(false);
    await typeCommand(page, "textstyle");
    await expect(page.getByTestId("text-style-italic")).toBeChecked({ checked: !wasItalic });
  });

  test("#95: unsaved work left by a crash is offered at the next start; restoring opens it as unsaved; 'later' keeps it, 'discard' removes it", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("start-new").click();
    await ready(page);
    for (const y of [0, 100, 200]) await page.evaluate((yy) => window.__cadDev!.addLine(0, yy, 300, yy), y);
    const drawn = await order(page);
    await page.evaluate(() => window.__cadDev!.backupNow());
    // ページが落ちた(正しく閉じた印が付かない): 未保存の確認を出さずに、読み込み直す
    await page.evaluate(() => {
      window.onbeforeunload = null;
    });
    page.on("dialog", (dialog) => void dialog.accept());
    await page.reload();
    await expect(page.getByTestId("recovery-dialog")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("recovery-dialog")).toContainText("前回の作業を復元しますか?");
    await expect(page.getByTestId("recovery-session")).toContainText("新規図面");
    // 後で: 何も消さない(RECOVER で、あとから選べる)
    await page.getByTestId("recovery-later").click();
    await expect(page.getByTestId("recovery-dialog")).toBeHidden();
    await page.getByTestId("start-new").click();
    await ready(page);
    await typeCommand(page, "recover");
    await expect(page.getByTestId("recovery-dialog")).toContainText("自動バックアップから復元");
    await page.getByTestId("recovery-restore").first().click();
    await expect(page.locator(".status-bar")).toContainText("新規図面(復元)", { timeout: 30_000 });
    await ready(page);
    expect(await order(page)).toEqual(drawn);
    expect((await tables(page)).dirty).toBe(true);
    await expect(log(page)).toContainText("バックアップから復元しました");

    // 復元した作業は、次からは自動で尋ねない。破棄すると、一覧からも消える
    await typeCommand(page, "recover");
    await expect(page.getByTestId("recovery-session")).toHaveCount(1);
    await page.getByTestId("recovery-discard").click();
    await expect(page.getByTestId("recovery-dialog")).toBeHidden();
    await typeCommand(page, "recover");
    await expect(log(page)).toContainText("復元できるバックアップはありません");
  });
});
