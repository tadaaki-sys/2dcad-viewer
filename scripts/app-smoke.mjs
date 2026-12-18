// Windows アプリ(Tauri 2。Phase 30b)の自動テスト。インストールしたアプリを起動し、WebView2 のリモートデバッグに Playwright をつないで確かめる。
//
// 使い方(リポジトリのフォルダーで):
//   node scripts/app-smoke.mjs                       見本の図面だけで確かめる
//   node scripts/app-smoke.mjs --real 3,4            手元の実図面(regression-local/manifest.json の #3・#4)も確かめる
//   node scripts/app-smoke.mjs --exe "<cad2d.exe のパス>"   インストール先が既定と違うとき
//
// 確かめること:
//   1. 起動して最初の画面が出る。画面のセキュリティ設定(CSP)を受け取り、効いている(後から足したスクリプトが止められる)。File System Access API が使える
//   2. 未保存の変更があるとき、ウィンドウを閉じる操作で確認が出て、「キャンセル」で閉じない
//   3. 図面を開く → プロジェクトに保存 → 閉じる → 開き直す(図形数が一致する)。PDF と DXF の書き出し(工場の見本の図面)
//   4. 未保存の変更がないとき、ウィンドウを閉じる操作で、確認なしにアプリが終わる
//   5. 途中で、画面のエラーと CSP の違反が 1 件も出ない
//
// 保存先は、画面の中だけの仮の保存先に置き換える(本物の保存画面は、手で確かめる)。
// 実図面の名前・中身は出力しない(#n と図形数・時間だけ)。実図面はリポジトリに入れない(regression-local は Git の対象外)。
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const exe = argValue("--exe") ?? path.join(process.env.LOCALAPPDATA ?? "", "2D CAD", "cad2d.exe");
const realNumbers = (argValue("--real") ?? "").split(",").filter(Boolean).map(Number);
const PORT = 9333;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
let failed = 0;
const pass = (text) => {
  results.push(`OK  ${text}`);
  console.log(`OK  ${text}`);
};
const fail = (text) => {
  failed += 1;
  results.push(`NG  ${text}`);
  console.log(`NG  ${text}`);
};
const check = (ok, text) => (ok ? pass(text) : fail(text));

function isAppRunning() {
  const out = execFileSync("tasklist", ["/FI", "IMAGENAME eq cad2d.exe", "/NH"], { encoding: "utf8" });
  return out.toLowerCase().includes("cad2d.exe");
}

function requestWindowClose(pid) {
  // ウィンドウの閉じるボタンと同じ(WM_CLOSE)
  execFileSync("powershell", ["-NoProfile", "-Command", `(Get-Process -Id ${pid}).CloseMainWindow() | Out-Null`]);
}

async function waitForCdp() {
  for (let i = 0; i < 160; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) return;
    } catch {
      // まだ起動の途中
    }
    await sleep(250);
  }
  throw new Error("WebView2 のリモートデバッグにつながりません");
}

/** 保存先を、画面の中だけの仮の保存先にする(window.__mem.files に入る) */
async function installFakeFileSystem(page) {
  await page.evaluate(() => {
    const w = window;
    w.__mem = { files: {} };
    const handleFor = (name) => ({
      kind: "file",
      name,
      async isSameEntry(other) {
        return other?.name === name;
      },
      async getFile() {
        return new File([w.__mem.files[name] ?? new Uint8Array()], name);
      },
      async queryPermission() {
        return "granted";
      },
      async requestPermission() {
        return "granted";
      },
      async createWritable() {
        const chunks = [];
        return {
          async write(data) {
            if (data instanceof Blob) chunks.push(new Uint8Array(await data.arrayBuffer()));
            else if (typeof data === "string") chunks.push(new TextEncoder().encode(data));
            else if (ArrayBuffer.isView(data)) chunks.push(new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)));
            else chunks.push(new Uint8Array(data));
          },
          async close() {
            const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
            const all = new Uint8Array(total);
            let offset = 0;
            for (const chunk of chunks) {
              all.set(chunk, offset);
              offset += chunk.length;
            }
            w.__mem.files[name] = all;
          },
          async abort() {},
        };
      },
    });
    w.showSaveFilePicker = async (options) => handleFor(w.__nextSaveName ?? options?.suggestedName ?? "x.cadproj");
    w.showOpenFilePicker = async () => [handleFor(w.__nextOpenName)];
  });
}

