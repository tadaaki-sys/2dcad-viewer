// 案件情報・図枠・表題欄の編集(Phase 26。要件 57・58)。React にも画面にも依存しない。どの操作も、1つの変更(Undo は1段階)。
// 表題欄は、ブロックの参照を用紙の上に置く。属性のうち案件情報の項目と同じタグには案件情報が入り、それ以外のタグの値は、レイアウトに持つ。
import type { LibraryEntry } from "../../core/block/blockLibrary";
import { attributeDefinitionsOf, validateAttributeText } from "../../core/block/blockAttributes";
import type { Change } from "../../core/history";
import { MAX_LAYOUT_COORDINATE } from "../../core/layout/layoutRules";
import { createStandardTitleBlock, defaultTitleBlockPosition, MAX_TITLE_BLOCK_SCALE, MIN_TITLE_BLOCK_SCALE, STANDARD_TITLE_BLOCK_NAME, titleBlockCornerPosition } from "../../core/layout/paperContent";
import { getBlock, getLayout } from "../../core/model";
import type { CadDocument } from "../../core/model";
import { fieldLabel, isLinkedTag, PROJECT_INFO_FIELDS, validateInfoValue, validatePdfNamePattern } from "../../core/project/projectInfo";
import type { CadBlock, CadLayout, Point2D, ProjectInfo, ProjectInfoField, SheetInfoField } from "../../types/cad";
import { prepareLibraryImport } from "./blockLibraryImport";
import type { DocumentSession } from "./documentSession";
import type { EditOutcome } from "./editing";

const fail = (message: string): EditOutcome => ({ ok: false, message });
const UNCHANGED = "変更はありません";

// ---- 案件情報 ----

export type ProjectInfoPatch = Partial<Record<ProjectInfoField | "pdfNamePattern", string>>;

/** 案件情報を変える(渡した項目だけ。前後の空白は除く) */
export function setProjectInfo(session: DocumentSession, patch: ProjectInfoPatch): EditOutcome {
  const before = session.document.projectInfo;
  const next: Record<string, string> = { ...before };
  for (const field of PROJECT_INFO_FIELDS) {
    const raw = patch[field.key];
    if (raw === undefined) continue;
    const checked = validateInfoValue(raw, field.label);
    if (!checked.ok) return fail(`案件情報を変えられませんでした: ${checked.error}`);
    next[field.key] = checked.value;
  }
  if (patch.pdfNamePattern !== undefined) {
    const pattern = validatePdfNamePattern(patch.pdfNamePattern);
    if (!pattern.ok) return fail(`案件情報を変えられませんでした: ${pattern.error}`);
    next.pdfNamePattern = pattern.value;
  }
  const after = next as ProjectInfo;
  const changed = [...PROJECT_INFO_FIELDS.map((field) => field.key), "pdfNamePattern" as const].filter((key) => before[key] !== after[key]);
  if (changed.length === 0) return fail(UNCHANGED);
  const outcome = session.apply({ label: "案件情報を変更", changes: [{ kind: "projectInfo", before, after }] });
  if (!outcome.ok) return fail(`案件情報を変えられませんでした: ${outcome.error}`);
  const labels = changed.map((key) => (key === "pdfNamePattern" ? "PDF のファイル名の形" : fieldLabel(key)));
  return { ok: true, message: `案件情報を変更しました(${labels.join("・")})` };
}

// ---- レイアウトごと ----

function find(document: CadDocument, name: string): { layout: CadLayout; index: number } | null {
  const layout = getLayout(document, name);
  return layout === undefined ? null : { layout, index: document.layouts.indexOf(layout) };
}

function replace(session: DocumentSession, found: { layout: CadLayout; index: number }, after: CadLayout, label: string, extra: readonly Change[] = []): { ok: true } | { ok: false; error: string } {
  return session.apply({ label, changes: [...extra, { kind: "layoutReplace", before: found.layout, after, index: found.index }] });
}

/** レイアウトの、図面 1 枚だけの案件情報を変える(空 = 上書きをやめて、図面の案件情報を使う) */
export function setSheetInfo(session: DocumentSession, layoutName: string, field: SheetInfoField, raw: string): EditOutcome {
  const found = find(session.document, layoutName);
  if (found === null) return fail(`レイアウト「${layoutName}」がありません`);
  const checked = validateInfoValue(raw, fieldLabel(field));
  if (!checked.ok) return fail(`変えられませんでした: ${checked.error}`);
  const current = found.layout.sheetInfo ?? {};
  if ((current[field] ?? "") === checked.value) return fail(UNCHANGED);
  const sheet: Partial<Record<SheetInfoField, string>> = { ...current };
  if (checked.value === "") delete sheet[field];
  else sheet[field] = checked.value;
  const { sheetInfo: _old, ...rest } = found.layout;
  void _old;
  const after: CadLayout = Object.keys(sheet).length === 0 ? rest : { ...rest, sheetInfo: sheet };
  const label = `レイアウト「${found.layout.name}」の${fieldLabel(field)}を変更`;
  const outcome = replace(session, found, after, label);
  if (!outcome.ok) return fail(`変えられませんでした: ${outcome.error}`);
  return {
    ok: true,
    message: checked.value === "" ? `レイアウト「${found.layout.name}」の${fieldLabel(field)}を、図面の案件情報に戻しました` : `レイアウト「${found.layout.name}」の${fieldLabel(field)}を「${checked.value}」にしました`,
  };
}

