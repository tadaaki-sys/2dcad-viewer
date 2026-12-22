// 改訂の編集(Phase 32。要件 83)。React にも画面にも依存しない。どの操作も、1つの変更(Undo は1段階)。
// 改訂の表は図面に 1 つ(古い順。最後が最新)。最新の記号は、案件情報の「改訂」に入る:
//  - 改訂を足したとき: いつも、足した記号にする(前の値と違えば、メッセージで知らせる)
//  - 直す・消す・並べ替えで最新の記号が変わったとき: 案件情報の「改訂」が前の最新の記号と同じ(連動していた)ときだけ、合わせる
// レイアウトの改訂表(用紙の上の表)は、置く・外す・動かす・倍率を変える。行は、改訂の表から、そのたびに作る。
import type { Change } from "../../core/history";
import { MAX_LAYOUT_COORDINATE } from "../../core/layout/layoutRules";
import { defaultRevisionTablePosition, MAX_REVISION_TABLE_SCALE, MIN_REVISION_TABLE_SCALE, revisionTableOverflows } from "../../core/layout/revisionTable";
import { getLayout } from "../../core/model";
import type { CadDocument } from "../../core/model";
import { latestRevisionNumber, MAX_REVISIONS, nextRevisionNumber, REVISION_FIELD_LABELS, revisionsProblem, validateRevisionField } from "../../core/revision/revisions";
import type { CadLayout, CadRevision, Point2D } from "../../types/cad";
import type { DocumentSession } from "./documentSession";
import type { EditOutcome } from "./editing";

const fail = (message: string): EditOutcome => ({ ok: false, message });
const UNCHANGED = "変更はありません";
const FIELDS = ["number", "date", "description", "designer"] as const;

export type RevisionPatch = Partial<Record<keyof CadRevision, string>>;

/** 改訂を足すときの最初の値: 次の記号・今日の日付・案件情報の設計者 */
export function revisionDefaults(document: Pick<CadDocument, "revisions" | "projectInfo">, today: string): CadRevision {
  return { number: nextRevisionNumber(document.revisions), date: today, description: "", designer: document.projectInfo.designer };
}

/** 項目を確かめて、改訂にする(渡さない項目は base のまま)。記号が、ほかの改訂(skip 番目を除く)と重なれば断る */
function checkRevision(base: CadRevision, patch: RevisionPatch, others: readonly CadRevision[], skip: number): CadRevision | string {
  const next: Record<keyof CadRevision, string> = { ...base };
  for (const field of FIELDS) {
    const raw = patch[field];
    if (raw === undefined) continue;
    const checked = validateRevisionField(field, raw);
    if (!checked.ok) return checked.error;
    next[field] = checked.value;
  }
  const key = next.number.toUpperCase();
  if (others.some((revision, i) => i !== skip && revision.number.toUpperCase() === key)) return `改訂の記号「${next.number}」は、すでに使われています`;
  return next;
}

/** 改訂の表を置き換える変更と、案件情報の「改訂」を合わせる変更(force = いつも合わせる)。合わせたら、その前と後 */
function revisionChanges(document: CadDocument, after: readonly CadRevision[], force: boolean): { changes: Change[]; synced: { from: string; to: string } | null } {
  const changes: Change[] = [{ kind: "revisions", before: document.revisions, after }];
  const info = document.projectInfo;
  const oldLatest = latestRevisionNumber(document.revisions);
  const newLatest = latestRevisionNumber(after);
  const linked = force || (oldLatest !== newLatest && info.revision === oldLatest);
  if (!linked || info.revision === newLatest) return { changes, synced: null };
  changes.push({ kind: "projectInfo", before: info, after: { ...info, revision: newLatest } });
  return { changes, synced: { from: info.revision, to: newLatest } };
}

function syncedNote(synced: { from: string; to: string } | null): string {
  if (synced === null) return "";
  if (synced.to === "") return `。案件情報の改訂「${synced.from}」を空にしました`;
  return synced.from === "" ? `。案件情報の改訂を「${synced.to}」にしました` : `。案件情報の改訂を「${synced.from}」から「${synced.to}」にしました`;
}

/** 改訂表が用紙からはみ出すレイアウトの名前(改訂を足す・直すと、表が高くなるため。Codex の指摘) */
function overflowingLayouts(document: CadDocument): string[] {
  return document.layouts.filter((layout) => layout.revisionTable !== undefined && revisionTableOverflows(layout, layout.revisionTable, document.revisions)).map((layout) => layout.name);
}

