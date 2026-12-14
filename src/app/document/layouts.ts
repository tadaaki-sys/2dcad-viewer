// レイアウト(Phase 24。要件 51〜54)の編集: レイアウトを作る・名前を変える・複写・削除・用紙の設定、ビューポートを置く・尺度・映す範囲・ロック・
// レイヤーの表示・位置と大きさ・削除。React にも画面にも依存しない。どの操作も、1つの変更(Undo は1段階)。
// レイアウトのタブでは、モデルは見るだけ(作図・編集はモデルのタブで行う)。
import type { Change } from "../../core/history";
import { getBlock, getLayout } from "../../core/model";
import type { CadDocument } from "../../core/model";
import {
  createDefaultLayout,
  fitViewport,
  formatScale,
  MAX_LAYOUTS,
  MAX_VIEWPORT_SCALE,
  MAX_VIEWPORTS,
  MIN_VIEWPORT_SCALE,
  nextLayoutName,
  nextViewportId,
  paperDimensions,
  validateLayoutName,
  viewportFromCorners,
  viewportPaperBounds,
  viewportProblem,
} from "../../core/layout/layoutRules";
import { titleBlockCornerPosition } from "../../core/layout/paperContent";
import type { CadBounds, CadLayout, CadViewport, PaperOrientation, PaperSize, Point2D } from "../../types/cad";
import type { DocumentSession } from "./documentSession";
import type { EditOutcome } from "./editing";

const fail = (message: string): EditOutcome => ({ ok: false, message });

/** 名前でレイアウトを引き、表の位置も返す */
function find(document: CadDocument, name: string): { layout: CadLayout; index: number } | null {
  const layout = getLayout(document, name);
  return layout === undefined ? null : { layout, index: document.layouts.indexOf(layout) };
}

/** レイアウトを1つ置き換える変更を適用する */
function replaceLayout(session: DocumentSession, before: CadLayout, after: CadLayout, label: string): { ok: true } | { ok: false; error: string } {
  const index = session.document.layouts.indexOf(before);
  return session.apply({ label, changes: [{ kind: "layoutReplace", before, after, index }] });
}

// ---- レイアウト ----

export type CreateLayoutInput = { name?: string; paper: PaperSize; orientation: PaperOrientation; modelBounds: CadBounds | null };

/** レイアウトを作る(表の最後に足す)。用紙の余白の内側いっぱいに、モデル全体が入るビューポートを1つ置く。作ったレイアウトの名前も返す */
export function createLayout(session: DocumentSession, input: CreateLayoutInput): EditOutcome & { name?: string } {
  const document = session.document;
  if (document.layouts.length >= MAX_LAYOUTS) return fail(`レイアウトを作れませんでした: レイアウトは ${MAX_LAYOUTS} 個までです`);
  const name = validateLayoutName(input.name ?? nextLayoutName(document.layouts), document.layouts);
  if (!name.ok) return fail(`レイアウトを作れませんでした: ${name.error}`);
  const layout = createDefaultLayout(name.value, input.paper, input.orientation, input.modelBounds);
  const outcome = session.apply({ label: `レイアウト「${layout.name}」を作成`, changes: [{ kind: "layoutAdd", layout, index: document.layouts.length }] });
  if (!outcome.ok) return fail(`レイアウトを作れませんでした: ${outcome.error}`);
  const scale = layout.viewports[0] === undefined ? "" : `。ビューポートの尺度 ${formatScale(layout.viewports[0].scale)}`;
  return { ok: true, message: `レイアウト「${layout.name}」を作りました(${layout.paper} ${orientationLabel(layout.orientation)}${scale})`, name: layout.name };
}

export function orientationLabel(orientation: PaperOrientation): string {
  return orientation === "landscape" ? "横" : "縦";
}

export function renameLayout(session: DocumentSession, from: string, to: string): EditOutcome {
  const found = find(session.document, from);
  if (found === null) return fail(`レイアウト「${from}」はありません`);
  const name = validateLayoutName(to, session.document.layouts, found.layout.name);
  if (!name.ok) return fail(`名前を変えられませんでした: ${name.error}`);
  if (name.value === found.layout.name) return fail("名前が同じです");
  const outcome = replaceLayout(session, found.layout, { ...found.layout, name: name.value }, `レイアウト「${found.layout.name}」を「${name.value}」に名前変更`);
  if (!outcome.ok) return fail(`名前を変えられませんでした: ${outcome.error}`);
  return { ok: true, message: `レイアウト「${found.layout.name}」を「${name.value}」に変えました` };
}

