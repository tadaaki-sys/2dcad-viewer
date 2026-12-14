// 印刷スタイル(Phase 25。要件 56)の編集: 作る(複写)・名前を変える・削除・中身を変える・レイヤーの上書き・取り込み、レイアウトに使うスタイルを決める。
// React にも画面にも依存しない。どの操作も、1 つの変更(Undo は 1 段階)。内蔵のスタイルは変えられない(複写して使う)。
// スタイルの名前を変える・削除するときは、そのスタイルを使うレイアウトも、同じ変更の中で合わせる(削除なら既定のスタイルに戻す)。
import type { Change } from "../../core/history";
import { getLayout } from "../../core/model";
import type { CadDocument } from "../../core/model";
import { DEFAULT_PRINT_STYLE_NAME, findPrintStyle, isBuiltinPrintStyle, MAX_PRINT_STYLES, nextPrintStyleName, normalizeLayerRules, printStyleProblem, validatePrintStyleName } from "../../core/print/printStyle";
import type { CadLayout, PrintLayerRule, PrintStyle } from "../../types/cad";
import type { DocumentSession } from "./documentSession";
import type { EditOutcome } from "./editing";

const fail = (message: string): EditOutcome => ({ ok: false, message });

/** 図面のスタイル(内蔵でない)を名前で引き、表の位置も返す */
function findOwn(document: CadDocument, name: string): { style: PrintStyle; index: number } | null {
  const key = name.toUpperCase();
  const index = document.printStyles.findIndex((style) => style.name.toUpperCase() === key);
  return index < 0 ? null : { style: document.printStyles[index], index };
}

/** 印刷スタイルの名前を持たない(既定のスタイルを使う)レイアウト */
function withoutPrintStyle(layout: CadLayout): CadLayout {
  return { name: layout.name, paper: layout.paper, orientation: layout.orientation, viewports: layout.viewports };
}

/** スタイル name(大文字小文字を区別しない)を使うレイアウトの印刷スタイルを、to にする(null なら既定に戻す)変更 */
function layoutChangesForStyle(document: CadDocument, name: string, to: string | null): Change[] {
  const key = name.toUpperCase();
  const changes: Change[] = [];
  document.layouts.forEach((layout, index) => {
    if (layout.printStyle === undefined || layout.printStyle.toUpperCase() !== key) return;
    changes.push({ kind: "layoutReplace", before: layout, after: to === null ? withoutPrintStyle(layout) : { ...layout, printStyle: to }, index });
  });
  return changes;
}

/** スタイルを作る(base のスタイルの複写。省くと「モノクロ標準」)。名前を省くと「元の名前 (2)」… 作ったスタイルの名前も返す */
export function createPrintStyle(session: DocumentSession, base: string = DEFAULT_PRINT_STYLE_NAME, name?: string): EditOutcome & { name?: string } {
  const document = session.document;
  const source = findPrintStyle(document.printStyles, base);
  if (source === undefined) return fail(`印刷スタイル「${base}」はありません`);
  if (document.printStyles.length >= MAX_PRINT_STYLES) return fail(`印刷スタイルを作れませんでした: 印刷スタイルは ${MAX_PRINT_STYLES} 個までです`);
  const checked = validatePrintStyleName(name ?? nextPrintStyleName(document.printStyles, source.name), document.printStyles);
  if (!checked.ok) return fail(`印刷スタイルを作れませんでした: ${checked.error}`);
  const style: PrintStyle = { ...source, name: checked.value, weights: { ...source.weights }, layers: source.layers.map((rule) => ({ ...rule })) };
  const outcome = session.apply({ label: `印刷スタイル「${style.name}」を作成`, changes: [{ kind: "printStyleAdd", style, index: document.printStyles.length }] });
  if (!outcome.ok) return fail(`印刷スタイルを作れませんでした: ${outcome.error}`);
  return { ok: true, message: `印刷スタイル「${style.name}」を作りました(「${source.name}」の複写)`, name: style.name };
}

