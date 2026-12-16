// パラメトリックなブロック(Phase 27a・27b。要件 42)の E2E テスト。
//  - CONVEYOR で標準コンベヤを置く(長さ・幅 → 尾端の中心 → 向き)。定義と参照の追加は Undo の 1 段階
//  - 置いたコンベヤを選び、プロパティ欄で L・W を変える(拡大縮小ではなく伸び縮み。属性 L・W も変わる)。Undo・Redo
//  - 範囲の外の値は断られ、欄は元の値に戻る
//  - DXF の書き出しの画面に、パラメータは保たれない知らせが出る
//  - (27b)自分のブロックに BPARAMETER でパラメータを付け、BEDIT の中の BRULE で部品のきまりを決め、ライブラリに登録して、別の図面に置いても同じに伸び縮みする
//  - (27b)BPARAMETER で範囲を変える・削除する(Undo で戻る)
//  - (28a)MACHINE で機械(平面・正面・側面の 3 つの図)を置き、どの図で L を変えても 3 つとも連動する(Undo は 1 段階)。3 つはグループで、1 つを消すと機械から外れる
//  - (28b)MSHOW・機械のパネルで、図ごとに表示/非表示(非表示の図は見えず、Undo で戻る)。MOVE で個別に動かした図を、MALIGN で規則の位置へ戻す(Undo は 1 段階)
//  - (27c)選んだコンベヤの L のグリップ(形の端のひし形)をつかんで、値を打つ・位置をクリックして、L を変える(Undo は 1 段階。範囲の外の値は断られる)
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { factoryLayoutDxf } from "../src/regression/fixtures";
import { calibrate, openDrawing, propertyPanel } from "./helpers";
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

/** 見本図面を開いて編集できる状態にし、L 字の2本の線 (20,250)-(120,250)・(20,250)-(20,290) から、ブロック「Conv」(基準点 (20,250))を作る */
async function openWithBlock(page: Page): Promise<Mapping> {
  await openDrawing(page, "factory.dxf", factoryLayoutDxf());
  await ready(page);
  const mapping = await calibrate(page);
  await page.evaluate(() => window.__cadDev!.addLine(20, 250, 120, 250));
  await page.evaluate(() => window.__cadDev!.addLine(20, 250, 20, 290));
  await click(page, mapping, 70, 250);
  await page.keyboard.down("Control");
  await click(page, mapping, 20, 280);
  await page.keyboard.up("Control");
  await expect(propertyPanel(page)).toContainText("2 entities selected");
  await typeCommand(page, "block");
  await typeCommand(page, "Conv");
  await typeCommand(page, "");
  await click(page, mapping, 20, 250);
  await expect(log(page)).toContainText("ブロック「Conv」を作成しました(2 個の図形)");
  await click(page, mapping, 900, 330);
  return mapping;
}

/** BPARAMETER で、ブロック「Conv」に、X 方向・終端・伸縮線 x=70・作図した長さ 100・範囲 50〜1000 の L を付ける */
async function addLength(page: Page, mapping: Mapping): Promise<void> {
  await typeCommand(page, "bparameter");
  await expect(log(page)).toContainText("ブロックの参照をクリックしてください");
  await click(page, mapping, 70, 250);
  await expect(log(page)).toContainText("パラメータの名前を入力してください");
  await typeCommand(page, "l");
  await typeCommand(page, "x");
  await typeCommand(page, "e");
  await typeCommand(page, "70,270");
  await typeCommand(page, "100");
  await typeCommand(page, "50");
  await typeCommand(page, "1000");
  await expect(log(page)).toContainText("ブロック「Conv」にパラメータ「L」を追加しました");
}