/** レイアウトを複写する(すぐ後ろに入れる)。名前を省くと「元の名前 (2)」… */
export function copyLayout(session: DocumentSession, from: string, to?: string): EditOutcome & { name?: string } {
  const document = session.document;
  const found = find(document, from);
  if (found === null) return fail(`レイアウト「${from}」はありません`);
  if (document.layouts.length >= MAX_LAYOUTS) return fail(`複写できませんでした: レイアウトは ${MAX_LAYOUTS} 個までです`);
  const name = validateLayoutName(to ?? nextLayoutName(document.layouts, found.layout.name), document.layouts);
  if (!name.ok) return fail(`複写できませんでした: ${name.error}`);
  const layout: CadLayout = { ...found.layout, name: name.value, viewports: found.layout.viewports.map((viewport) => ({ ...viewport })) };
  const outcome = session.apply({ label: `レイアウト「${found.layout.name}」を複写`, changes: [{ kind: "layoutAdd", layout, index: found.index + 1 }] });
  if (!outcome.ok) return fail(`複写できませんでした: ${outcome.error}`);
  return { ok: true, message: `レイアウト「${found.layout.name}」を「${name.value}」に複写しました`, name: name.value };
}

export function deleteLayout(session: DocumentSession, name: string): EditOutcome {
  const found = find(session.document, name);
  if (found === null) return fail(`レイアウト「${name}」はありません`);
  const outcome = session.apply({ label: `レイアウト「${found.layout.name}」を削除`, changes: [{ kind: "layoutRemove", layout: found.layout, index: found.index }] });
  if (!outcome.ok) return fail(`削除できませんでした: ${outcome.error}`);
  return { ok: true, message: `レイアウト「${found.layout.name}」を削除しました` };
}

/** 用紙の大きさ・向きを変える(PAGESETUP)。ビューポートは動かさない(用紙からはみ出すものがあれば、知らせる) */
export function setPageSetup(session: DocumentSession, name: string, paper: PaperSize, orientation: PaperOrientation): EditOutcome {
  const found = find(session.document, name);
  if (found === null) return fail(`レイアウト「${name}」はありません`);
  if (found.layout.paper === paper && found.layout.orientation === orientation) return fail("変更がありません(同じ用紙です)");
  // 表題欄が図枠の右下(既定の位置)にあれば、新しい用紙の右下へ動かす(図枠は、用紙から決まる)
  const titleBlock = found.layout.titleBlock;
  const block = titleBlock === undefined ? undefined : getBlock(session.document, titleBlock.block);
  const oldCorner = titleBlock === undefined || block === undefined ? null : titleBlockCornerPosition(found.layout, block, titleBlock.scale);
  const movedTitleBlock =
    titleBlock !== undefined && block !== undefined && oldCorner !== null && titleBlock.position.x === oldCorner.x && titleBlock.position.y === oldCorner.y
      ? { titleBlock: { ...titleBlock, position: titleBlockCornerPosition({ ...found.layout, paper, orientation }, block, titleBlock.scale) } }
      : {};
  const outcome = replaceLayout(session, found.layout, { ...found.layout, paper, orientation, ...movedTitleBlock }, `レイアウト「${found.layout.name}」の用紙を変更`);
  if (!outcome.ok) return fail(`用紙を変えられませんでした: ${outcome.error}`);
  const { width, height } = paperDimensions(paper, orientation);
  const outside = found.layout.viewports.filter((viewport) => {
    const bounds = viewportPaperBounds(viewport);
    return bounds.min.x < 0 || bounds.min.y < 0 || bounds.max.x > width || bounds.max.y > height;
  });
  const note = outside.length > 0 ? `。ビューポート ${outside.map((viewport) => viewport.id).join("・")} が用紙からはみ出しています(ビューポートを置き直すか、削除してください)` : "";
  return { ok: true, message: `レイアウト「${found.layout.name}」の用紙を ${paper} ${orientationLabel(orientation)} にしました${note}` };
}

// ---- ビューポート ----

