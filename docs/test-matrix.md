# 要件とテストの対応表(Phase 29)

要件 91〜95(テスト方針・実ファイルテスト・往復テスト・プロジェクト保存テスト・バックアップ復元テスト)と、105(既存ビューアの保護)に、どのテストが当たるかをまとめます。
テストの実行手順は `docs/regression-checklist.md`、性能の基準値は `docs/performance.md`。

- 単体テスト = `src/**/*.test.ts`(Vitest)。E2E = `e2e/*.e2e.ts`(Playwright)。
- 実図面のテストは、手元の `regression-local/`(git の管理外)の図面で動きます(`CAD_REGRESSION_REAL=1`)。実図面の中身・名前は、リポジトリにも、報告にも出しません。この表では、実図面を #1〜#5 の番号と図形数だけで呼びます。

## 要件 91: テスト方針

### 単体テスト(必須の項目)

| 項目 | テスト |
|---|---|
| Geometry | `src/core/geometry/geometry.test.ts`、`curves.test.ts`、`construct.test.ts`、`polylineBulge.test.ts`、`spline.test.ts`、`similarity.test.ts`、`transform.test.ts`、`propertyGeometry.test.ts` |
| Intersection | `src/core/geometry/geometry.test.ts`、`construct.test.ts`(交点)、`src/core/snap/SnapEngine.test.ts`(交点スナップ) |
| Offset | `src/core/geometry/offset.test.ts`、`src/app/commands/offsetCommands.test.ts` |
| Trim | `src/core/geometry/trim.test.ts`、`src/app/commands/trimCommands.test.ts` |
| Extend | `src/core/geometry/trim.test.ts`(`extendEntity`)、`src/app/commands/trimCommands.test.ts` |
| Snap | `src/core/snap/SnapEngine.test.ts`、`SnapEngine.types.test.ts`、`snapSettings.test.ts`、`src/core/tracking/*.test.ts` |
| Coordinate conversion | `src/core/view/Camera.test.ts`(カメラ)、`src/core/geometry/matrix2d.test.ts`、`src/regression/viewer.regression.test.ts`「camera」(画面と図面の座標の往復、ズームでカーソル直下の点が動かない) |
| Dimension | `src/core/dimension/*.test.ts`(寸法の形・スタイル・連動・参照)、`src/app/commands/dimensionCommands.test.ts` |
| Constraint | **未実装**(拘束は、第 2 段階。要件 35)。テストなし |

### 統合テスト(必須の項目)

| 項目 | テスト |
|---|---|
| Command | `src/app/commands/*.test.ts`(登録簿 `builtinCommands.test.ts`、各コマンドの流れ)、`docs/commands.md` との一致(`commandsDoc.test.ts`) |
| Undo/Redo | `src/core/history/*.test.ts`、`src/app/document/documentSession.test.ts`、`e2e/undo.e2e.ts`、実図面の Undo の時間と正しさ(`src/regression/undo.perf.regression.test.ts`) |
| Block | `src/core/block/*.test.ts`、`src/app/document/blocks.test.ts`、`src/app/commands/blockCommands.test.ts`、`attributeCommands.test.ts` |
| Layer | `src/core/layer/layerRules.test.ts`、`src/core/history/layerChange.test.ts`、`src/app/commands/layerCommands.test.ts` |
| Project Save/Load | `src/core/project/*.test.ts`(形式・版の移行・壊れた入力: `robustness.test.ts`)、`src/io/project/*.test.ts`(ZIP・読み戻しの確認・誤り検出: `projectPackage.test.ts`)、`src/regression/project.perf.regression.test.ts`(実図面) |
| DXF Import/Export | `src/io/dxf/*.test.ts`(取り込み)、`src/io/dxf/export/*.test.ts`(書き出し。実図面は無変更でバイト同一: `real.export.test.ts`) |

### E2E(必須の項目)