export function renamePrintStyle(session: DocumentSession, from: string, to: string): EditOutcome {
  if (isBuiltinPrintStyle(from)) return fail(`「${from}」は内蔵のスタイルなので、名前を変えられません`);
  const found = findOwn(session.document, from);
  if (found === null) return fail(`印刷スタイル「${from}」はありません`);
  const checked = validatePrintStyleName(to, session.document.printStyles, found.style.name);
  if (!checked.ok) return fail(`名前を変えられませんでした: ${checked.error}`);
  if (checked.value === found.style.name) return fail("名前が同じです");
  const outcome = session.apply({
    label: `印刷スタイル「${found.style.name}」を「${checked.value}」に名前変更`,
    changes: [{ kind: "printStyleReplace", before: found.style, after: { ...found.style, name: checked.value }, index: found.index }, ...layoutChangesForStyle(session.document, found.style.name, checked.value)],
  });
  if (!outcome.ok) return fail(`名前を変えられませんでした: ${outcome.error}`);
  return { ok: true, message: `印刷スタイル「${found.style.name}」を「${checked.value}」に変えました` };
}

/** スタイルを削除する。使っていたレイアウトは、既定のスタイル(モノクロ標準)に戻す */
export function deletePrintStyle(session: DocumentSession, name: string): EditOutcome {
  if (isBuiltinPrintStyle(name)) return fail(`「${name}」は内蔵のスタイルなので、削除できません`);
  const found = findOwn(session.document, name);
  if (found === null) return fail(`印刷スタイル「${name}」はありません`);
  const followers = layoutChangesForStyle(session.document, found.style.name, null);
  const outcome = session.apply({ label: `印刷スタイル「${found.style.name}」を削除`, changes: [{ kind: "printStyleRemove", style: found.style, index: found.index }, ...followers] });
  if (!outcome.ok) return fail(`削除できませんでした: ${outcome.error}`);
  const note = followers.length > 0 ? `(使っていたレイアウト ${followers.length} 個は「${DEFAULT_PRINT_STYLE_NAME}」に戻しました)` : "";
  return { ok: true, message: `印刷スタイル「${found.style.name}」を削除しました${note}` };
}

/** スタイルの中身(名前・レイヤーの上書き以外)を変える */
export type PrintStylePatch = Partial<Pick<PrintStyle, "colorMode" | "useObjectLineWeight">> & { weights?: Partial<PrintStyle["weights"]> };

function replaceStyle(session: DocumentSession, name: string, make: (style: PrintStyle) => PrintStyle, label: string): EditOutcome {
  if (isBuiltinPrintStyle(name)) return fail(`「${name}」は内蔵のスタイルなので、変えられません(複写して使ってください)`);
  const found = findOwn(session.document, name);
  if (found === null) return fail(`印刷スタイル「${name}」はありません`);
  const after = make(found.style);
  const problem = printStyleProblem(after);
  if (problem !== null) return fail(problem);
  if (JSON.stringify(after) === JSON.stringify(found.style)) return fail("変更はありません");
  const outcome = session.apply({ label: `印刷スタイル「${found.style.name}」の${label}`, changes: [{ kind: "printStyleReplace", before: found.style, after, index: found.index }] });
  if (!outcome.ok) return fail(`変えられませんでした: ${outcome.error}`);
  return { ok: true, message: `印刷スタイル「${found.style.name}」の${label}を変えました` };
}

export function updatePrintStyle(session: DocumentSession, name: string, patch: PrintStylePatch): EditOutcome {
  return replaceStyle(
    session,
    name,
    (style) => ({
      ...style,
      ...(patch.colorMode === undefined ? {} : { colorMode: patch.colorMode }),
      ...(patch.useObjectLineWeight === undefined ? {} : { useObjectLineWeight: patch.useObjectLineWeight }),
      weights: { ...style.weights, ...patch.weights },
    }),
    "設定",
  );
}

/** レイヤーの上書きを変える。lineWeight: null = 太さの上書きをやめる。上書きが無くなったレイヤーは、表から除く */
export function setPrintStyleLayerRule(session: DocumentSession, name: string, layer: string, patch: { lineWeight?: number | null; plot?: boolean }): EditOutcome {
  if (!session.document.layerIndexByName.has(layer)) return fail(`レイヤー「${layer}」はありません`);
  return replaceStyle(
    session,
    name,
    (style) => {
      const current = style.layers.find((rule) => rule.layer === layer) ?? { layer, plot: true };
      const lineWeight = patch.lineWeight === undefined ? current.lineWeight : patch.lineWeight === null ? undefined : patch.lineWeight;
      const next: PrintLayerRule = { layer, plot: patch.plot ?? current.plot, ...(lineWeight === undefined ? {} : { lineWeight }) };
      const exists = style.layers.some((rule) => rule.layer === layer);
      const layers = exists ? style.layers.map((rule) => (rule.layer === layer ? next : rule)) : [...style.layers, next];
      return { ...style, layers: normalizeLayerRules(layers) };
    },
    `レイヤー「${layer}」の設定`,
  );
}

