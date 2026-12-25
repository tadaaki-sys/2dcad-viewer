// 拘束の第 1 段(Phase 34。要件 35)の E2E テスト。
//  - GCHORIZONTAL で線をクリック → 水平になる。線のそばに記号、プロパティに「Constraints」の行
//  - 水平の線の終点のグリップを上へ動かす → 始点も同じ高さへ(Undo 1 回で戻る)
//  - GCPARALLEL で 2 本目を 1 本目に合わせる。1 本目を回すと、2 本目も付いてくる
//  - CONSTRAINTBAR で記号を隠す・出す。DELCONSTRAINT で外す
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { factoryLayoutDxf } from "../src/regression/fixtures";
import { calibrate, hasHueNear, openDrawing, propertyPanel } from "./helpers";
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
/** 選択を外す(コマンド行から抜けてから Esc) */
async function deselect(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Escape");
}
async function undo(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Control+z");
}
const constraints = (page: Page) => page.evaluate(() => window.__cadDev!.constraints());
const MARK_COLOR: [number, number, number] = [0x8a, 0xb4, 0xff];
const CONFLICT_COLOR: [number, number, number] = [0xff, 0x5a, 0x5a];
/** 横の線の中点の、画面で 12px 下(記号の置き場所) */
const markAt = (mapping: Mapping, x: number, y: number) => {
  const p = mapping.toPage({ x, y });
  return { x: p.x, y: p.y + 12 };
};

async function openEditable(page: Page): Promise<Mapping> {
  await openDrawing(page, "factory.dxf", factoryLayoutDxf());
  await page.waitForFunction(() => window.__cadDev?.ready() === true, undefined, { timeout: 30_000 });
  return calibrate(page);
}