| 項目 | テスト |
|---|---|
| Draw | `e2e/draw.e2e.ts`、`circleArc.e2e.ts`、`text.e2e.ts`、`dimension.e2e.ts`、`dynamicInput.e2e.ts` |
| Edit | `e2e/edit.e2e.ts`、`transform.e2e.ts`、`trim.e2e.ts`、`offsetBreak.e2e.ts`、`fillet.e2e.ts`、`grips.e2e.ts` |
| Save | `e2e/project.e2e.ts`、`dxfExport.e2e.ts` |
| Reload | `e2e/project.e2e.ts`(閉じて開き直す)、`e2e/fullState.e2e.ts`(全状態。要件 94) |
| PDF Export | `e2e/plot.e2e.ts`、`src/io/pdf/plotDocument.test.ts`、`src/io/pdf/real.plot.test.ts`(実図面) |
| XREF | `e2e/xref.e2e.ts`、`src/io/reference/*`、`src/app/commands/referenceCommands.test.ts`、`referenceBindCommands.test.ts` |
| Layout | `e2e/layout.e2e.ts`、`titleBlock.e2e.ts`、`src/core/layout/layoutRules.test.ts`、`src/app/commands/layoutCommands.test.ts` |

そのほかの E2E: `viewer.e2e.ts`(既存ビューア)、`snap.e2e.ts`、`tracking.e2e.ts`、`layers.e2e.ts`、`groups.e2e.ts`、`blocks.e2e.ts`、`blockLibrary.e2e.ts`、`clipboard.e2e.ts`、`attributes.e2e.ts`、`parametric.e2e.ts`(コンベヤ・機械・3 面図)、`template.e2e.ts`、`commands.e2e.ts`、`workerMessages.e2e.ts`。

### 回帰テスト(既存ビューアを含む)

`src/regression/viewer.regression.test.ts`(見本図面。スナップショット)、`e2e/viewer.e2e.ts`、実図面の基準値との比較(`src/regression/real.regression.test.ts`)。要件 105 は、下の「要件 105」。

## 要件 92: 実ファイルテスト(1 つの図面だけで完成と判定しない)

| 種類 | 使う図面 | 確かめていること |
|---|---|---|
| Small DXF | 見本 `smallDxf`(1 図形)、実図面 #3(DWG 2000 形式、1,674 図形) | 読み込み・描画・基準値 |
| Medium DXF | 見本 `factoryLayoutDxf`(27 図形、8 レイヤー)、実図面 #4(DXF、2,451 図形)、#2(DWG 2010 形式、22,227 図形) | 同上 + 編集・Undo・PDF の時間と正しさ |
| Large DXF | 実図面 #5(DXF、100,983 図形)、#1(DWG、191,095 図形) | 読み込み・描画・選択・スナップ・編集・保存の時間 |
| Complex Layer DXF | 実図面 #5(92 レイヤー)、#2(74 レイヤー)、見本の OFF・フリーズのレイヤー | レイヤーの表示・ByLayer・編集 |
| Block DXF | 見本 `nestedBlocksDxf`(入れ子)、見本の鏡像・配列の INSERT、実図面のブロック | 展開・入れ子の深さ・ブロックの作成と Undo(実図面) |
| Dimension DXF | 見本 `factoryLayoutDxf` の寸法(匿名ブロックで描く)、実図面の寸法の追加と連動(`edit.perf.regression.test.ts`) | 寸法の形・連動・時間 |
| Unsupported Entity DXF | 見本 `unsupportedDxf`、実図面の未対応の数 | 未対応を数え、ほかの図形は消えない(報告に、未対応の図形の数を書く) |
| Reference DXF | 見本 `smallDxf`(外部参照として添付)、実図面を外部参照にする(`src/io/reference/real.reference.test.ts`) | 添付・再読込・バインド・保存と読み戻し |

## 要件 93: 往復テスト(Open → 1 図形を編集 → 保存 → 開き直す → 比較)