const logText = (page) => page.getByTestId("command-line-log").innerText().catch(() => "");
async function waitForLog(page, pattern, timeoutMs) {
  const started = Date.now();
  for (;;) {
    const matches = [...(await logText(page)).matchAll(new RegExp(pattern.source, "g"))];
    if (matches.length > 0) return matches[matches.length - 1];
    if (Date.now() - started > timeoutMs) return null;
    await sleep(200);
  }
}
async function command(page, text) {
  const input = page.getByTestId("command-line-input");
  await input.click();
  await input.fill(text);
  await input.press("Enter");
}
async function closeDrawing(page) {
  if ((await page.getByTestId("command-line-input").count()) === 0) return;
  await command(page, "close");
  await page.getByTestId("start-new").waitFor({ timeout: 30_000 });
}
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Ctrl+S で保存する。開いた直後は「図面の準備中」で断られる(アプリの守り)ので、保存が始まるまで押し直す */
async function saveWithCtrlS(page, name) {
  await page.evaluate((fileName) => {
    window.__nextSaveName = fileName;
  }, name);
  for (let tries = 1; tries <= 60; tries += 1) {
    await page.evaluate(() => document.querySelector("canvas")?.focus());
    await page.keyboard.press("Control+s");
    if (await waitForLog(page, new RegExp(`保存しています: ${escape(name)}`), 3000)) break;
    await sleep(2000);
  }
  return waitForLog(page, new RegExp(`保存しました: ${escape(name)}\\(図形 ([\\d,]+) 個`), 600_000);
}

