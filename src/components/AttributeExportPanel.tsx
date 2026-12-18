import { useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import {
  availableColumns,
  buildEquipmentTable,
  columnDescription,
  columnLabel,
  columnsToSettings,
  equipmentContextOf,
  exportTargets,
  isPerInstanceColumn,
  QUANTITY_KEY,
  resolveColumns,
  tableColumnsOf,
} from "../app/document/attributeExport";
import type { EquipmentTable, ResolvedColumn } from "../app/document/attributeExport";
import type { EditOutcome } from "../app/document/editing";
import type { CadDocument } from "../core/model";
import type { EquipmentListSettings } from "../types/cad";
import "./LayerManagerPanel.css";
import "./EquipmentListPanel.css";

type AttributeExportPanelProps = {
  /** 図面(元の図面。ブロック編集の間も、元の図面) */
  document: CadDocument;
  /** 選択中の図形の ID */
  selectedIds: ReadonlySet<string>;
  /** 設定を変えられるか(図面を読み込み中・ブロック編集中・読み取り専用のときは false。表と書き出しは使える) */
  editable: boolean;
  /** 図面の設定を変える(Undo できる 1 つの変更)。label = 履歴に出す名前 */
  onChangeSettings: (next: EquipmentListSettings, label: string) => EditOutcome;
  /** 表を、ファイルに書き出す */
  onExport: (kind: "csv" | "xlsx", table: EquipmentTable) => EditOutcome;
  /** 行をクリックした: その参照を選び、画面に入るように表示する(panel = このパネルの位置。隠れない所に表示するため)。null なら、行のクリックは使えない */
  onShowRow: ((ids: readonly string[], panel: DOMRect | null) => void) | null;
  onClose: () => void;
};

/** 画面の表に出す行の上限(書き出しは、すべての行) */
const MAX_SHOWN_ROWS = 500;

/**
 * 設備一覧のパネル(EQUIPLIST。ATTEXT も同じ。Phase 20d の属性の書き出しを、Phase 31 で設備一覧に広げた)。表示と入力だけ。
 * 表の作り方は app/document/attributeExport.ts、設定(列の並び・表示・見出し・まとめる・並べ替え)は図面に保存する(変更は Undo できる)。
 * 図面が変わると、表も作り直す(パネルを開いている間だけ)
 */
export function AttributeExportPanel({ document, selectedIds, editable, onChangeSettings, onExport, onShowRow, onClose }: AttributeExportPanelProps) {
  const settings = document.equipmentList;
  const rootRef = useRef<HTMLDivElement>(null);
  // 選択中の図形を対象にするときは、選んだ時点の選択を使う(行のクリックで選択が変わっても、一覧が変わらないように)
  const [scopeIds, setScopeIds] = useState<ReadonlySet<string> | null>(selectedIds.size > 0 ? new Set(selectedIds) : null);
  const [result, setResult] = useState<EditOutcome | null>(null);
  const [labelDrafts, setLabelDrafts] = useState<Record<string, string>>({});

  const context = useMemo(() => equipmentContextOf(document.entities, document.machines), [document.entities, document.machines]);
  const inserts = useMemo(() => {
    const source = scopeIds === null ? document.entities : document.entities.filter((entity) => scopeIds.has(entity.id));
    return exportTargets(source, !settings.includeWithoutAttributes, context.machines, context.byId);
  }, [document.entities, scopeIds, settings.includeWithoutAttributes, context]);
  const available = useMemo(() => availableColumns(inserts, context), [inserts, context]);
  const resolved = useMemo(() => resolveColumns(available, settings), [available, settings]);
  const table = useMemo(() => buildEquipmentTable(inserts, tableColumnsOf(resolved), { grouped: settings.grouped, sort: settings.sort }, context), [inserts, resolved, settings.grouped, settings.sort, context]);

  const change = (next: Partial<EquipmentListSettings>, label: string): void => {
    const outcome = onChangeSettings({ ...settings, ...next }, label);
    // 「変更はありません」は出さない
    setResult(outcome.ok || outcome.message === "変更はありません" ? null : outcome);
  };
  const changeColumns = (columns: ResolvedColumn[], label: string): void => change({ columns: columnsToSettings(columns, settings.columns) }, label);

  const move = (index: number, delta: number): void => {
    const target = index + delta;
    if (target < 0 || target >= resolved.length) return;
    const next = resolved.slice();
    [next[index], next[target]] = [next[target], next[index]];
    changeColumns(next, "設備一覧の列の並びを変更");
  };
  const toggle = (index: number, visible: boolean): void => {
    changeColumns(
      resolved.map((item, i) => (i === index ? { ...item, visible } : item)),
      visible ? "設備一覧の列を表示" : "設備一覧の列を非表示",
    );
  };
  const commitLabel = (index: number): void => {
    const key = resolved[index].key;
    const draft = labelDrafts[key];
    if (draft === undefined) return;
    setLabelDrafts(({ [key]: _done, ...rest }) => rest);
    const text = draft.trim();
    const label = text === "" || text === columnLabel(resolved[index].column) ? undefined : text;
    if (label === resolved[index].label) return;
    changeColumns(
      resolved.map((item, i) => {
        if (i !== index) return item;
        const { label: _old, ...rest } = item;
        return label === undefined ? rest : { ...rest, label };
      }),
      "設備一覧の列の見出しを変更",
    );
  };
  /** 見出しのクリック: 昇順 → 降順 → 並べ替えなし */
  const toggleSort = (key: string): void => {
    if (!editable || key === "no") return;
    const sort = settings.sort;
    const next = sort === null || sort.key !== key ? { key, descending: false } : !sort.descending ? { key, descending: true } : null;
    change({ sort: next }, "設備一覧の並べ替えを変更");
  };

  const handleExport = (kind: "csv" | "xlsx"): void => {
    if (inserts.length === 0) {
      setResult({ ok: false, message: "書き出すブロックの参照がありません" });
      return;
    }
    if (table.keys.length === 0 || table.keys.every((key) => key === "no")) {
      setResult({ ok: false, message: "書き出す列を表示してください" });
      return;
    }
    setResult(onExport(kind, table));
  };

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  }

  const sortMark = (key: string): string => (settings.sort?.key === key ? (settings.sort.descending ? " ▼" : " ▲") : "");
  const shownRows = table.rows.slice(0, MAX_SHOWN_ROWS);
  const machineCount = inserts.filter((insert) => context.machines.has(insert.id)).length;

  return (
    <div ref={rootRef} className="layer-manager equipment-list" role="dialog" aria-label="設備一覧" data-testid="attribute-export-panel" onKeyDown={handleKeyDown}>
      <div className="layer-manager__scale">
        <span>設備一覧(ブロックの属性・パラメータ)</span>
      </div>
      <div className="layer-manager__note">
        <label>
          <input type="radio" name="attribute-export-scope" data-testid="attribute-export-scope-all" checked={scopeIds === null} onChange={() => setScopeIds(null)} /> 図面すべて
        </label>{" "}
        <label title="選んだ時点の選択を使います(選び直したら、もう一度押してください)">
          <input
            type="radio"
            name="attribute-export-scope"
            data-testid="attribute-export-scope-selection"
            checked={scopeIds !== null}
            disabled={selectedIds.size === 0 && scopeIds === null}
            onChange={() => setScopeIds(new Set(selectedIds))}
            onClick={() => selectedIds.size > 0 && setScopeIds(new Set(selectedIds))}
          />{" "}
          選択した図形(選んだ時点)
        </label>
      </div>
      <div className="layer-manager__note">
        <label>
          <input
            type="checkbox"
            data-testid="attribute-export-include-all"
            checked={settings.includeWithoutAttributes}
            disabled={!editable}
            onChange={(event) => change({ includeWithoutAttributes: event.target.checked }, "設備一覧の対象を変更")}
          />{" "}
          属性の無いブロックも含める
        </label>{" "}
        <label>
          <input type="checkbox" data-testid="attribute-export-grouped" checked={settings.grouped} disabled={!editable} onChange={(event) => change({ grouped: event.target.checked }, "設備一覧のまとめ方を変更")} />{" "}
          同じ内容をまとめて数える(数量の列を足す)
        </label>
      </div>
      <div className="layer-manager__note" data-testid="attribute-export-count">
        対象: ブロックの参照 {inserts.length} 個(入れ子の参照は含みません{machineCount > 0 ? `。機械 ${machineCount} 台は、3 つの図を 1 台と数えます` : ""})
      </div>
      <div className="layer-manager__list equipment-list__columns">
        {resolved.map((item, index) => {
          const key = item.key;
          const unused = settings.grouped && item.column.kind !== "no" && isPerInstanceColumn(item.column);
          return (
            <div key={key} className="layer-manager__row" data-testid={`attribute-export-column-${key}`}>
              <label className="layer-manager__name" title={unused ? "まとめるときは、参照ごとに違う値なので出しません" : undefined}>
                <input type="checkbox" data-testid={`attribute-export-check-${key}`} checked={item.visible} disabled={!editable || unused} onChange={(event) => toggle(index, event.target.checked)} />{" "}
                {columnDescription(item.column)}
              </label>
              <input
                className="equipment-list__label"
                type="text"
                aria-label={`${columnDescription(item.column)} の見出し`}
                data-testid={`attribute-export-label-${key}`}
                placeholder={columnLabel(item.column)}
                value={labelDrafts[key] ?? item.label ?? ""}
                disabled={!editable}
                onChange={(event) => setLabelDrafts({ ...labelDrafts, [key]: event.target.value })}
                onBlur={() => commitLabel(index)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Enter") commitLabel(index);
                  if (event.key === "Escape") {
                    // 入力を取り消す(パネルは閉じない)
                    event.stopPropagation();
                    setLabelDrafts(({ [key]: _dropped, ...rest }) => rest);
                  }
                }}
              />
              <button type="button" data-testid={`attribute-export-up-${key}`} disabled={!editable || index === 0} onClick={() => move(index, -1)}>
                ↑
              </button>
              <button type="button" data-testid={`attribute-export-down-${key}`} disabled={!editable || index === resolved.length - 1} onClick={() => move(index, 1)}>
                ↓
              </button>
            </div>
          );
        })}
      </div>
      <div className="equipment-list__table-wrap">
        <table className={onShowRow === null ? "equipment-list__table equipment-list__table--readonly" : "equipment-list__table"} data-testid="equipment-list-table">
          <thead>
            <tr>
              {table.header.map((label, i) => (
                <th
                  key={table.keys[i]}
                  data-testid={`equipment-list-header-${table.keys[i]}`}
                  title={table.keys[i] === "no" ? undefined : "クリックで並べ替え(昇順 → 降順 → なし)"}
                  onClick={() => toggleSort(table.keys[i])}
                >
                  {label}
                  {sortMark(table.keys[i])}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shownRows.map((row, r) => (
              <tr key={r} data-testid={`equipment-list-row-${r}`} title={onShowRow === null ? undefined : "クリックで、図面の中のこの設備を選んで表示します"} onClick={onShowRow === null ? undefined : () => onShowRow(row.ids, rootRef.current?.getBoundingClientRect() ?? null)}>
                {row.cells.map((cell, i) => (
                  <td key={table.keys[i]} className={table.numeric[i] || table.keys[i] === QUANTITY_KEY ? "equipment-list__number" : undefined}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="layer-manager__note" data-testid="equipment-list-row-count">
        {table.rows.length} 行{table.rows.length > MAX_SHOWN_ROWS ? `(画面には最初の ${MAX_SHOWN_ROWS} 行。書き出しは、すべての行)` : ""}
      </div>
      {result !== null && (
        <div className={result.ok ? "layer-manager__result" : "layer-manager__result layer-manager__result--error"} role={result.ok ? "status" : "alert"} data-testid="attribute-export-result">
          {result.message}
        </div>
      )}
      <div className="layer-manager__note">
        CSV は BOM 付きの UTF-8 です(Excel でそのまま開けます。= + - @ で始まる値は、式として読まれないよう、先頭に ' を付けます。-5 などの数は、そのまま)。Excel 形式(.xlsx)では、文字は文字のまま、数は数のセルになります。列の並び・表示・見出し・まとめ方・並べ替えは、図面に保存します(元に戻せます)。
      </div>
      <div className="layer-manager__actions">
        <button type="button" data-testid="attribute-export-run" onClick={() => handleExport("csv")}>
          CSV に書き出す
        </button>
        <button type="button" data-testid="attribute-export-xlsx" onClick={() => handleExport("xlsx")}>
          Excel(.xlsx)に書き出す
        </button>
        <button type="button" data-testid="attribute-export-close" onClick={onClose}>
          閉じる
        </button>
      </div>
    </div>
  );
}