/** 図枠を描く・描かない・とじしろを変える(frame = null で描かない) */
export function setLayoutFrame(session: DocumentSession, layoutName: string, frame: { binding: boolean } | null): EditOutcome {
  const found = find(session.document, layoutName);
  if (found === null) return fail(`レイアウト「${layoutName}」がありません`);
  const current = found.layout.frame;
  if ((current === undefined && frame === null) || (current !== undefined && frame !== null && current.binding === frame.binding)) return fail(UNCHANGED);
  const { frame: _old, ...rest } = found.layout;
  void _old;
  const after: CadLayout = frame === null ? rest : { ...rest, frame: { binding: frame.binding } };
  const outcome = replace(session, found, after, `レイアウト「${found.layout.name}」の図枠を変更`);
  if (!outcome.ok) return fail(`図枠を変えられませんでした: ${outcome.error}`);
  return { ok: true, message: frame === null ? `レイアウト「${found.layout.name}」の図枠を外しました` : `レイアウト「${found.layout.name}」に図枠を描きます(${frame.binding ? "とじしろ 20mm" : "とじしろなし"})` };
}

/** 表題欄に使うブロック: 内蔵の標準・図面のブロック・ライブラリの件 */
export type TitleBlockSource = { kind: "standard" } | { kind: "block"; name: string } | { kind: "library"; entry: LibraryEntry };

/** 表題欄のブロックを決め、図面に無ければ足す変更を作る。決められなければ、理由 */
function resolveSource(document: CadDocument, source: TitleBlockSource): { block: CadBlock; changes: Change[]; added: boolean } | string {
  if (source.kind === "block") {
    const block = getBlock(document, source.name);
    return block === undefined ? `ブロック「${source.name}」がありません` : { block, changes: [], added: false };
  }
  if (source.kind === "library") {
    const prepared = prepareLibraryImport(document, source.entry, "useDrawing");
    return typeof prepared === "string" ? prepared : { block: prepared.target, changes: prepared.changes, added: prepared.changes.length > 0 };
  }
  const existing = getBlock(document, STANDARD_TITLE_BLOCK_NAME);
  if (existing !== undefined) return { block: existing, changes: [], added: false };
  if (!document.layerIndexByName.has("0")) return "レイヤー「0」がありません(標準の表題欄は、レイヤー「0」で作ります)";
  const block = createStandardTitleBlock();
  return { block, changes: [{ kind: "blockAdd", block, index: document.blocks.length }], added: true };
}

