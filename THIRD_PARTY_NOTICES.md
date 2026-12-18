# 第三者ライセンス一覧(THIRD_PARTY_NOTICES)

2D CAD Viewer が配布物(ビルド後の `dist`)に含める、または開発に使う第三者ソフトウェアのライセンス一覧です。
調査日: 2026-10-14(Playwright の追記: 2026-11-06、fflate の追記: 2026-12-17、Windows アプリ(Tauri)の追記: 2026-12-18) / 対象: `package.json` に記載の依存関係と、インストール済みの全パッケージ(55個)

> この文書は技術的な調査の記録で、法的な助言ではありません。社外への提供や商用化の前には、専門家(弁理士・弁護士)に確認してください。

## 1. 配布物に含まれるもの

| ライブラリ | バージョン | ライセンス | 利用目的 | 配布物での位置 |
|---|---|---|---|---|
| @mlightcad/libredwg-web(中身は GNU LibreDWG 0.13.3) | 0.7.14 | **GPL-3.0**(LibreDWG 本体は GPL-3.0 以降) | DWG を DXF へ変換する | `dist/assets/libredwg-web-*.wasm`(約9.5MB)と、JavaScript の接続部分(ワーカーに同梱) |
| dxf-parser | 1.1.2 | MIT | DXF の解析 | ワーカーに同梱 |
| fflate | 0.8.4 | MIT | プロジェクトファイル(ZIP)・テンプレートファイルの読み書き(Phase 21 で追加。追記: 2026-12-17) | ビルド後の JavaScript に同梱 |
| loglevel | 1.9.2 | MIT | dxf-parser が使うログ出力 | ワーカーに同梱 |
| react | 19.3.0 | MIT | 画面の描画 | メインの JavaScript に同梱 |
| react-dom | 19.3.0 | MIT | 画面の描画 | メインの JavaScript に同梱 |
| scheduler | 0.28.0 | MIT | React の内部部品 | メインの JavaScript に同梱 |
| @tauri-apps/api | 2.13.0 | Apache-2.0 OR MIT(MIT を選んで利用) | Windows アプリで、ウィンドウを閉じる前に確認する(Phase 30b で追加。追記: 2026-12-18) | 別の小さな JavaScript に分けて同梱。Windows アプリの中でだけ読み込む(Web 版では読み込まない) |

### Windows アプリだけに含まれるもの(Phase 30b で追加、2026-12-18)

Windows アプリ(`src-tauri/`。インストーラーで配る `cad2d.exe`)は、上の Web 版の配布物に加えて、次を含みます。Web 版(Netlify のサイト)には含まれません。

| ソフトウェア | ライセンス | 利用目的 | 配布物での位置 |
|---|---|---|---|
| Tauri 2(`tauri`・`tauri-build` と、それらが使う Rust のクレート) | 主に MIT OR Apache-2.0(クレートごとの一覧は、ビルドのときに作る `THIRD_PARTY_RUST.md`) | Web 版の画面を、Windows のウィンドウの中で動かす | `cad2d.exe` に組み込み。一覧はインストール先の `THIRD_PARTY_RUST.md` |
| NSIS(インストーラーの作成に使う) | zlib/libpng ライセンス(一部 bzip2 ライセンス) | インストーラーとアンインストーラー | `*-setup.exe` と、インストール先の `uninstall.exe` |
| Microsoft Edge WebView2 ランタイム | Microsoft のソフトウェア ライセンス条項 | 画面の表示 | **同梱しない**(Windows に入っているものを使う。無い PC では、インストーラーが Microsoft から取得する) |