test.describe("constraints (Phase 34)", () => {
  test("GCHORIZONTAL makes a line horizontal, shows the mark and the property row; the end grip keeps it horizontal; Undo; CONSTRAINTBAR; DELCONSTRAINT", async ({ page }) => {
    const mapping = await openEditable(page);
    // 少し傾いた線 (20,250)-(120,256)
    const id = await page.evaluate(() => window.__cadDev!.addLine(20, 250, 120, 256));
    await typeCommand(page, "gchorizontal");
    await expect(log(page)).toContainText("水平にする線をクリックしてください");
    await click(page, mapping, 70, 253);
    await expect(log(page)).toContainText("水平の拘束を付けました(K1)");
    expect(await constraints(page)).toEqual([{ id: "K1", kind: "horizontal", entities: [id] }]);

    // 選ぶと、プロパティに拘束の行。始点を中心に回して水平(長さは保つ)
    await page.keyboard.press("Escape");
    await click(page, mapping, 70, 250);
    await expect(propertyPanel(page)).toContainText(/Constraints\s*水平\(K1\)/);
    await expect(propertyPanel(page)).toContainText(/Start X\/Y\s*20\.0 mm, 250\.0 mm/);
    await expect(propertyPanel(page)).toContainText(/End X\/Y\s*120\.2 mm, 250\.0 mm/);
    await expect.poll(() => hasHueNear(page, markAt(mapping, 70.09, 250), MARK_COLOR, 6)).toBe(true);

    // 終点のグリップを上へ → 始点も同じ高さ
    await click(page, mapping, 120.18, 250);
    await expect(log(page)).toContainText("グリップの新しい位置を指示してください");
    await typeCommand(page, "150,280");
    await expect(log(page)).toContainText("拘束を保つため、線 1 本の向きを直しました");
    await expect(propertyPanel(page)).toContainText(/Start X\/Y\s*20\.0 mm, 280\.0 mm/);
    await expect(propertyPanel(page)).toContainText(/End X\/Y\s*150\.0 mm, 280\.0 mm/);
    await undo(page);
    await expect(propertyPanel(page)).toContainText(/Start X\/Y\s*20\.0 mm, 250\.0 mm/);

    // 記号を隠す・出す
    await typeCommand(page, "constraintbar");
    await expect(log(page)).toContainText("拘束の記号を隠しました");
    await expect.poll(() => hasHueNear(page, markAt(mapping, 70.09, 250), MARK_COLOR, 6)).toBe(false);
    await typeCommand(page, "constraintbar");
    await expect(log(page)).toContainText("拘束の記号を出しました");
    await expect.poll(() => hasHueNear(page, markAt(mapping, 70.09, 250), MARK_COLOR, 6)).toBe(true);

    // 選んだままの線の拘束を外す
    await expect(propertyPanel(page)).toContainText("LINE");
    await typeCommand(page, "delconstraint");
    await expect(log(page)).toContainText("拘束 1 個を外しました");
    expect(await constraints(page)).toEqual([]);
    await expect(propertyPanel(page)).not.toContainText("Constraints");
  });

  test("GCPARALLEL aligns the second line; rotating the first brings the second along in one Undo step; a conflicting constraint is refused", async ({ page }) => {
    const mapping = await openEditable(page);
    const [first, second] = await page.evaluate(() => [window.__cadDev!.addLine(20, 250, 120, 250), window.__cadDev!.addLine(20, 300, 120, 330)]);
    await typeCommand(page, "gcparallel");
    await click(page, mapping, 70, 250);
    await expect(log(page)).toContainText("合わせる線");
    await click(page, mapping, 70, 315);
    await expect(log(page)).toContainText("平行の拘束を付けました(K1)");
    expect(await constraints(page)).toEqual([{ id: "K1", kind: "parallel", entities: [first, second] }]);

    // 2 本目は、始点 (20,300) を中心に回って横になる(長さ 104.4)
    await page.keyboard.press("Escape");
    await click(page, mapping, 70, 300);
    await expect(propertyPanel(page)).toContainText(/End X\/Y\s*124\.4 mm, 300\.0 mm/);

    // 1 本目を (120,250) を中心に 90° 回す → 2 本目も縦に(始点 (20,300) を中心に)
    await page.keyboard.press("Escape");
    await click(page, mapping, 70, 250);
    await typeCommand(page, "rotate");
    await typeCommand(page, "120,250");
    await typeCommand(page, "90");
    await expect(log(page)).toContainText("拘束を保つため、線 1 本の向きを直しました");
    const lines = await page.evaluate(() => window.__cadDev!.entityOrder());
    expect(lines).toContain(second);
    await page.keyboard.press("Escape");
    await click(page, mapping, 20, 350);
    await expect(propertyPanel(page)).toContainText(/Start X\/Y\s*20\.0 mm, 300\.0 mm/);
    await expect(propertyPanel(page)).toContainText(/End X\/Y\s*20\.0 mm, 404\.4 mm/);
    await expect(propertyPanel(page)).toContainText(/Constraints\s*平行・線/);
    await undo(page);
    await expect(propertyPanel(page)).toContainText(/End X\/Y\s*124\.4 mm, 300\.0 mm/);

    // 1 本目が水平・2 本目が垂直は、平行と矛盾する
    await typeCommand(page, "gchorizontal");
    await click(page, mapping, 70, 250);
    await expect(log(page)).toContainText("水平の拘束を付けました(K2)");
    await typeCommand(page, "gcvertical");
    await click(page, mapping, 70, 300);
    await expect(log(page)).toContainText("垂直の拘束を付けられません");
    expect((await constraints(page)).map((c) => c.id)).toEqual(["K1", "K2"]);
  });
});