/** レイアウトに使う印刷スタイルを決める(既定のスタイルなら、名前を持たない) */
export function setLayoutPrintStyle(session: DocumentSession, layoutName: string, styleName: string): EditOutcome {
  const layout = getLayout(session.document, layoutName);
  if (layout === undefined) return fail(`レイアウト「${layoutName}」はありません`);
  const style = findPrintStyle(session.document.printStyles, styleName);
  if (style === undefined) return fail(`印刷スタイル「${styleName}」はありません`);
  if ((layout.printStyle ?? DEFAULT_PRINT_STYLE_NAME) === style.name) return fail("変更はありません");
  const after = style.name === DEFAULT_PRINT_STYLE_NAME ? withoutPrintStyle(layout) : { ...layout, printStyle: style.name };
  const index = session.document.layouts.indexOf(layout);
  const outcome = session.apply({ label: `レイアウト「${layout.name}」の印刷スタイルを「${style.name}」に`, changes: [{ kind: "layoutReplace", before: layout, after, index }] });
  if (!outcome.ok) return fail(`印刷スタイルを変えられませんでした: ${outcome.error}`);
  return { ok: true, message: `レイアウト「${layout.name}」の印刷スタイルを「${style.name}」にしました` };
}

/**
 * ほかのプロジェクトから読んだスタイルを取り込む(1 つの変更)。同じ名前のスタイルは、取り込んだもので置き換える。
 * droppedLayerRules = 読むときに除いた、今の図面に無いレイヤーの上書きの数(知らせに使う)
 */
export function importPrintStyles(session: DocumentSession, styles: readonly PrintStyle[], droppedLayerRules = 0): EditOutcome {
  if (styles.length === 0) return fail("取り込む印刷スタイルがありません(そのプロジェクトには、内蔵のスタイルしかありません)");
  const changes: Change[] = [];
  let count = session.document.printStyles.length;
  let added = 0;
  let replaced = 0;
  for (const style of styles) {
    const found = findOwn(session.document, style.name);
    if (found !== null) {
      if (JSON.stringify(found.style) === JSON.stringify(style)) continue;
      changes.push({ kind: "printStyleReplace", before: found.style, after: { ...style, name: found.style.name }, index: found.index });
      replaced++;
    } else {
      if (count >= MAX_PRINT_STYLES) return fail(`取り込めませんでした: 印刷スタイルは ${MAX_PRINT_STYLES} 個までです`);
      changes.push({ kind: "printStyleAdd", style, index: count++ });
      added++;
    }
  }
  if (changes.length === 0) return fail("取り込む印刷スタイルは、すべて同じ中身ですでにあります");
  const outcome = session.apply({ label: `印刷スタイルを取り込み(${added + replaced} 個)`, changes });
  if (!outcome.ok) return fail(`取り込めませんでした: ${outcome.error}`);
  const dropped = droppedLayerRules > 0 ? `。この図面に無いレイヤーの設定 ${droppedLayerRules} 個は除きました` : "";
  return { ok: true, message: `印刷スタイルを取り込みました(追加 ${added} 個・置き換え ${replaced} 個${dropped})` };
}

// ---- レイヤーの名前の変更・削除に、スタイルのレイヤーの上書きを合わせる ----

/** レイヤーの名前が from から to に変わる(to = null なら削除される)ときに、スタイルのレイヤーの上書きを合わせる変更(レイヤーの変更と同じ変更に入れる) */
export function printStyleChangesForLayer(document: CadDocument, from: string, to: string | null): Change[] {
  const changes: Change[] = [];
  document.printStyles.forEach((style, index) => {
    if (!style.layers.some((rule) => rule.layer === from)) return;
    const layers = to === null ? style.layers.filter((rule) => rule.layer !== from) : style.layers.map((rule) => (rule.layer === from ? { ...rule, layer: to } : rule));
    changes.push({ kind: "printStyleReplace", before: style, after: { ...style, layers }, index });
  });
  return changes;
}
