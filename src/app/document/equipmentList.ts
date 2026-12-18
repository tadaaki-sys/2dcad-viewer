// 設備一覧の設定の変更(Phase 31。要件 47)。React にも画面にも依存しない。どの操作も、1つの変更(Undo は1段階)。
// 一覧そのもの(表)は、図面からそのたびに作る(attributeExport.ts)。ここで変えるのは、図面に保存する設定(列の並び・表示・見出し・まとめる・並べ替え)だけ。
import { equipmentListProblem, validateColumnLabel } from "../../core/equipment/equipmentList";
import type { EquipmentColumnSetting, EquipmentListSettings } from "../../types/cad";
import type { DocumentSession } from "./documentSession";
import type { EditOutcome } from "./editing";

const fail = (message: string): EditOutcome => ({ ok: false, message });

function sameSettings(a: EquipmentListSettings, b: EquipmentListSettings): boolean {
  if (a.grouped !== b.grouped || a.includeWithoutAttributes !== b.includeWithoutAttributes) return false;
  if ((a.sort === null) !== (b.sort === null) || (a.sort !== null && b.sort !== null && (a.sort.key !== b.sort.key || a.sort.descending !== b.sort.descending))) return false;
  if (a.columns.length !== b.columns.length) return false;
  return a.columns.every((column, i) => column.key === b.columns[i].key && column.visible === b.columns[i].visible && column.label === b.columns[i].label);
}

/**
 * 設備一覧の設定を変える。label = 履歴(Undo)に出す名前。変わらなければ、変更しない(履歴を増やさない)。
 * 列の見出しは、前後の空白を除き、空なら既定の見出しに戻す
 */
export function setEquipmentList(session: DocumentSession, next: EquipmentListSettings, label = "設備一覧の設定を変更"): EditOutcome {
  const before = session.document.equipmentList;
  const columns: EquipmentColumnSetting[] = [];
  for (const column of next.columns) {
    if (column.label === undefined) {
      columns.push({ key: column.key, visible: column.visible });
      continue;
    }
    const checked = validateColumnLabel(column.label);
    if (!checked.ok) return fail(`設備一覧の設定を変えられませんでした: ${checked.message}`);
    columns.push({ key: column.key, visible: column.visible, ...(checked.value === undefined ? {} : { label: checked.value }) });
  }
  const after: EquipmentListSettings = { columns, grouped: next.grouped, includeWithoutAttributes: next.includeWithoutAttributes, sort: next.sort === null ? null : { key: next.sort.key, descending: next.sort.descending } };
  const problem = equipmentListProblem(after);
  if (problem !== null) return fail(`設備一覧の設定を変えられませんでした: ${problem}`);
  if (sameSettings(before, after)) return fail("変更はありません");
  const outcome = session.apply({ label, changes: [{ kind: "equipmentList", before, after }] });
  if (!outcome.ok) return fail(`設備一覧の設定を変えられませんでした: ${outcome.error}`);
  return { ok: true, message: `${label}しました` };
}