test.describe("constraints, stage 2 (Phase 35)", () => {
  test("GCCONCENTRIC moves the second circle onto the first; moving the first brings the second along (one Undo step); the mark ◎ is drawn", async ({ page }) => {
    const mapping = await openEditable(page);
    const [first, second] = await page.evaluate(() => [window.__cadDev!.addCircle(60, 300, 20), window.__cadDev!.addCircle(120, 320, 8)]);
    await typeCommand(page, "gcconcentric");
    await expect(log(page)).toContainText("基準の円・円弧をクリックしてください");
    await click(page, mapping, 80, 300);
    await click(page, mapping, 128, 320);
    await expect(log(page)).toContainText("同心の拘束を付けました(K1)");
    expect(await constraints(page)).toEqual([{ id: "K1", kind: "concentric", entities: [first, second] }]);
    // 円の上(外側)に記号
    const top = mapping.toPage({ x: 60, y: 320 });
    await expect.poll(() => hasHueNear(page, { x: top.x, y: top.y - 12 }, MARK_COLOR, 8)).toBe(true);

    // 1 つ目を MOVE で動かす → 2 つ目も付いてくる
    await page.keyboard.press("Escape");
    await click(page, mapping, 80, 300);
    await typeCommand(page, "move");
    await typeCommand(page, "60,300");
    await typeCommand(page, "90,280");
    await expect(log(page)).toContainText("拘束を保つため、図形 1 個を直しました");
    // 1 つ目(選んだまま)の中心のグリップと重ならないよう、選択を外してから 2 つ目を選ぶ
    await deselect(page);
    await expect(propertyPanel(page)).not.toContainText("CIRCLE");
    await click(page, mapping, 98, 280);
    await expect(propertyPanel(page)).toContainText(/Radiuss*8.0 mm/);
    await expect(propertyPanel(page)).toContainText(/Center X\/Y\s*90\.0 mm, 280\.0 mm/);
    await expect(propertyPanel(page)).toContainText(/Constraints\s*同心・円/);
    await undo(page);
    await expect(propertyPanel(page)).toContainText(/Center X\/Y\s*60\.0 mm, 300\.0 mm/);
  });

  test("GCCOINCIDENT joins the end of one line to the start of another; grip-editing the shared corner moves both lines", async ({ page }) => {
    const mapping = await openEditable(page);
    const [first, second] = await page.evaluate(() => [window.__cadDev!.addLine(20, 250, 100, 250), window.__cadDev!.addLine(110, 260, 110, 320)]);
    await typeCommand(page, "gccoincident");
    await click(page, mapping, 95, 250);
    await expect(log(page)).toContainText(`基準は ${first} の終点`);
    await click(page, mapping, 110, 265);
    await expect(log(page)).toContainText("一致の拘束を付けました(K1)");
    expect(await constraints(page)).toEqual([{ id: "K1", kind: "coincident", entities: [first, second], points: ["end", "start"] }]);
    // 2 本目の始点が、1 本目の終点 (100,250) へ
    await page.keyboard.press("Escape");
    await click(page, mapping, 105, 300);
    await expect(propertyPanel(page)).toContainText(/Start X\/Y\s*100\.0 mm, 250\.0 mm/);
    await expect(propertyPanel(page)).toContainText(/Constraints\s*一致\(始点\)・線 .* の終点\(K1\)/);

    // 1 本目の終点のグリップを (130,240) へ → 2 本目の始点も付いてくる
    await page.keyboard.press("Escape");
    await click(page, mapping, 60, 250);
    await click(page, mapping, 100, 250);
    await typeCommand(page, "130,240");
    await expect(log(page)).toContainText("拘束を保つため、図形 1 個を直しました");
    await page.keyboard.press("Escape");
    await click(page, mapping, 120, 290);
    await expect(propertyPanel(page)).toContainText(/Start X\/Y\s*130\.0 mm, 240\.0 mm/);
    await expect(propertyPanel(page)).toContainText(/End X\/Y\s*110\.0 mm, 320\.0 mm/);
  });
});