test.describe("parametric blocks of your own (Phase 27b)", () => {
  test("BPARAMETER adds L; the property panel stretches it; BRULE (inside BEDIT) fixes a part; the library keeps the settings for another drawing", async ({ page }) => {
    const mapping = await openWithBlock(page);
    await addLength(page, mapping);
    expect((await history(page)).nextUndoLabel).toBe("ブロック「Conv」にパラメータ「L」を追加");
    // 追加しても、置いた参照の形は変わらない。選ぶと、プロパティ欄に L が出る
    let [conv] = await inserts(page);
    expect(conv).toMatchObject({ block: "Conv", parametric: true });
    expect(conv.bounds![2]).toBeCloseTo(120, 6);
    await click(page, mapping, 70, 250);
    await expect(propertyPanel(page)).toContainText("Parameter L100");
    await page.getByTestId("property-parameter-L").fill("300");
    await page.getByTestId("property-parameter-L").press("Enter");
    await expect(propertyPanel(page)).toContainText("Parameter L300");
    [conv] = await inserts(page);
    expect(conv.bounds![2]).toBeCloseTo(320, 6);
    await click(page, mapping, 900, 330);

    // BEDIT の中で、2本の線の X 方向を「固定」にして、BCLOSE で保存する
    await typeCommand(page, "bedit");
    await typeCommand(page, "Conv");
    await expect(page.getByTestId("block-editor-banner")).toContainText("ブロック編集中: Conv");
    // 編集用の図面は、全体が見える大きさに変わるので、座標の対応を取り直して、2本の線を選ぶ
    await page.mouse.move(600, 300);
    await page.waitForTimeout(300);
    const editing = await calibrate(page);
    await click(page, editing, 70, 250);
    await page.keyboard.down("Control");
    await click(page, editing, 20, 280);
    await page.keyboard.up("Control");
    await expect(propertyPanel(page)).toContainText("2 entities selected");
    await typeCommand(page, "brule");
    await expect(log(page)).toContainText("X 方向のきまりを選んでください");
    await typeCommand(page, "f");
    await expect(log(page)).toContainText("2 個の部品のきまりを決めました(X=動かさない)");
    await typeCommand(page, "bclose");
    await typeCommand(page, "");
    await expect(log(page)).toContainText("ブロック「Conv」を保存しました");
    // L = 300 のまま、横の線は伸びない(縦の線は、伸縮線の手前なので、もともと動かない)
    [conv] = await inserts(page);
    expect(conv.parameters).toEqual({ L: 300 });
    expect(conv.bounds![2]).toBeCloseTo(120, 6);

    // ライブラリに登録して、別の図面に置く。設定(パラメータ・きまり)も一緒に来る
    await typeCommand(page, "blocks");
    await page.getByTestId("block-register-Conv").click();
    await expect(page.getByTestId("block-panel-result")).toContainText("ブロック「Conv」をライブラリに登録しました");
    await expect(page.getByTestId("block-panel-result")).not.toContainText("ライブラリには入りません");
    await page.getByTestId("block-panel-close").click();

    await openDrawing(page, "factory.dxf", factoryLayoutDxf());
    // ブロック編集の保存の前の自動バックアップが残っているので、開き直すと、復元の確認が出る(「後で」で閉じる)
    const later = page.getByRole("button", { name: "後で" });
    if (await later.isVisible({ timeout: 2000 }).catch(() => false)) await later.click();
    await ready(page);
    const fresh = await calibrate(page);
    await typeCommand(page, "blocklib");
    await page.getByTestId("library-insert-Conv").click();
    await expect(log(page)).toContainText("「Conv」の挿入点");
    await typeCommand(page, "300,250");
    await typeCommand(page, "");
    await typeCommand(page, "");
    await expect(log(page)).toContainText("ライブラリから、ブロック「Conv」を挿入しました");
    [conv] = await inserts(page);
    expect(conv).toMatchObject({ block: "Conv", parametric: true });
    expect(conv.bounds![0]).toBeCloseTo(300, 6);
    expect(conv.bounds![2]).toBeCloseTo(400, 6);
    await click(page, fresh, 350, 250);
    await expect(propertyPanel(page)).toContainText("Parameter L100");
    await page.getByTestId("property-parameter-L").fill("300");
    await page.getByTestId("property-parameter-L").press("Enter");
    await expect(propertyPanel(page)).toContainText("Parameter L300");
    [conv] = await inserts(page);
    // 「固定」にした横の線は、置き直した図面でも伸びない
    expect(conv.bounds![2]).toBeCloseTo(400, 6);
  });

  test("BPARAMETER changes the range (a value outside is refused) and deletes the parameter (the reference returns to the drawn size); Undo brings it back", async ({ page }) => {
    const mapping = await openWithBlock(page);
    await addLength(page, mapping);
    await click(page, mapping, 70, 250);
    await page.getByTestId("property-parameter-L").fill("300");
    await page.getByTestId("property-parameter-L").press("Enter");
    await expect(propertyPanel(page)).toContainText("Parameter L300");
    await click(page, mapping, 900, 330);

    // 範囲を 50〜200 にしようとすると、L = 300 の参照があるので断られる。50〜500 にはできる
    await typeCommand(page, "bparameter");
    await click(page, mapping, 70, 250);
    await typeCommand(page, "L");
    await typeCommand(page, "r");
    await typeCommand(page, "");
    await typeCommand(page, "200");
    await expect(log(page)).toContainText("範囲の外の値を持つ参照が 1 個あります");
    await typeCommand(page, "bparameter");
    await click(page, mapping, 70, 250);
    await typeCommand(page, "L");
    await typeCommand(page, "r");
    await typeCommand(page, "");
    await typeCommand(page, "500");
    await expect(log(page)).toContainText("パラメータ「L」の範囲を 50〜500 にしました");

    // 削除: 確認(N は何もしない)→ Y で削除。参照は作図した長さの形に戻る
    await typeCommand(page, "bparameter");
    await click(page, mapping, 70, 250);
    await typeCommand(page, "L");
    await typeCommand(page, "d");
    await expect(log(page)).toContainText("寸法を変えてある参照 1 個は、作図した長さの形に戻ります");
    await typeCommand(page, "y");
    await expect(log(page)).toContainText("ふつうのブロックに戻りました");
    let [conv] = await inserts(page);
    expect(conv.parametric).toBe(false);
    expect(conv.bounds![2]).toBeCloseTo(120, 6);
    await press(page, "Control+z");
    await expect(log(page)).toContainText("元に戻しました: ブロック「Conv」のパラメータ「L」を削除");
    [conv] = await inserts(page);
    expect(conv.parametric).toBe(true);
    expect(conv.parameters).toEqual({ L: 300 });
    expect(conv.bounds![2]).toBeCloseTo(320, 6);
  });
});