| テスト | 内容 |
|---|---|
| `src/io/dxf/roundTrip.test.ts` | 1 図形を編集して DXF に書き出し、開き直すと、編集していない図形は変わらない |
| `src/io/dxf/export/real.export.test.ts` | 実図面 5 つとも、無変更で書き出すと、元とバイト同一 |
| `src/io/dxf/real.source.test.ts` | 実図面 5 つで、1 つ編集 → 保存 → 開き直すと、触っていない図形が 1 つも変わらない(元データの索引と解析結果の対応も確かめる) |
| `src/io/project/projectFile.verify.test.ts` | プロジェクトファイルを書いた直後に読み戻して比べる確認 |
| `src/regression/project.perf.regression.test.ts` | 実図面(19 万図形)を保存 → 開き直す → 再保存で、同じ |
| `e2e/dxfExport.e2e.ts`、`e2e/project.e2e.ts` | 画面からの保存・開き直し |
| `src/core/project/robustness.test.ts`(Phase 29) | 壊れた入力は断る。受け入れた内容は、保存し直しても同じ |

## 要件 94: プロジェクト保存テスト(新規 → 作図 → ブロック → レイアウト → 参照 → 保存 → 閉じる → 開き直す)

| テスト | 内容 |
|---|---|
| `e2e/project.e2e.ts` の「#94」 | 新規 → 作図 → 属性つきブロック → グループ → 保存 → 閉じる → 開き直し |
| `e2e/fullState.e2e.ts`(Phase 29) | テンプレート(A1 のレイアウト・図枠・表題欄)→ 作図 → ブロック → グループ → 機械(3 面図)→ 外部参照 → 案件情報 → 保存 → 閉じる → 開き直す。**図形の並び・レイヤー・ブロック・グループ・機械・レイアウト・図枠・表題欄の値・案件情報・外部参照・印刷スタイル・挿入の全部が同じ**になること。もう一度保存して開き直しても、同じ。開き直した図面の Undo の履歴は空 |
| 単体: `src/core/project/projectFormat.test.ts`、`projectMigration.test.ts`、`machine.test.ts`(機械の表)、`src/io/project/projectFile.test.ts` | 各項目の書き込みと読み込み |

## 要件 95: バックアップ復元テスト

| テスト | 内容 |
|---|---|
| `e2e/project.e2e.ts` の「#95」 | 異常終了で残った未保存の作業を、次の起動で復元できる |
| `src/app/document/backupPolicy.test.ts` | 世代の数・保つ作業の数・大きな変更の前・5 分ごと・復元の候補の選び方 |
| `src/io/project/openProject.test.ts` | 復元に使う読み込み |

## 要件 105: 既存ビューアの保護

| 項目 | 回帰テスト |
|---|---|
| DXF Reading | `src/regression/viewer.regression.test.ts`「reading」、実図面の基準値(`real.regression.test.ts`) |
| Zoom・Pan | 同「camera」、`e2e/viewer.e2e.ts` |
| Layer Visibility | 同「starts with OFF and frozen layers hidden」、`e2e/viewer.e2e.ts` |
| Selection | 同「selection and snapping」、`e2e/viewer.e2e.ts` |
| Measurement | `src/core/measurement/*.test.ts`、`e2e/viewer.e2e.ts`(`m` キー) |
| Snap | 同「selection and snapping」、`SnapEngine.test.ts` |
| Large Drawing Performance | `src/regression/perf.regression.test.ts`(実図面。基準値は `docs/performance.md`) |

**`main` との直接の比較(Phase 29。2026-12-17)**: `main`(Netlify に出ている版)のコードと、`cad-dev` のコードに、同じ DXF を読ませ、内部モデル(図形・レイヤー・範囲・未対応の数・点の設定)を比べた。見本 4 つ + 実図面 5 つ(合計 約 32 万図形)で、**既存の項目は、すべて同じ**だった。違いは、`cad-dev` が足した項目だけ(図形の `byLayer` の印・`lineTypeScale`、レイヤーの `lineType`・`lineWeight`。Phase 17 の ByLayer・線種・線の太さ)。
この比較は、使い捨ての手順だった(`main` のコードを一時的に取り出して比較し、後で消した)。繰り返すときは、同じ方法で行う。