test.describe("constraints, stage 3: driving dimensions (Phase 36)", () => {
  test("DIMCONSTRAINT makes an associative aligned dimension driving; a new value stretches the line and the dimension follows; the mark 駆動 is drawn; one Undo step", async ({ page }) => {
    const mapping = await openEditable(page);
    const lineId = await page.evaluate(() => window.__cadDev!.addLine(20, 250, 100, 250));
    // 端点を入力して描いた寸法は、線に関連付く
    await typeCommand(page, "dimaligned");
    await typeCommand(page, "20,250");
    await typeCommand(page, "100,250");
    await typeCommand(page, "60,230");
    await typeCommand(page, "dcon");
    await expect(log(page)).toContainText("駆動寸法にする寸法");
    await click(page, mapping, 60, 230);
    await expect(log(page)).toContainText("を駆動寸法にします");
    await typeCommand(page, "120");
    await expect(log(page)).toContainText("駆動寸法にしました(K1。値 120");
    const [constraint] = await constraints(page);
    expect(constraint).toMatchObject({ kind: "dimension", value: 120 });
    expect(constraint.entities[1]).toBe(lineId);
    // 線の終点が 140,250 へ
    await deselect(page);
    await click(page, mapping, 50, 250);
    await expect(propertyPanel(page)).toContainText(/End X\/Y\s*140\.0 mm, 250\.0 mm/);
    await expect(propertyPanel(page)).toContainText(/Constraints\s*寸法 .* = 120/);
    // 印は、寸法の数値の手前(左)。数値は寸法線の中央(80,230)の上
    const text = mapping.toPage({ x: 80, y: 230 });
    await expect.poll(() => hasHueNear(page, { x: text.x - 30, y: text.y - 10 }, MARK_COLOR, 30)).toBe(true);

    // プロパティ欄で値を変える(寸法を選ぶ)
    await deselect(page);
    await click(page, mapping, 60, 230);
    const field = page.getByTestId("property-driving-value");
    await expect(field).toHaveValue("120");
    await field.fill("90");
    await field.press("Enter");
    await deselect(page);
    await click(page, mapping, 50, 250);
    await expect(propertyPanel(page)).toContainText(/End X\/Y\s*110\.0 mm, 250\.0 mm/);
    await undo(page);
    await expect(propertyPanel(page)).toContainText(/End X\/Y\s*140\.0 mm, 250\.0 mm/);
  });
});

test.describe("constraints, conflict detection (Phase 37)", () => {
  test("a refused constraint lists the conflicting set and draws its marks red; Esc clears; DELCONSTRAINT removes one by number", async ({ page }) => {
    const mapping = await openEditable(page);
    await page.evaluate(() => [window.__cadDev!.addLine(20, 250, 120, 250), window.__cadDev!.addLine(20, 300, 120, 300)]);
    await typeCommand(page, "gchorizontal");
    await click(page, mapping, 70, 250);
    await expect(log(page)).toContainText("水平の拘束を付けました(K1)");
    await typeCommand(page, "gcparallel");
    await click(page, mapping, 70, 250);
    await click(page, mapping, 70, 300);
    await expect(log(page)).toContainText("平行の拘束を付けました(K2)");
    await expect.poll(() => hasHueNear(page, markAt(mapping, 70, 250), MARK_COLOR, 12)).toBe(true);

    // 2 本目を垂直に → 断る。食い違う組(K1・K2・付けようとした K3)を知らせ、K1・K2 の記号を赤く
    await typeCommand(page, "gcvertical");
    await click(page, mapping, 70, 300);
    await expect(log(page)).toContainText("垂直の拘束を付けられません");
    await expect(log(page)).toContainText(/食い違う拘束\(この解き方では満たせない組\): K1\(水平・線 .+\)、K2\(平行・線 .+・線 .+\)、K3\(垂直・線 .+。今回付ける拘束\)/);
    expect(await page.evaluate(() => window.__cadDev!.constraintConflict())).toEqual(["K1", "K2", "K3"]);
    await expect.poll(() => hasHueNear(page, markAt(mapping, 70, 250), CONFLICT_COLOR, 12)).toBe(true);

    // Esc で消える
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Escape");
    await expect.poll(() => page.evaluate(() => window.__cadDev!.constraintConflict())).toBeNull();
    await expect.poll(() => hasHueNear(page, markAt(mapping, 70, 250), CONFLICT_COLOR, 12)).toBe(false);

    // 番号で 1 つだけ外す(図形は選ばない)
    await typeCommand(page, "delconstraint");
    await expect(log(page)).toContainText("外す拘束の番号");
    await typeCommand(page, "K1");
    await expect(log(page)).toContainText("拘束 K1 を外しました");
    expect((await constraints(page)).map((c) => c.id)).toEqual(["K2"]);
    // こんどは垂直を付けられる(平行の相手も縦になる)
    await typeCommand(page, "gcvertical");
    await click(page, mapping, 70, 300);
    await expect(log(page)).toContainText("垂直の拘束を付けました(K3)");
  });
});
