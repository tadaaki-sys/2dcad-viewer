// Windows アプリ(Phase 30b)が使う Rust の部品(クレート。ビルドのときだけ使うものも含む)の、名前・版・ライセンスの一覧を作る。
// GitHub Actions のビルドの前に動かし、出来た一覧をアプリに同梱する(src-tauri/THIRD_PARTY_RUST.md。Git には入れない)。
// 使い方: cargo metadata --format-version 1 --filter-platform x86_64-pc-windows-msvc --manifest-path src-tauri/Cargo.toml | node scripts/rust-licenses.mjs <出力ファイル>
// ライセンスが分からない部品、GPL 系(GPL・LGPL・AGPL)を避けて選べない部品があれば、一覧を作らずに止める(使い続けてよいか、人が判断する)。
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * ライセンスの式(SPDX。例: "MIT OR Apache-2.0"、"GPL-3.0 AND (MIT OR Apache-2.0)")を読み、
 * GPL 系を使わずに済む選び方があるかを返す。読めない式は false(人が確かめる)。
 * OR はどれか 1 つを選べる、AND はすべてが要る、WITH は例外の付記(元のライセンスで判断する)。古い書き方の "/" は OR とみなす。
 */
export function canAvoidGpl(license) {
  const tokens = license.replace(/\//g, " OR ").match(/\(|\)|[^\s()]+/g) ?? [];
  let index = 0;
  const peek = () => tokens[index] ?? "";
  const isGpl = (id) => /^(A|L)?GPL/i.test(id);
  function primary() {
    const token = tokens[index++];
    if (token === undefined || token === ")" || /^(AND|OR|WITH)$/i.test(token)) throw new Error("式を読めません");
    if (token === "(") {
      const value = orExpression();
      if (tokens[index++] !== ")") throw new Error("括弧が閉じていません");
      return value;
    }
    if (/^WITH$/i.test(peek())) {
      index += 1;
      if (tokens[index++] === undefined) throw new Error("WITH の後が無い");
    }
    return !isGpl(token);
  }
  function andExpression() {
    let value = primary();
    while (/^AND$/i.test(peek())) {
      index += 1;
      value = primary() && value;
    }
    return value;
  }
  function orExpression() {
    let value = andExpression();
    while (/^OR$/i.test(peek())) {
      index += 1;
      value = andExpression() || value;
    }
    return value;
  }
  try {
    const value = orExpression();
    return index === tokens.length && value;
  } catch {
    return false;
  }
}

function main() {
  const output = process.argv[2];
  if (!output) {
    console.error("出力ファイルを指定してください");
    process.exit(2);
  }
  const metadata = JSON.parse(readFileSync(0, "utf8"));
  // 使う部品だけ(依存の解決結果に出てくるもの)。自分(cad2d)は除く
  const used = new Set((metadata.resolve?.nodes ?? []).map((node) => node.id));
  const packages = metadata.packages
    .filter((pkg) => used.has(pkg.id) && pkg.source !== null)
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

  const problems = packages.filter((pkg) => !pkg.license || !canAvoidGpl(pkg.license));
  if (problems.length > 0) {
    console.error("ライセンスが分からない、または GPL 系を避けて選べない部品があります:");
    for (const pkg of problems) console.error(`  ${pkg.name} ${pkg.version}: ${pkg.license ?? "(不明)"}`);
    process.exit(1);
  }

  const counts = new Map();
  for (const pkg of packages) counts.set(pkg.license, (counts.get(pkg.license) ?? 0) + 1);
  const lines = [
    "# Windows アプリが使う Rust の部品(自動で作った一覧)",
    "",
    "2D CAD の Windows アプリ(Tauri 2)が使う Rust のクレートです。ビルドのときに `cargo metadata` から作りました。",
    "実行ファイルに組み込まれるものに加えて、ビルドのときだけ使うもの(build-dependencies など)も含みます。",
    "各クレートの著作権表示とライセンスの全文は、それぞれの配布元(crates.io と、下の表のリポジトリ)にあります。",
    "MIT の許諾文の写しは、アプリに同梱の THIRD_PARTY_NOTICES.md の第 3 節にもあります。",
    "",
    `部品の数: ${packages.length}`,
    "",
    "| ライセンス | 数 |",
    "|---|---|",
    ...[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([license, count]) => `| ${license} | ${count} |`),
    "",
    "| クレート | 版 | ライセンス | リポジトリ |",
    "|---|---|---|---|",
    ...packages.map((pkg) => `| ${pkg.name} | ${pkg.version} | ${pkg.license} | ${pkg.repository ?? ""} |`),
    "",
  ];
  writeFileSync(output, lines.join("\n"), "utf8");
  console.log(`Rust の部品 ${packages.length} 個の一覧を作りました`);
}

// 直接実行したときだけ一覧を作る(canAvoidGpl を、ほかから読み込んで試せるように)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