/** 用紙の2点を対角として、ビューポートを置く(MVIEW)。尺度は、モデル全体が入る標準の尺度 */
export function addViewport(session: DocumentSession, layoutName: string, a: Point2D, b: Point2D, modelBounds: CadBounds | null): EditOutcome & { id?: string } {
  const found = find(session.document, layoutName);
  if (found === null) return fail(`レイアウト「${layoutName}」はありません`);
  if (found.layout.viewports.length >= MAX_VIEWPORTS) return fail(`ビューポートを置けませんでした: 1つのレイアウトに ${MAX_VIEWPORTS} 個までです`);
  const id = nextViewportId(found.layout);
  const viewport = viewportFromCorners(id, a, b, modelBounds);
  if (viewport === null) return fail("ビューポートを置けませんでした: 幅・高さが小さすぎます(1mm 以上にしてください)");
  const problem = viewportProblem(viewport);
  if (problem !== null) return fail(`ビューポートを置けませんでした: ${problem}`);
  const outcome = replaceLayout(session, found.layout, { ...found.layout, viewports: [...found.layout.viewports, viewport] }, `ビューポート ${id} を置く`);
  if (!outcome.ok) return fail(`ビューポートを置けませんでした: ${outcome.error}`);
  return { ok: true, message: `ビューポート ${id} を置きました(尺度 ${formatScale(viewport.scale)}・${round(viewport.width)} × ${round(viewport.height)} mm)`, id };
}

const round = (value: number): string => String(Math.round(value * 100) / 100);

/** ビューポートの変更。scale・viewCenter はロックされていると変えられない(尺度ロック)。位置・大きさ・ロック・レイヤーの表示は、いつでも変えられる */
export type ViewportPatch = Partial<Pick<CadViewport, "center" | "width" | "height" | "viewCenter" | "scale" | "locked" | "hiddenLayers">>;

/** ビューポートを変える(1つの変更)。label は Undo の名前(「…を変更」)。知らせの文は「label + しました」 */
export function updateViewport(session: DocumentSession, layoutName: string, id: string, patch: ViewportPatch, label: string): EditOutcome {
  const found = find(session.document, layoutName);
  if (found === null) return fail(`レイアウト「${layoutName}」はありません`);
  const before = found.layout.viewports.find((viewport) => viewport.id === id);
  if (before === undefined) return fail(`ビューポート ${id} はありません`);
  const viewChange = (patch.scale !== undefined && patch.scale !== before.scale) || (patch.viewCenter !== undefined && (patch.viewCenter.x !== before.viewCenter.x || patch.viewCenter.y !== before.viewCenter.y));
  // ロックを外す変更と一緒なら、尺度・映す範囲も変えてよい
  if (viewChange && before.locked && patch.locked !== false) return fail(`ビューポート ${id} はロックされています(尺度・映す範囲は変えられません。先にロックを解除してください)`);
  if (patch.scale !== undefined && !(patch.scale >= MIN_VIEWPORT_SCALE && patch.scale <= MAX_VIEWPORT_SCALE)) return fail(`尺度は ${formatScale(MAX_VIEWPORT_SCALE)} 〜 ${formatScale(MIN_VIEWPORT_SCALE)} の範囲にしてください`);
  if ((patch.width !== undefined && !(patch.width >= 1)) || (patch.height !== undefined && !(patch.height >= 1))) return fail("ビューポートの幅・高さは、1mm 以上にしてください");
  const after: CadViewport = { ...before, ...patch };
  // 作れたものは必ずプロジェクトファイルから読み戻せるように、読むときと同じ決まりで確かめる
  const problem = viewportProblem(after);
  if (problem !== null) return fail(problem);
  if (sameViewport(before, after)) return fail("変更がありません");
  const viewports = found.layout.viewports.map((viewport) => (viewport === before ? after : viewport));
  const outcome = replaceLayout(session, found.layout, { ...found.layout, viewports }, label);
  if (!outcome.ok) return fail(`ビューポートを変えられませんでした: ${outcome.error}`);
  return { ok: true, message: `${label}しました` };
}

function sameViewport(a: CadViewport, b: CadViewport): boolean {
  return (
    a.center.x === b.center.x &&
    a.center.y === b.center.y &&
    a.width === b.width &&
    a.height === b.height &&
    a.viewCenter.x === b.viewCenter.x &&
    a.viewCenter.y === b.viewCenter.y &&
    a.scale === b.scale &&
    a.locked === b.locked &&
    a.hiddenLayers.length === b.hiddenLayers.length &&
    a.hiddenLayers.every((name, i) => name === b.hiddenLayers[i])
  );
}