function overflowLayoutsNote(names: readonly string[]): string {
  if (names.length === 0) return "";
  const shown = names.slice(0, 3).map((name) => `「${name}」`).join("・");
  return `(レイアウト${shown}${names.length > 3 ? ` ほか ${names.length - 3} 枚` : ""}の改訂表が、用紙からはみ出しています。レイアウトのパネルで位置か倍率を直してください)`;
}

function applyRevisions(session: DocumentSession, after: readonly CadRevision[], label: string, force: boolean): { ok: true; note: string } | { ok: false; message: string } {
  const problem = revisionsProblem(after);
  if (problem !== null) return { ok: false, message: problem };
  const { changes, synced } = revisionChanges(session.document, after, force);
  const outcome = session.apply({ label, changes });
  if (!outcome.ok) return { ok: false, message: outcome.error };
  return { ok: true, note: `${syncedNote(synced)}${overflowLayoutsNote(overflowingLayouts(session.document))}` };
}

/** 改訂を、表の最後(最新)に足す。値は defaults(revisionDefaults)に patch を重ねたもの。案件情報の「改訂」も、この記号にする */
export function addRevision(session: DocumentSession, today: string, patch: RevisionPatch = {}): EditOutcome {
  const document = session.document;
  if (document.revisions.length >= MAX_REVISIONS) return fail(`改訂を足せませんでした: 改訂は ${MAX_REVISIONS} 個までです`);
  const checked = checkRevision(revisionDefaults(document, today), patch, document.revisions, -1);
  if (typeof checked === "string") return fail(`改訂を足せませんでした: ${checked}`);
  const result = applyRevisions(session, [...document.revisions, checked], `改訂「${checked.number}」を追加`, true);
  if (!result.ok) return fail(`改訂を足せませんでした: ${result.message}`);
  return { ok: true, message: `改訂「${checked.number}」を足しました${result.note}` };
}

/** index 番目(0 から。古い順)の改訂を直す(渡した項目だけ) */
export function updateRevision(session: DocumentSession, index: number, patch: RevisionPatch): EditOutcome {
  const document = session.document;
  const current = document.revisions[index];
  if (current === undefined) return fail("その改訂はありません");
  const checked = checkRevision(current, patch, document.revisions, index);
  if (typeof checked === "string") return fail(`改訂を直せませんでした: ${checked}`);
  const changed = FIELDS.filter((field) => checked[field] !== current[field]);
  if (changed.length === 0) return fail(UNCHANGED);
  const after = document.revisions.slice();
  after[index] = checked;
  const result = applyRevisions(session, after, `改訂「${current.number}」を変更`, false);
  if (!result.ok) return fail(`改訂を直せませんでした: ${result.message}`);
  return { ok: true, message: `改訂「${checked.number}」の${changed.map((field) => REVISION_FIELD_LABELS[field]).join("・")}を変更しました${result.note}` };
}

/** index 番目の改訂を消す */
export function deleteRevision(session: DocumentSession, index: number): EditOutcome {
  const document = session.document;
  const current = document.revisions[index];
  if (current === undefined) return fail("その改訂はありません");
  const after = document.revisions.filter((_, i) => i !== index);
  const result = applyRevisions(session, after, `改訂「${current.number}」を削除`, false);
  if (!result.ok) return fail(`改訂を消せませんでした: ${result.message}`);
  return { ok: true, message: `改訂「${current.number}」を消しました${result.note}` };
}

/** index 番目の改訂を、delta だけ動かす(-1 = 古い方へ、+1 = 新しい方へ) */
export function moveRevision(session: DocumentSession, index: number, delta: -1 | 1): EditOutcome {
  const document = session.document;
  const current = document.revisions[index];
  if (current === undefined) return fail("その改訂はありません");
  const target = index + delta;
  if (target < 0 || target >= document.revisions.length) return fail(UNCHANGED);
  const after = document.revisions.slice();
  after[index] = after[target];
  after[target] = current;
  const result = applyRevisions(session, after, `改訂「${current.number}」の並びを変更`, false);
  if (!result.ok) return fail(`並びを変えられませんでした: ${result.message}`);
  return { ok: true, message: `改訂「${current.number}」を${delta < 0 ? "古い方" : "新しい方"}へ動かしました${result.note}` };
}

// ---- レイアウトの改訂表 ----

function find(document: CadDocument, name: string): { layout: CadLayout; index: number } | null {
  const layout = getLayout(document, name);
  return layout === undefined ? null : { layout, index: document.layouts.indexOf(layout) };
}

function replace(session: DocumentSession, found: { layout: CadLayout; index: number }, after: CadLayout, label: string) {
  return session.apply({ label, changes: [{ kind: "layoutReplace", before: found.layout, after, index: found.index }] });
}