test.describe("parameter grips (Phase 27c)", () => {
  test("the L grip at the end of the conveyor: a typed value sets L, a click moves the end, an out-of-range value is refused; each is one Undo step", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("start-new").click();
    await expect(page.locator(".status-bar")).toContainText("新規図面", { timeout: 30_000 });
    await ready(page);
    await typeCommand(page, "conveyor");
    await typeCommand(page, "3000");
    await typeCommand(page, "");
    await typeCommand(page, "0,0");
    await typeCommand(page, "");
    await expect(log(page)).toContainText("コンベヤ(L=3000・W=600)を置きました");
    await typeCommand(page, "fit");
    const mapping = await calibrate(page);
    await click(page, mapping, 1000, 300); // 上のフレームの縁
    await expect(propertyPanel(page)).toContainText("Parameter L3000");

    // L のグリップは、形の右端(範囲の中央の高さ)にある
    const gripAt = async () => {
      const [insert] = await inserts(page);
      return { x: insert.bounds![2], y: (insert.bounds![1] + insert.bounds![3]) / 2 };
    };
    // 位置のクリック: 形の端が、クリックした位置のあたりへ動く(ここでは、短くする)
    let grip = await gripAt();
    await click(page, mapping, grip.x, grip.y);
    await expect(log(page)).toContainText("L の新しい位置を指示するか、値を入力してください(いま 3000、範囲 1000〜100000");
    await click(page, mapping, 2000, grip.y);
    await expect(log(page)).toContainText("の寸法を変更しました(L=");
    let [placed] = await inserts(page);
    expect(placed.parameters!.L).toBeGreaterThan(1800);
    expect(placed.parameters!.L).toBeLessThan(2200);
    await press(page, "Control+z");
    [placed] = await inserts(page);
    expect(placed.parameters ?? {}).toEqual({});
    expect(placed.bounds![2]).toBeCloseTo(3000, 6);

    // 値を打つ: 新しい値そのもの(属性 L も変わる)
    grip = await gripAt();
    await click(page, mapping, grip.x, grip.y);
    await typeCommand(page, "5000");
    await expect(log(page)).toContainText("コンベヤ_標準 の寸法を変更しました(L=5000)");
    [placed] = await inserts(page);
    expect(placed.parameters).toEqual({ L: 5000 });
    expect(placed.attributes).toMatchObject({ L: "5000" });
    expect(placed.bounds![2]).toBeCloseTo(5000, 6);
    await expect(propertyPanel(page)).toContainText("Parameter L5000");

    // 範囲の外の値は、断られる(値は変わらない)。図形が広がったので、全体表示し直す
    await typeCommand(page, "fit");
    const refit = await calibrate(page);
    grip = await gripAt();
    await click(page, refit, grip.x, grip.y);
    await expect(log(page)).toContainText("いま 5000");
    await typeCommand(page, "200000");
    await expect(log(page)).toContainText("L は 1000〜100000 にしてください");
    [placed] = await inserts(page);
    expect(placed.parameters).toEqual({ L: 5000 });

    // Undo は 1 段階
    await press(page, "Escape");
    await press(page, "Control+z");
    [placed] = await inserts(page);
    expect(placed.parameters ?? {}).toEqual({});
    expect(placed.bounds![2]).toBeCloseTo(3000, 6);
  });
});