export function setViewportScale(session: DocumentSession, layoutName: string, id: string, scale: number): EditOutcome {
  return updateViewport(session, layoutName, id, { scale }, `ビューポート ${id} の尺度を ${formatScale(scale)} に変更`);
}

export function setViewportLocked(session: DocumentSession, layoutName: string, id: string, locked: boolean): EditOutcome {
  return updateViewport(session, layoutName, id, { locked }, locked ? `ビューポート ${id} をロック` : `ビューポート ${id} のロックを解除`);
}

/** ビューポートで、レイヤーを表示しない・表示する(モデルの表示には影響しない) */
export function setViewportLayerHidden(session: DocumentSession, layoutName: string, id: string, layerName: string, hidden: boolean): EditOutcome {
  const found = find(session.document, layoutName);
  const viewport = found?.layout.viewports.find((item) => item.id === id);
  if (viewport === undefined) return fail(found === null ? `レイアウト「${layoutName}」はありません` : `ビューポート ${id} はありません`);
  if (!session.document.layerIndexByName.has(layerName)) return fail(`レイヤー「${layerName}」はありません`);
  const has = viewport.hiddenLayers.includes(layerName);
  if (has === hidden) return fail("変更がありません");
  const hiddenLayers = hidden ? [...viewport.hiddenLayers, layerName] : viewport.hiddenLayers.filter((name) => name !== layerName);
  return updateViewport(session, layoutName, id, { hiddenLayers }, `ビューポート ${id} でレイヤー「${layerName}」を${hidden ? "非表示に" : "表示に"}`);
}

/** ビューポートに、モデル全体(bounds)が入るように、尺度の一覧から尺度を選び、中心を合わせる */
export function fitViewportToModel(session: DocumentSession, layoutName: string, id: string, bounds: CadBounds | null): EditOutcome {
  const found = find(session.document, layoutName);
  const viewport = found?.layout.viewports.find((item) => item.id === id);
  if (viewport === undefined) return fail(found === null ? `レイアウト「${layoutName}」はありません` : `ビューポート ${id} はありません`);
  const fitted = fitViewport(viewport, bounds);
  const outcome = updateViewport(session, layoutName, id, { scale: fitted.scale, viewCenter: fitted.viewCenter }, `ビューポート ${id} にモデル全体を表示`);
  return outcome.ok ? { ok: true, message: `ビューポート ${id} にモデル全体を入れました(尺度 ${formatScale(fitted.scale)})` } : outcome;
}

export function deleteViewport(session: DocumentSession, layoutName: string, id: string): EditOutcome {
  const found = find(session.document, layoutName);
  if (found === null) return fail(`レイアウト「${layoutName}」はありません`);
  if (!found.layout.viewports.some((viewport) => viewport.id === id)) return fail(`ビューポート ${id} はありません`);
  const outcome = replaceLayout(session, found.layout, { ...found.layout, viewports: found.layout.viewports.filter((viewport) => viewport.id !== id) }, `ビューポート ${id} を削除`);
  if (!outcome.ok) return fail(`ビューポートを削除できませんでした: ${outcome.error}`);
  return { ok: true, message: `ビューポート ${id} を削除しました` };
}

// ---- レイヤーの名前の変更・削除に、ビューポートのレイヤーの表示を合わせる ----

/**
 * レイヤーの名前が from から to に変わる(to = null なら、削除される)ときに、ビューポートの「表示しないレイヤー」を合わせる変更。
 * レイヤーの変更と同じ変更(Undo の1段階)に入れる
 */
export function layoutChangesForLayer(document: CadDocument, from: string, to: string | null): Change[] {
  const changes: Change[] = [];
  document.layouts.forEach((layout, index) => {
    if (!layout.viewports.some((viewport) => viewport.hiddenLayers.includes(from))) return;
    const viewports = layout.viewports.map((viewport) =>
      viewport.hiddenLayers.includes(from) ? { ...viewport, hiddenLayers: to === null ? viewport.hiddenLayers.filter((name) => name !== from) : viewport.hiddenLayers.map((name) => (name === from ? to : name)) } : viewport,
    );
    changes.push({ kind: "layoutReplace", before: layout, after: { ...layout, viewports }, index });
  });
  return changes;
}