function overflowNote(document: CadDocument, layout: CadLayout): string {
  return layout.revisionTable !== undefined && revisionTableOverflows(layout, layout.revisionTable, document.revisions) ? "(改訂表が用紙からはみ出しています。位置か倍率を直してください)" : "";
}

/** 改訂表を置く(表題欄があれば、その上。無ければ、図枠の右下) */
export function placeRevisionTable(session: DocumentSession, layoutName: string): EditOutcome {
  const document = session.document;
  const found = find(document, layoutName);
  if (found === null) return fail(`レイアウト「${layoutName}」がありません`);
  if (found.layout.revisionTable !== undefined) return fail("改訂表は、すでに置いてあります");
  if (!document.layerIndexByName.has("0")) return fail("改訂表を置けませんでした: レイヤー「0」がありません(改訂表は、レイヤー「0」で描きます)");
  const after: CadLayout = { ...found.layout, revisionTable: { position: defaultRevisionTablePosition(document, found.layout), scale: 1 } };
  const outcome = replace(session, found, after, `レイアウト「${found.layout.name}」に改訂表を置く`);
  if (!outcome.ok) return fail(`改訂表を置けませんでした: ${outcome.error}`);
  return { ok: true, message: `レイアウト「${found.layout.name}」に改訂表を置きました(改訂 ${document.revisions.length} 件)${overflowNote(session.document, after)}` };
}

/** 改訂表を外す */
export function removeRevisionTable(session: DocumentSession, layoutName: string): EditOutcome {
  const found = find(session.document, layoutName);
  if (found === null) return fail(`レイアウト「${layoutName}」がありません`);
  if (found.layout.revisionTable === undefined) return fail("改訂表がありません");
  const { revisionTable: _old, ...rest } = found.layout;
  void _old;
  const outcome = replace(session, found, rest, `レイアウト「${found.layout.name}」の改訂表を外す`);
  if (!outcome.ok) return fail(`改訂表を外せませんでした: ${outcome.error}`);
  return { ok: true, message: `レイアウト「${found.layout.name}」の改訂表を外しました` };
}

/** 改訂表を動かす(表の右下を、用紙の点へ。position = null で、表題欄の上(無ければ図枠の右下)へ戻す) */
export function moveRevisionTable(session: DocumentSession, layoutName: string, position: Point2D | null): EditOutcome {
  const document = session.document;
  const found = find(document, layoutName);
  if (found === null) return fail(`レイアウト「${layoutName}」がありません`);
  const current = found.layout.revisionTable;
  if (current === undefined) return fail("改訂表がありません(先に、改訂表を置いてください)");
  const target = position ?? defaultRevisionTablePosition(document, found.layout);
  if (!Number.isFinite(target.x) || !Number.isFinite(target.y) || Math.abs(target.x) > MAX_LAYOUT_COORDINATE || Math.abs(target.y) > MAX_LAYOUT_COORDINATE) return fail("改訂表を動かせませんでした: 位置が正しくありません");
  if (target.x === current.position.x && target.y === current.position.y) return fail(UNCHANGED);
  const after: CadLayout = { ...found.layout, revisionTable: { ...current, position: { x: target.x, y: target.y } } };
  const outcome = replace(session, found, after, `レイアウト「${found.layout.name}」の改訂表を移動`);
  if (!outcome.ok) return fail(`改訂表を動かせませんでした: ${outcome.error}`);
  return { ok: true, message: `${position === null ? "改訂表を、表題欄の上に戻しました" : `改訂表を ${round(target.x)},${round(target.y)} に動かしました`}${overflowNote(session.document, after)}` };
}

/** 改訂表の倍率を変える */
export function setRevisionTableScale(session: DocumentSession, layoutName: string, scale: number): EditOutcome {
  const found = find(session.document, layoutName);
  if (found === null) return fail(`レイアウト「${layoutName}」がありません`);
  const current = found.layout.revisionTable;
  if (current === undefined) return fail("改訂表がありません(先に、改訂表を置いてください)");
  if (!(scale >= MIN_REVISION_TABLE_SCALE && scale <= MAX_REVISION_TABLE_SCALE)) return fail(`改訂表の倍率は ${MIN_REVISION_TABLE_SCALE}〜${MAX_REVISION_TABLE_SCALE} にしてください`);
  if (scale === current.scale) return fail(UNCHANGED);
  const after: CadLayout = { ...found.layout, revisionTable: { ...current, scale } };
  const outcome = replace(session, found, after, `レイアウト「${found.layout.name}」の改訂表の倍率を変更`);
  if (!outcome.ok) return fail(`倍率を変えられませんでした: ${outcome.error}`);
  return { ok: true, message: `改訂表の倍率を ${scale} にしました${overflowNote(session.document, after)}` };
}

const round = (value: number) => Math.round(value * 100) / 100;