/** 図面を開く → 保存 → 閉じる → 開き直す。label は出力に使う名前(実図面は #n) */
async function roundTrip(page, filePath, label, saveName, { exports = false } = {}) {
  await closeDrawing(page);
  const opened = Date.now();
  await page.locator('input[type="file"]').setInputFiles(filePath);
  await page.getByTestId("command-line-input").waitFor({ timeout: 600_000 });
  const saved = await saveWithCtrlS(page, saveName);
  if (!saved) {
    fail(`${label}: 保存が終わらない`);
    return;
  }
  const count = saved[1];
  await closeDrawing(page);
  await page.evaluate((name) => {
    const input = document.querySelector('input[type="file"]');
    const transfer = new DataTransfer();
    transfer.items.add(new File([window.__mem.files[name]], name));
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, saveName);
  const reopened = await waitForLog(page, new RegExp(`${escape(saveName)} を開きました\\(図形 ([\\d,]+) 個\\)`), 600_000);
  check(reopened?.[1] === count, `${label}: 開く・保存・開き直す(図形 ${count} 個 → ${reopened?.[1] ?? "?"} 個、${((Date.now() - opened) / 1000).toFixed(1)} 秒)`);
  if (exports) {
    const pdfName = saveName.replace(/\.cadproj$/, ".pdf");
    await page.evaluate((name) => {
      window.__nextSaveName = name;
    }, pdfName);
    await command(page, "plot");
    await page.getByRole("button", { name: "書き出す", exact: true }).click();
    const pdf = await waitForLog(page, new RegExp(`PDF に書き出しました: ${escape(pdfName)}`), 600_000);
    const head = pdf ? await page.evaluate((name) => new TextDecoder().decode(window.__mem.files[name].slice(0, 5)), pdfName) : "";
    check(head === "%PDF-", `${label}: PDF の書き出し`);
    const dxfName = saveName.replace(/\.cadproj$/, ".dxf");
    await page.evaluate((name) => {
      window.__nextSaveName = name;
    }, dxfName);
    await command(page, "dxfout");
    await page.getByRole("button", { name: "書き出す", exact: true }).click();
    const dxf = await waitForLog(page, new RegExp(`DXF に書き出しました: ${escape(dxfName)}`), 600_000);
    check(dxf !== null, `${label}: DXF の書き出し`);
  }
  await page.evaluate(() => {
    window.__mem.files = {};
  });
}

async function main() {
  if (!existsSync(exe)) throw new Error(`アプリが見つかりません: ${exe}(--exe で指定してください)`);
  if (isAppRunning()) throw new Error("2D CAD のアプリが開いています。閉じてから、もう一度実行してください");

  const workDir = mkdtempSync(path.join(tmpdir(), "cad2d-smoke-"));
  const fixtures = await import(pathToFileURL(path.join(ROOT, "src/regression/fixtures.ts")).href);
  const samples = { factory: fixtures.factoryLayoutDxf(), small: fixtures.smallDxf(), unsupported: fixtures.unsupportedDxf() };
  for (const [name, text] of Object.entries(samples)) writeFileSync(path.join(workDir, `${name}.dxf`), text);

  const started = Date.now();
  const child = spawn(exe, [], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` } });
  let exited = false;
  child.on("exit", () => {
    exited = true;
  });
  let browser;
  try {
    await waitForCdp();
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
    const context = browser.contexts()[0];
    let page = context.pages()[0];
    for (let i = 0; !page && i < 40; i += 1) {
      await sleep(250);
      page = context.pages()[0];
    }
    await page.getByTestId("start-new").waitFor({ timeout: 60_000 });
    pass(`起動して最初の画面が出た(${((Date.now() - started) / 1000).toFixed(1)} 秒)`);

    // CSP の確かめ: (1) アプリが受け取った CSP に、スクリプトの「文字列からのコード」「書き込みのスクリプト」の許可が無い
    // (2) 後から足したスクリプトが、実際に止められる。
    // (Playwright から流したコードの中の eval・new Function は、開発者ツールからの実行として扱われ、CSP で止まらないことがあるので、判定に使わない)
    const env = await page.evaluate(async () => {
      const policy = (await fetch(location.href)).headers.get("content-security-policy") ?? "";
      const script = document.createElement("script");
      script.textContent = "window.__smokeInlineRan = true";
      document.head.appendChild(script);
      script.remove();
      return {
        origin: location.origin,
        fsAccess: "showSaveFilePicker" in window && "showOpenFilePicker" in window,
        policy,
        inlineBlocked: window.__smokeInlineRan !== true,
      };
    });
    const scriptSrc = env.policy.split(";").map((part) => part.trim()).find((part) => part.startsWith("script-src ")) ?? "";
    check(env.origin === "http://tauri.localhost", `アプリの中で動いている(${env.origin})`);
    check(env.fsAccess, "File System Access API が使える");
    check(scriptSrc !== "" && !scriptSrc.includes("'unsafe-eval'") && !scriptSrc.includes("'unsafe-inline'") && /default-src 'self'/.test(env.policy), "画面のセキュリティ設定(CSP)を受け取っている(文字列からのコード・書き込みのスクリプトを許さない)");
    check(env.inlineBlocked, "CSP が効いている(後から足したスクリプトが止められる)");

    // ここから先の、画面のエラーと CSP の違反を数える(上の確かめで、わざと出したものは数えない)
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error).slice(0, 200)));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text().slice(0, 200));
    });
    await page.evaluate(() => {
      window.__cspViolations = [];
      document.addEventListener("securitypolicyviolation", (event) => window.__cspViolations.push(`${event.violatedDirective} ${event.blockedURI}`));
    });
    await installFakeFileSystem(page);

    // 未保存の変更があるとき、閉じる操作で確認が出て、「キャンセル」で閉じない
    await page.getByTestId("start-new").click();
    for (const text of ["line", "0,0", "100,100"]) await command(page, text);
    await page.getByTestId("command-line-input").press("Escape");
    await sleep(500);
    let dialogMessage = "";
    page.once("dialog", (dialog) => {
      dialogMessage = dialog.message();
      void dialog.dismiss();
    });
    requestWindowClose(child.pid);
    await sleep(3000);
    check(dialogMessage.includes("未保存の変更があります"), "未保存の変更があるとき、閉じる前に確認が出る");
    check(!exited, "確認で「キャンセル」を選ぶと、アプリは閉じない");
    const savedNew = await saveWithCtrlS(page, "smoke-new.cadproj");
    check(savedNew !== null, "閉じるのをやめた後も、そのまま保存できる");

    await roundTrip(page, path.join(workDir, "small.dxf"), "見本(小)", "smoke-small.cadproj");
    await roundTrip(page, path.join(workDir, "unsupported.dxf"), "見本(未対応の図形あり)", "smoke-unsupported.cadproj");
    await roundTrip(page, path.join(workDir, "factory.dxf"), "見本(工場)", "smoke-factory.cadproj", { exports: true });

    if (realNumbers.length > 0) {
      const manifestPath = path.join(ROOT, "regression-local", "manifest.json");
      const drawings = JSON.parse(readFileSync(manifestPath, "utf8")).drawings;
      for (const n of realNumbers) {
        const drawing = drawings[n - 1];
        if (!drawing) {
          fail(`実図面 #${n}: manifest に無い`);
          continue;
        }
        await roundTrip(page, path.resolve(ROOT, "regression-local", drawing.path), `実図面 #${n}`, `smoke-real-${n}.cadproj`, { exports: n === 4 });
      }
    }

    const violations = await page.evaluate(() => window.__cspViolations);
    check(violations.length === 0, `CSP の違反なし${violations.length ? `(${violations.slice(0, 5).join(" / ")})` : ""}`);
    check(errors.length === 0, `画面のエラーなし${errors.length ? `(${errors.slice(0, 5).join(" / ")})` : ""}`);

    // 未保存の変更がないとき、閉じる操作で、確認なしにアプリが終わる
    let unexpectedDialog = false;
    page.once("dialog", (dialog) => {
      unexpectedDialog = true;
      void dialog.dismiss();
    });
    requestWindowClose(child.pid);
    for (let i = 0; i < 40 && !exited; i += 1) await sleep(250);
    check(!unexpectedDialog && exited, "未保存の変更がないとき、確認なしにアプリが閉じる");
  } finally {
    await browser?.close().catch(() => {});
    if (!exited) child.kill();
    rmSync(workDir, { recursive: true, force: true });
  }
}

main()
  .catch((error) => fail(`止まりました: ${error.message}`))
  .finally(() => {
    console.log(`\n結果: ${results.length - failed} 件 OK、${failed} 件 NG`);
    process.exit(failed === 0 ? 0 : 1);
  });