- Rust のクレートの一覧は、GitHub Actions のビルドの前に `scripts/rust-licenses.mjs` で作ります。ライセンスの式(SPDX)を読み、ライセンスが分からないもの、GPL・LGPL・AGPL を避けて選べないものがあると、ビルドを止めます。
- 一覧には、実行ファイルに組み込まれるものに加えて、ビルドのときだけ使うクレートも含みます(多めに載せています)。
- 2026-12-18 のビルド(1.0.0 の確かめ用)では 222 個。主に MIT・Apache-2.0 の二重ライセンスで、ほかに Unicode-3.0、BSD-3-Clause、Zlib、Unlicense など。**MPL-2.0 が 5 個**(`cssparser`・`cssparser-macros`・`selectors`・`dtoa-short`・`option-ext`。手を加えずに使っていて、ソースは crates.io で公開されています)。
- **社外へ提供する前に確認すること:** 一覧は名前・版・ライセンスと配布元だけです。MIT・BSD などが求める各クレートの著作権表示・許諾文の全文は、まだ同梱していません(社内での利用の間は、一覧と配布元で足りるかを含めて、提供の前に確認します)。
- インストール先には、この文書(`THIRD_PARTY_NOTICES.md`)も同梱します。

### フォント(Phase 25 で追加、2026-12-14)

| フォント | ライセンス | 利用目的 | 配布物での位置 |
|---|---|---|---|
| BIZ UDゴシック Regular(BIZ UDGothic、Copyright 2022 The BIZ UDGothic Project Authors) | **SIL Open Font License 1.1**(OFL) | PDF の書き出しで、日本語の文字を埋め込む(使う文字だけを取り出して PDF に入れる) | `dist/fonts/BIZUDGothic-Regular.ttf`(約4.7MB。PDF を書き出すときだけ読み込む)と、ライセンス全文 `dist/fonts/BIZUDGothic-OFL.txt` |

- 入手先: https://github.com/google/fonts/tree/main/ofl/bizudgothic(Google Fonts の公式リポジトリ。上流は https://github.com/googlefonts/morisawa-biz-ud-gothic)
- OFL は、フォントの再配布・文書(PDF)への埋め込みを認めています。フォントだけを販売することはできません。改変したフォントを「BIZ UDGothic」の名前で配布することはできません(PDF に入れる部分フォントは、文書への埋め込みとして扱われます)。
- フォントの埋め込みの許可(OS/2 の fsType)は 0(制限なし)であることを確かめました。

LGPL・AGPL のライブラリはありません。ライセンスが不明のライブラリもありません。

## 2. GPL-3.0 のライブラリについて(要注意)

- 対象: `@mlightcad/libredwg-web` 0.7.14(WASM に組み込まれた GNU LibreDWG 0.13.3)
- 著作権: LibreDWG の著作権は Free Software Foundation(FSF)にあります。`@mlightcad/libredwg-web` のラッパーは MLight Lee 氏によるものです。
- 入手先:
  - https://github.com/mlightcad/libredwg-web (リポジトリに `COPYING` があります)
  - https://www.gnu.org/software/libredwg/
  - ライセンス全文: https://www.gnu.org/licenses/gpl-3.0.html
- LibreDWG に商用ライセンスや二重ライセンスがあるという情報は、見つかっていません。
- 注意:
  - npm パッケージ `@mlightcad/libredwg-web` には LICENSE ファイルが入っておらず、`package.json` に `GPL-3.0` と書かれているだけです。ライセンス全文は上のリポジトリで確認してください。
  - WASM に含まれる LibreDWG 以外の部品(Emscripten の実行部分など)のライセンスは、バイナリからは確認できていません。**要確認**。
  - 本プロジェクトでの使い方: DWG ファイルを入力として渡し、DXF ファイルを受け取るだけの、狭い受け渡しです(`src/dxf/dwgToDxf.ts` の1か所に集約)。

### 社内利用での扱い

- 自社の社員だけが使う範囲では、GPL の「配布」の義務は発生しないと一般に考えられています。
- ただし、Netlify の公開 URL にアクセスした人は誰でも WASM をダウンロードできます。社内利用に限るなら、URL を社外に出さない、またはアクセスを制限してください。