/** 表題欄を置く・差し替える(位置は、今の表題欄の位置。無ければ図枠の右下)。属性の値は、新しいブロックにあるタグだけ残す */
export function placeTitleBlock(session: DocumentSession, layoutName: string, source: TitleBlockSource): EditOutcome {
  const document = session.document;
  const found = find(document, layoutName);
  if (found === null) return fail(`レイアウト「${layoutName}」がありません`);
  let resolved: ReturnType<typeof resolveSource>;
  try {
    resolved = resolveSource(document, source);
  } catch (error) {
    return fail(`表題欄を置けませんでした: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof resolved === "string") return fail(`表題欄を置けませんでした: ${resolved}`);
  const { block } = resolved;
  const current = found.layout.titleBlock;
  if (current !== undefined && current.block.toUpperCase() === block.name.toUpperCase() && resolved.changes.length === 0) return fail(UNCHANGED);
  const tags = new Set(attributeDefinitionsOf(block).map((definition) => definition.tag));
  const kept: Record<string, string> = {};
  for (const [tag, value] of Object.entries(current?.attributes ?? {})) if (tags.has(tag) && !isLinkedTag(tag)) kept[tag] = value;
  const after: CadLayout = {
    ...found.layout,
    titleBlock: {
      block: block.name,
      // 初めて置くときは、ブロックの範囲の右下を図枠の右下に合わせる(基準点が右下でない自社の表題欄も、図枠に収める)
      position: current?.position ?? titleBlockCornerPosition(found.layout, block, 1),
      scale: current?.scale ?? 1,
      ...(Object.keys(kept).length === 0 ? {} : { attributes: kept }),
    },
  };
  const outcome = replace(session, found, after, `レイアウト「${found.layout.name}」に表題欄を置く`, resolved.changes);
  if (!outcome.ok) return fail(`表題欄を置けませんでした: ${outcome.error}`);
  const linked = [...tags].filter((tag) => isLinkedTag(tag)).length;
  return {
    ok: true,
    message: `レイアウト「${found.layout.name}」に表題欄「${block.name}」を置きました(属性 ${tags.size} 個のうち、案件情報から入るもの ${linked} 個${resolved.added ? "。ブロックを図面に足しました" : ""})`,
  };
}

/** 表題欄を外す(ブロックの定義は、図面に残す) */
export function removeTitleBlock(session: DocumentSession, layoutName: string): EditOutcome {
  const found = find(session.document, layoutName);
  if (found === null) return fail(`レイアウト「${layoutName}」がありません`);
  if (found.layout.titleBlock === undefined) return fail("表題欄がありません");
  const { titleBlock: _old, ...rest } = found.layout;
  void _old;
  const outcome = replace(session, found, rest, `レイアウト「${found.layout.name}」の表題欄を外す`);
  if (!outcome.ok) return fail(`表題欄を外せませんでした: ${outcome.error}`);
  return { ok: true, message: `レイアウト「${found.layout.name}」の表題欄を外しました` };
}

/** 表題欄を動かす(ブロックの基準点を、用紙の点へ。position = null で、図枠の右下へ戻す) */
export function moveTitleBlock(session: DocumentSession, layoutName: string, position: Point2D | null): EditOutcome {
  const found = find(session.document, layoutName);
  if (found === null) return fail(`レイアウト「${layoutName}」がありません`);
  const current = found.layout.titleBlock;
  if (current === undefined) return fail("表題欄がありません(先に、表題欄を置いてください)");
  const block = getBlock(session.document, current.block);
  const target = position ?? (block === undefined ? defaultTitleBlockPosition(found.layout) : titleBlockCornerPosition(found.layout, block, current.scale));
  if (!Number.isFinite(target.x) || !Number.isFinite(target.y) || Math.abs(target.x) > MAX_LAYOUT_COORDINATE || Math.abs(target.y) > MAX_LAYOUT_COORDINATE) return fail("表題欄を動かせませんでした: 位置が正しくありません");
  if (target.x === current.position.x && target.y === current.position.y) return fail(UNCHANGED);
  const outcome = replace(session, found, { ...found.layout, titleBlock: { ...current, position: { x: target.x, y: target.y } } }, `レイアウト「${found.layout.name}」の表題欄を移動`);
  if (!outcome.ok) return fail(`表題欄を動かせませんでした: ${outcome.error}`);
  return { ok: true, message: position === null ? "表題欄を図枠の右下に戻しました" : `表題欄を ${round(target.x)},${round(target.y)} に動かしました` };
}

/** 表題欄の倍率を変える */
export function setTitleBlockScale(session: DocumentSession, layoutName: string, scale: number): EditOutcome {
  const found = find(session.document, layoutName);
  if (found === null) return fail(`レイアウト「${layoutName}」がありません`);
  const current = found.layout.titleBlock;
  if (current === undefined) return fail("表題欄がありません(先に、表題欄を置いてください)");
  if (!(scale >= MIN_TITLE_BLOCK_SCALE && scale <= MAX_TITLE_BLOCK_SCALE)) return fail(`表題欄の倍率は ${MIN_TITLE_BLOCK_SCALE}〜${MAX_TITLE_BLOCK_SCALE} にしてください`);
  if (scale === current.scale) return fail(UNCHANGED);
  const outcome = replace(session, found, { ...found.layout, titleBlock: { ...current, scale } }, `レイアウト「${found.layout.name}」の表題欄の倍率を変更`);
  if (!outcome.ok) return fail(`倍率を変えられませんでした: ${outcome.error}`);
  return { ok: true, message: `表題欄の倍率を ${scale} にしました` };
}

/** 表題欄の、案件情報から入らない属性の値を変える(空でもよい) */
export function setTitleBlockValue(session: DocumentSession, layoutName: string, tag: string, raw: string): EditOutcome {
  const document = session.document;
  const found = find(document, layoutName);
  if (found === null) return fail(`レイアウト「${layoutName}」がありません`);
  const current = found.layout.titleBlock;
  if (current === undefined) return fail("表題欄がありません(先に、表題欄を置いてください)");
  const key = tag.toUpperCase();
  if (isLinkedTag(key)) return fail(`属性「${key}」には、案件情報から入ります(PROJINFO・パネルの図面の情報で変えてください)`);
  const block = getBlock(document, current.block);
  if (block === undefined || !attributeDefinitionsOf(block).some((definition) => definition.tag === key)) return fail(`表題欄に属性「${key}」がありません`);
  const checked = validateAttributeText(raw);
  if (!checked.ok) return fail(`変えられませんでした: ${checked.error}`);
  if ((current.attributes?.[key] ?? null) === checked.value) return fail(UNCHANGED);
  const attributes = { ...(current.attributes ?? {}), [key]: checked.value };
  const outcome = replace(session, found, { ...found.layout, titleBlock: { ...current, attributes } }, `表題欄の「${key}」を変更`);
  if (!outcome.ok) return fail(`変えられませんでした: ${outcome.error}`);
  return { ok: true, message: `表題欄の「${key}」を「${checked.value}」にしました` };
}

const round = (value: number) => Math.round(value * 100) / 100;