test.describe("machine: three views (Phase 28a)", () => {
  test("MACHINE places the top, front and side views; L changed in one view changes all three as ONE Undo step; deleting a view leaves the others", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("start-new").click();
    await expect(page.locator(".status-bar")).toContainText("新規図面", { timeout: 30_000 });
    await ready(page);

    // 長さ 3000・幅 Enter(600)・隙間 Enter(600)・正面図の基点 (0,0)
    await typeCommand(page, "machine");
    await expect(log(page)).toContainText("長さ L を入力してください");
    await typeCommand(page, "3000");
    await typeCommand(page, "");
    await typeCommand(page, "");
    await expect(log(page)).toContainText("正面図の基点(尾端の床の位置)を指示してください");
    await typeCommand(page, "0,0");
    await expect(log(page)).toContainText("機械「機械1」(L=3000・W=600)を置きました");
    const machines = await page.evaluate(() => window.__cadDev!.machines());
    expect(machines).toHaveLength(1);
    expect(machines[0]).toMatchObject({ name: "機械1", gap: 600 });
    let all = await inserts(page);
    expect(all.map((i) => i.block).sort()).toEqual(["コンベヤ_側面", "コンベヤ_標準", "コンベヤ_正面"].sort());
    const byBlock = (name: string) => all.find((i) => i.block === name)!;
    expect(byBlock("コンベヤ_正面").position).toEqual({ x: 0, y: 0 });
    // 第三角法: 正面図の真上に平面図、右に側面図
    expect(byBlock("コンベヤ_標準").position.x).toBe(0);
    expect(byBlock("コンベヤ_標準").position.y).toBe(800 + 600 + 300);
    expect(byBlock("コンベヤ_側面").position).toEqual({ x: 3000 + 600 + 300, y: 0 });
    expect((await history(page)).nextUndoLabel).toBe("機械「機械1」(L=3000・W=600)を置く");

    // 正面図を選んで、L を 5000 に: 平面図・側面図も連動(Undo は 1 段階)
    await typeCommand(page, "fit");
    const mapping = await calibrate(page);
    const front = byBlock("コンベヤ_正面");
    // 3 つの図はグループなので、1 つずつ選べるように、グループ単位の選択を切る
    await typeCommand(page, "pickstyle");
    await click(page, mapping, 1500, front.position.y + 800); // 正面図のフレームの上の縁
    await expect(propertyPanel(page)).toContainText("Parameter L3000");
    await page.getByTestId("property-parameter-L").fill("5000");
    await page.getByTestId("property-parameter-L").press("Enter");
    await expect(propertyPanel(page)).toContainText("Parameter L5000");
    all = await inserts(page);
    expect(byBlock("コンベヤ_標準").parameters).toEqual({ L: 5000 });
    expect(byBlock("コンベヤ_正面").parameters).toEqual({ L: 5000 });
    expect(byBlock("コンベヤ_側面").position.x).toBeCloseTo(3000 + 2000 + 600 + 300, 6);
    expect(byBlock("コンベヤ_標準").attributes).toMatchObject({ L: "5000" });
    expect(byBlock("コンベヤ_正面").attributes).toMatchObject({ L: "5000" });
    expect((await history(page)).nextUndoLabel).toContain("寸法を変更");
    await press(page, "Control+z");
    all = await inserts(page);
    expect(byBlock("コンベヤ_標準").parameters ?? {}).toEqual({});
    expect(byBlock("コンベヤ_側面").position.x).toBeCloseTo(3900, 6);
    expect((await history(page)).nextUndoLabel).toBe("機械「機械1」(L=3000・W=600)を置く");
    await press(page, "Control+y");
    all = await inserts(page);
    expect(byBlock("コンベヤ_側面").position.x).toBeCloseTo(5900, 6);

    // 側面図を削除すると、機械には、ほかの 2 つが残る(Undo で、3 つに戻る)
    await page.evaluate((id) => window.__cadDev!.removeEntity(id), byBlock("コンベヤ_側面").id);
    expect(Object.keys((await page.evaluate(() => window.__cadDev!.machines()))[0].views).sort()).toEqual(["front", "top"]);
    await press(page, "Control+z");
    expect(Object.keys((await page.evaluate(() => window.__cadDev!.machines()))[0].views).sort()).toEqual(["front", "side", "top"]);
  });
});

