// Windows アプリ(Phase 30b)に入る Rust の部品(クレート)の、名前・版・ライセンスの一覧を作る。
// GitHub Actions のビルドの前に動かし、出来た一覧をアプリに同梱する(src-tauri/THIRD_PARTY_RUST.md。Git には入れない)。
// 使い方: cargo metadata --format-version 1 --filter-platform x86_64-pc-windows-msvc --manifest-path src-tauri/Cargo.toml | node scripts/rust-licenses.mjs <出力ファイル>
// ライセンスが分からない部品、GPL・LGPL・AGPL の部品があれば、一覧を作らずに止める(使い続けてよいか、人が判断する)。
import { readFileSync, writeFileSync } from "node:fs";

const output = process.argv[2];
if (!output) {
  console.error("出力ファイルを指定してください");
  process.exit(2);
}
const metadata = JSON.parse(readFileSync(0, "utf8"));
// 実際に使う部品だけ(依存の解決結果に出てくるもの)。自分(cad2d)は除く
const used = new Set((metadata.resolve?.nodes ?? []).map((node) => node.id));
const packages = metadata.packages
  .filter((pkg) => used.has(pkg.id) && pkg.source !== null)
  .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

// 「MIT OR Apache-2.0 OR LGPL-2.1-or-later」のように、GPL 系でないものを選べるときは、問題にしない(GPL 系でない方を選ぶ)
const isGpl = (text) => /\b(A|L)?GPL\b/i.test(text);
const hasNonGplChoice = (license) => license.replace(/[()]/g, " ").split(/\s+OR\s+|\//).some((choice) => choice.trim() !== "" && !isGpl(choice));
const problems = packages.filter((pkg) => !pkg.license || !hasNonGplChoice(pkg.license));
if (problems.length > 0) {
  console.error("ライセンスが分からない、または GPL 系の部品があります:");
  for (const pkg of problems) console.error(`  ${pkg.name} ${pkg.version}: ${pkg.license ?? "(不明)"}`);
  process.exit(1);
}

const counts = new Map();
for (const pkg of packages) counts.set(pkg.license, (counts.get(pkg.license) ?? 0) + 1);
const lines = [
  "# Windows アプリに含まれる Rust の部品(自動で作った一覧)",
  "",
  "2D CAD の Windows アプリ(Tauri 2)の実行ファイルに組み込まれる Rust のクレートです。ビルドのときに `cargo metadata` から作りました。",
  "各クレートの著作権表示とライセンスの全文は、それぞれの配布元(crates.io と、下の表のリポジトリ)にあります。",
  "MIT・Apache-2.0 などの許諾文の写しは、アプリに同梱の THIRD_PARTY_NOTICES.md の第 3 節にもあります。",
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
