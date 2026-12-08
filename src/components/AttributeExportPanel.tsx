import { useMemo, useState } from "react";
import type { KeyboardEvent } from "react";
import { availableColumns, buildAttributeTable, columnKey, columnLabel, exportTargets, isPerInstanceColumn, toCsv } from "../app/document/attributeExport";
import type { ExportColumn } from "../app/document/attributeExport";
import type { EditOutcome } from "../app/document/editing";
import type { CadEntity } from "../types/cad";
import "./LayerManagerPanel.css";

type AttributeExportPanelProps = {
  /** 図面の図形(最上位) */
  entities: readonly CadEntity[];
  /** 選択中の図形の ID */
  selectedIds: ReadonlySet<string>;
  /** CSV の文字列を、ファイルに書き出す */
  onExport: (csv: string, rowCount: number) => EditOutcome;
  onClose: () => void;
};

/** 最初に選んでおく列: No・ブロック名と、属性のすべて */
const initiallyChecked = (column: ExportColumn): boolean => column.kind === "no" || column.kind === "block" || column.kind === "attribute";

/**
 * 属性の一覧(設備一覧)を CSV に書き出すパネル(ATTEXT。Phase 20d)。表示と入力だけ。表の作り方は app/document/attributeExport.ts。
 * 対象(図面すべて・選択中)・属性の無いブロックも含めるか・列(選ぶ・順番)・同じ内容をまとめて数えるか を選ぶ。
 */
export function AttributeExportPanel({ entities, selectedIds, onExport, onClose }: AttributeExportPanelProps) {
  const [scope, setScope] = useState<"all" | "selection">(selectedIds.size > 0 ? "selection" : "all");
  const [includeAll, setIncludeAll] = useState(false);
  const [grouped, setGrouped] = useState(false);
  const [result, setResult] = useState<EditOutcome | null>(null);
  // 列の順番と、選んだ列(列の識別子)。対象が変わって増えた列は、末尾に足す
  const [order, setOrder] = useState<string[]>([]);
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  const inserts = useMemo(() => {
    const source = scope === "selection" ? entities.filter((entity) => selectedIds.has(entity.id)) : entities;
    return exportTargets(source, !includeAll);
  }, [entities, selectedIds, scope, includeAll]);
  const available = useMemo(() => availableColumns(inserts), [inserts]);
  const byKey = new Map(available.map((column) => [columnKey(column), column]));
  const ordered: ExportColumn[] = [
    ...order.filter((key) => byKey.has(key)).map((key) => byKey.get(key) as ExportColumn),
    ...available.filter((column) => !order.includes(columnKey(column))),
  ];
  const isChecked = (column: ExportColumn): boolean => checked[columnKey(column)] ?? initiallyChecked(column);
  const selectedColumns = ordered.filter(isChecked);
  const usable = grouped ? selectedColumns.filter((column) => column.kind === "no" || !isPerInstanceColumn(column)) : selectedColumns;

  const move = (index: number, delta: number): void => {
    const keys = ordered.map(columnKey);
    const target = index + delta;
    if (target < 0 || target >= keys.length) return;
    [keys[index], keys[target]] = [keys[target], keys[index]];
    setOrder(keys);
  };

  const handleExport = (): void => {
    if (inserts.length === 0) {
      setResult({ ok: false, message: "書き出すブロックの参照がありません" });
      return;
    }
    if (usable.length === 0 || usable.every((column) => column.kind === "no")) {
      setResult({ ok: false, message: "書き出す列を選んでください" });
      return;
    }
    const table = buildAttributeTable(inserts, usable, grouped);
    setResult(onExport(toCsv(table), table.rows.length));
  };

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  }

  return (
    <div className="layer-manager" role="dialog" aria-label="属性の書き出し" data-testid="attribute-export-panel" onKeyDown={handleKeyDown}>
      <div className="layer-manager__scale">
        <span>属性の書き出し(CSV)</span>
      </div>
      <div className="layer-manager__note">
        <label>
          <input type="radio" name="attribute-export-scope" data-testid="attribute-export-scope-all" checked={scope === "all"} onChange={() => setScope("all")} /> 図面すべて
        </label>{" "}
        <label>
          <input type="radio" name="attribute-export-scope" data-testid="attribute-export-scope-selection" checked={scope === "selection"} disabled={selectedIds.size === 0} onChange={() => setScope("selection")} /> 選択中の図形
        </label>
      </div>
      <div className="layer-manager__note">
        <label>
          <input type="checkbox" data-testid="attribute-export-include-all" checked={includeAll} onChange={(event) => setIncludeAll(event.target.checked)} /> 属性の無いブロックも含める
        </label>{" "}
        <label>
          <input type="checkbox" data-testid="attribute-export-grouped" checked={grouped} onChange={(event) => setGrouped(event.target.checked)} /> 同じ内容をまとめて数える(数量の列を足す)
        </label>
      </div>
      <div className="layer-manager__note" data-testid="attribute-export-count">
        対象: ブロックの参照 {inserts.length} 個(入れ子の参照は含みません)
      </div>
      <div className="layer-manager__list">
        {ordered.map((column, index) => {
          const key = columnKey(column);
          const disabled = grouped && column.kind !== "no" && isPerInstanceColumn(column);
          return (
            <div key={key} className="layer-manager__row" data-testid={`attribute-export-column-${key}`}>
              <label className="layer-manager__name" title={disabled ? "まとめるときは、参照ごとに違う値なので出しません" : undefined}>
                <input
                  type="checkbox"
                  data-testid={`attribute-export-check-${key}`}
                  checked={isChecked(column)}
                  disabled={disabled}
                  onChange={(event) => setChecked({ ...checked, [key]: event.target.checked })}
                />{" "}
                {column.kind === "attribute" ? `属性 ${columnLabel(column)}` : columnLabel(column)}
              </label>
              <button type="button" data-testid={`attribute-export-up-${key}`} disabled={index === 0} onClick={() => move(index, -1)}>
                ↑
              </button>
              <button type="button" data-testid={`attribute-export-down-${key}`} disabled={index === ordered.length - 1} onClick={() => move(index, 1)}>
                ↓
              </button>
            </div>
          );
        })}
      </div>
      {result !== null && (
        <div className={result.ok ? "layer-manager__result" : "layer-manager__result layer-manager__result--error"} role={result.ok ? "status" : "alert"} data-testid="attribute-export-result">
          {result.message}
        </div>
      )}
      <div className="layer-manager__note">文字コードは BOM 付きの UTF-8 です(Excel でそのまま開けます)。= + - @ で始まる値は、式として読まれないよう、先頭に ' を付けます。</div>
      <div className="layer-manager__actions">
        <button type="button" data-testid="attribute-export-run" onClick={handleExport}>
          書き出す
        </button>
        <button type="button" data-testid="attribute-export-close" onClick={onClose}>
          閉じる
        </button>
      </div>
    </div>
  );
}