### 社外へ提供する場合に注意すること

- GPL-3.0 の WASM をソフトウェアと一緒に配布すると、そのソースコード(対応するソース)を提供する義務が生じます。
- 自社のコードが WASM と一体のプログラムと見なされる場合、自社コードにも GPL が及ぶ可能性があります。判断が必要です。
- 商用化するなら、DWG の変換部分(`src/dxf/dwgToDxf.ts`)を、ライセンス上の問題がないものに差し替える必要があります。候補は次のとおりです。
  - Open Design Alliance の SDK(商用の年間契約)
  - DWG を扱わない版(DXF のみ。配布物は MIT のライブラリだけになります)
- DXF のみの版は、DWG に関わる依存(`@mlightcad/libredwg-web`)とファイル(`dwgToDxf.ts`、`dwgFormat.ts`、WASM)を取り除けば作れます。

## 3. MIT ライセンスのライブラリ(著作権表示と許諾文)

MIT ライセンスは、ソフトウェアのすべての複製物に、下記の著作権表示と許諾文を含めることを条件としています。社外へ提供する場合は、この節を同梱してください。

### dxf-parser

```
The MIT License (MIT)

Copyright (c) 2015 GDS Storefront Estimating

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### loglevel

```
Copyright (c) 2013 Tim Perry

Permission is hereby granted, free of charge, to any person
obtaining a copy of this software and associated documentation
files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use,
copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES
OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.
```

### fflate

```
MIT License

Copyright (c) 2026 Arjun Barrett

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### @tauri-apps/api と Tauri(Windows アプリ)

Tauri は MIT と Apache-2.0 の二重ライセンスです。この文書では MIT を選びます。

```
MIT License

Copyright (c) 2017 - Present Tauri Apps Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### react / react-dom / scheduler

3つとも同じ文面です。

```
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 4. 開発時だけ使うもの(配布物には含まれません)

Vite、TypeScript、Vitest、oxlint、`@vitejs/plugin-react`、`@types/*`、Playwright(`@playwright/test` 1.64.1、Apache-2.0。E2E テスト用)、`@tauri-apps/cli`(2.13.1、Apache-2.0 OR MIT。Windows アプリのビルド用。追記: 2026-12-18)などと、それらが使う部品(合計49個)です。ライセンスの内訳は次のとおりです。

| ライセンス | 数(配布物の6個を除く、全体では55個) |
|---|---|
| MIT | 38 |
| Apache-2.0 | 6(Playwright 関連の3個を含む) |
| ISC | 2 |
| BSD-3-Clause | 1 |
| MPL-2.0 | 2(`lightningcss`、CSS のビルド用。配布物には含まれません) |

これらは配布物に入らないため、利用者への表示義務はありません。ただし、開発環境を社外に渡す場合は、各パッケージのライセンスを確認してください。

## 5. この文書の更新方法

依存関係(`package.json` の `dependencies`)を追加・更新したら、次を確認して、この文書を更新してください。

1. `npm ls --omit=dev --all` で、配布物に含まれるパッケージを確認する。
2. 各パッケージの `node_modules/<名前>/package.json` の `license` と、LICENSE ファイルを確認する。
3. GPL・LGPL・AGPL・ライセンス不明のものが増えていないか確認する。増えていたら、使い続けてよいか判断する。
4. Windows アプリの Rust の部品(`src-tauri/Cargo.toml`)は、ビルドのたびに `scripts/rust-licenses.mjs` が確かめて一覧を作る。止まったら、表示された部品を確認する。

## 6. その他

- 顧客の図面(DWG・DXF・PDF)は、リポジトリにもコミット履歴にも入っていません(`.gitignore` で除外、2026-10-14 に確認)。
- このプロジェクト自体(自社コード)には、LICENSE ファイルを付けていません。社内利用の間は、権利は自社に帰属します。社外へ提供する前に、方針を決めてください。