test.describe("machine: show / hide and align (Phase 28b)", () => {
  test("MSHOW hides a view (the panel shows it unchecked, Undo brings it back); MOVE offsets a view and MALIGN puts it back as ONE Undo step", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("start-new").click();
    await expect(page.locator(".status-bar")).toContainText("新規図面", { timeout: 30_000 });
    await ready(page);
    await typeCommand(page, "machine");
    await typeCommand(page, "3000");
    await typeCommand(page, "");
    await typeCommand(page, "");
    await typeCommand(page, "0,0");
    await expect(log(page)).toContainText("機械「機械1」(L=3000・W=600)を置きました");
    const byBlock = async (name: string) => (await inserts(page)).find((i) => i.block === name)!;

    // MSHOW: 機械の名前は Enter(1台だけ)、側面図(S)を非表示
    await typeCommand(page, "mshow");
    await expect(log(page)).toContainText("機械の名前を入力してください");
    await typeCommand(page, "");
    await expect(log(page)).toContainText("平面図=表示・正面図=表示・側面図=表示");
    await typeCommand(page, "s");
    await expect(log(page)).toContainText("機械「機械1」の側面図を非表示にしました");
    expect(await byBlock("コンベヤ_側面")).toMatchObject({ machineHidden: true, bounds: null });
    expect((await byBlock("コンベヤ_正面")).machineHidden).toBe(false);
    expect((await history(page)).nextUndoLabel).toBe("機械「機械1」の側面図を非表示");

    // 機械のパネル: 側面図のチェックが外れている。チェックで表示に戻す
    await typeCommand(page, "machines");
    await expect(page.getByTestId("machine-panel")).toBeVisible();
    await expect(page.getByTestId("machine-view-機械1-side")).not.toBeChecked();
    await expect(page.getByTestId("machine-view-機械1-front")).toBeChecked();
    await page.getByTestId("machine-view-機械1-side").check();
    await expect(page.getByTestId("machine-panel-result")).toContainText("機械「機械1」の側面図を表示にしました");
    expect((await byBlock("コンベヤ_側面")).machineHidden).toBe(false);
    expect((await byBlock("コンベヤ_側面")).bounds).not.toBeNull();
    // 再び非表示 → Undo(パネルを開いたまま、Ctrl+Z)
    await page.getByTestId("machine-view-機械1-side").uncheck();
    expect((await byBlock("コンベヤ_側面")).machineHidden).toBe(true);
    await press(page, "Control+z");
    expect((await byBlock("コンベヤ_側面")).machineHidden).toBe(false);
    // 投影基準線のチェック(表示専用。図面は変わらない)
    await page.getByTestId("machine-guides").check();
    await expect(page.getByTestId("machine-guides")).toBeChecked();
    expect((await history(page)).nextUndoLabel).toBe("機械「機械1」の側面図を表示");
    await page.getByTestId("machine-panel-close").click();

    // 平面図だけを個別に動かす(グループ単位の選択を切って、平面図のフレームをクリック → MOVE)
    const top = await byBlock("コンベヤ_標準");
    await typeCommand(page, "fit");
    const mapping = await calibrate(page);
    await typeCommand(page, "pickstyle");
    await click(page, mapping, 1500, top.position.y + 300);
    await typeCommand(page, "move");
    await typeCommand(page, "0,0");
    await typeCommand(page, "@120,40");
    await expect(log(page)).toContainText("図形を移動しました");
    const moved = await byBlock("コンベヤ_標準");
    expect(moved.position.x).toBeCloseTo(top.position.x + 120, 6);
    expect(moved.position.y).toBeCloseTo(top.position.y + 40, 6);

    // MALIGN(規則の位置へ): 平面図が戻り、正面・側面は動かない。Undo は 1 段階
    const sideBefore = await byBlock("コンベヤ_側面");
    await typeCommand(page, "malign");
    await typeCommand(page, "");
    await expect(log(page)).toContainText("規則の位置へ(R)/投影基準線だけ(P)");
    await typeCommand(page, "r");
    await expect(log(page)).toContainText("機械「機械1」を整列(平面図を規則の位置へ)しました");
    const aligned = await byBlock("コンベヤ_標準");
    expect(aligned.position.x).toBeCloseTo(top.position.x, 6);
    expect(aligned.position.y).toBeCloseTo(top.position.y, 6);
    expect((await byBlock("コンベヤ_側面")).position).toEqual(sideBefore.position);
    await press(page, "Control+z");
    expect((await byBlock("コンベヤ_標準")).position.x).toBeCloseTo(top.position.x + 120, 6);
  });
});
