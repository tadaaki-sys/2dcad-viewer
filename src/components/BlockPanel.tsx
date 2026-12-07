import { useState } from "react";
import type { KeyboardEvent } from "react";
import type { EditOutcome } from "../app/document/editing";
import type { CadBlock } from "../types/cad";
import type { LibraryOutcome } from "../hooks/useBlockLibrary";
import "./LayerManagerPanel.css";

/** パネルに見せる、ブロック1つ分の情報 */
export type BlockRow = { block: CadBlock; references: number; usedIn: readonly string[] };

type BlockPanelProps = {
  rows: readonly BlockRow[];
  /** ブロックライブラリにある名前(大文字)。登録済みの印に使う(Phase 20b) */
  libraryKeys: ReadonlySet<string>;
  /** ブロックを、ライブラリに登録する(overwrite でなければ、同じ名前があると断る) */
  onRegister: (name: string, overwrite: boolean) => Promise<LibraryOutcome>;
  onRenameBasePoint: (block: string, from: string, to: string) => EditOutcome;
  onDeleteBasePoint: (block: string, name: string) => EditOutcome;
  /** ブロック編集(BEDIT)の最中なら、編集しているブロック名 */
  editing: string | null;
  onInsert: (name: string) => void;
  onEdit: (name: string) => void;
  onRename: (from: string, to: string) => EditOutcome;
  onSetCategory: (name: string, category: string) => EditOutcome;
  onDelete: (name: string) => EditOutcome;
  onClose: () => void;
};

type Editing = { name: string; field: "name" | "category"; text: string };

/**
 * ブロックの一覧のパネル(BLOCKS。Phase 20a)。表示と入力だけ。ブロックの作成は BLOCK、挿入は INSERT(このパネルの「挿入」からも始められる)。
 * 名前・分類の変更・削除は、Undo の1段階。分類ごとにまとめて表示する。
 */
export function BlockPanel({ rows, libraryKeys, onRegister, onRenameBasePoint, onDeleteBasePoint, editing, onInsert, onEdit, onRename, onSetCategory, onDelete, onClose }: BlockPanelProps) {
  const [result, setResult] = useState<EditOutcome | LibraryOutcome | null>(null);
  const [field, setField] = useState<Editing | null>(null);
  const [filter, setFilter] = useState("");
  /** 名前付きの基準点の一覧を開いているブロック */
  const [pointsOf, setPointsOf] = useState<string | null>(null);
  /** 基準点の名前を変えている点(ブロック名・点の名前・入力中の文字) */
  const [pointField, setPointField] = useState<{ block: string; name: string; text: string } | null>(null);
  /** ライブラリに同じ名前があり、上書きを確かめているブロック */
  const [confirmRegister, setConfirmRegister] = useState<string | null>(null);

  async function register(name: string, overwrite: boolean): Promise<void> {
    const outcome = await onRegister(name, overwrite);
    setResult(outcome);
    setConfirmRegister(null);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      if (field !== null) setField(null);
      else onClose();
    }
  }

  const query = filter.trim().toUpperCase();
  const visible = rows.filter((row) => query === "" || row.block.name.toUpperCase().includes(query) || (row.block.category ?? "").toUpperCase().includes(query));
  // 分類ごとにまとめる(分類なしは最後)。分類の中は、名前の順
  const categories = [...new Set(visible.map((row) => row.block.category ?? ""))].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, "ja")));
  const commit = (row: BlockRow, current: Editing): void => {
    const outcome = current.field === "name" ? onRename(row.block.name, current.text) : onSetCategory(row.block.name, current.text);
    setResult(outcome);
    if (outcome.ok) setField(null);
  };
  const inBlockEditor = editing !== null;

  return (
    <div className="layer-manager" role="dialog" aria-label="ブロック" data-testid="block-panel" onKeyDown={handleKeyDown}>
      <div className="layer-manager__scale">
        <span>ブロック({rows.length})</span>
        <input
          type="text"
          className="layer-manager__input"
          placeholder="名前・分類で絞り込み"
          aria-label="ブロックの絞り込み"
          data-testid="block-filter"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      </div>
      {inBlockEditor && <div className="layer-manager__note">ブロック「{editing}」を編集中です。名前・分類の変更・削除・ほかのブロックの編集は、BCLOSE で編集を終えてから行えます(挿入はできます)。</div>}
      {rows.length === 0 ? (
        <div className="layer-manager__note">ブロックはありません。図形を選んで BLOCK(B)で作れます。</div>
      ) : (
        <div className="layer-manager__list">
          {categories.map((category) => (
            <div key={category} data-testid={`block-category-${category === "" ? "none" : category}`}>
              <div className="layer-manager__note">{category === "" ? "分類なし" : category}</div>
              {visible
                .filter((row) => (row.block.category ?? "") === category)
                .sort((a, b) => a.block.name.localeCompare(b.block.name, "ja"))
                .map((row) => {
                  const name = row.block.name;
                  const editingThis = field?.name === name ? field : null;
                  return (
                    <div key={name}>
                    <div className="layer-manager__row" data-testid={`block-row-${name}`}>
                      {editingThis !== null ? (
                        <input
                          type="text"
                          autoFocus
                          className="layer-manager__input layer-manager__name"
                          aria-label={editingThis.field === "name" ? "新しいブロック名" : "分類"}
                          data-testid={`block-${editingThis.field}-input-${name}`}
                          value={editingThis.text}
                          onChange={(event) => setField({ ...editingThis, text: event.target.value })}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) commit(row, editingThis);
                          }}
                        />
                      ) : (
                        <span className="layer-manager__name" title={`${name}(図形 ${row.block.entities.length} 個)`}>
                          {name}
                        </span>
                      )}
                      <span className="layer-manager__count" title={row.usedIn.length > 0 ? `ブロック ${row.usedIn.join("・")} の中でも使われています` : undefined}>
                        {row.references} 個{row.usedIn.length > 0 ? "+" : ""}
                      </span>
                      <button type="button" data-testid={`block-insert-${name}`} onClick={() => onInsert(name)}>
                        挿入
                      </button>
                      <button type="button" data-testid={`block-edit-${name}`} disabled={inBlockEditor} onClick={() => onEdit(name)}>
                        編集
                      </button>
                      <button type="button" data-testid={`block-rename-${name}`} disabled={inBlockEditor} onClick={() => setField(editingThis?.field === "name" ? null : { name, field: "name", text: name })}>
                        名前
                      </button>
                      <button
                        type="button"
                        data-testid={`block-category-edit-${name}`}
                        disabled={inBlockEditor}
                        onClick={() => setField(editingThis?.field === "category" ? null : { name, field: "category", text: row.block.category ?? "" })}
                      >
                        分類
                      </button>
                      <button type="button" data-testid={`block-delete-${name}`} disabled={inBlockEditor || row.references > 0 || row.usedIn.length > 0} onClick={() => setResult(onDelete(name))}>
                        削除
                      </button>
                      <button
                        type="button"
                        data-testid={`block-points-${name}`}
                        title="名前付きの基準点(BPOINT で付けます)"
                        onClick={() => setPointsOf(pointsOf === name ? null : name)}
                      >
                        基準点{(row.block.basePoints?.length ?? 0) > 0 ? `(${row.block.basePoints?.length})` : ""}
                      </button>
                      {confirmRegister === name ? (
                        <>
                          <button type="button" data-testid={`block-register-overwrite-${name}`} onClick={() => void register(name, true)}>
                            上書き
                          </button>
                          <button type="button" onClick={() => setConfirmRegister(null)}>
                            やめる
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          data-testid={`block-register-${name}`}
                          title={libraryKeys.has(name.toUpperCase()) ? "ライブラリに同じ名前があります(上書きを確かめます)" : "ブロックライブラリに登録します(別の図面でも使えます)"}
                          onClick={() => (libraryKeys.has(name.toUpperCase()) ? setConfirmRegister(name) : void register(name, false))}
                        >
                          {libraryKeys.has(name.toUpperCase()) ? "登録済" : "登録"}
                        </button>
                      )}
                    </div>
                    {pointsOf === name && (
                      <div className="block-panel__points" data-testid={`block-points-list-${name}`}>
                        {(row.block.basePoints ?? []).length === 0 ? (
                          <div className="layer-manager__note">名前付きの基準点はありません。BPOINT で、置いた参照の上に付けられます。</div>
                        ) : (
                          (row.block.basePoints ?? []).map((point) => {
                            const renaming = pointField !== null && pointField.block === name && pointField.name === point.name ? pointField : null;
                            return (
                              <div key={point.name} className="layer-manager__row" data-testid={`block-point-${name}-${point.name}`}>
                                {renaming !== null ? (
                                  <input
                                    type="text"
                                    autoFocus
                                    className="layer-manager__input layer-manager__name"
                                    aria-label="新しい基準点の名前"
                                    data-testid={`block-point-name-input-${name}-${point.name}`}
                                    value={renaming.text}
                                    onChange={(event) => setPointField({ ...renaming, text: event.target.value })}
                                    onKeyDown={(event) => {
                                      if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
                                      const outcome = onRenameBasePoint(name, point.name, renaming.text);
                                      setResult(outcome);
                                      if (outcome.ok) setPointField(null);
                                    }}
                                  />
                                ) : (
                                  <span className="layer-manager__name">
                                    {point.name}({Number(point.point.x.toFixed(3))}, {Number(point.point.y.toFixed(3))})
                                  </span>
                                )}
                                <button type="button" disabled={inBlockEditor} data-testid={`block-point-rename-${name}-${point.name}`} onClick={() => setPointField(renaming === null ? { block: name, name: point.name, text: point.name } : null)}>
                                  名前
                                </button>
                                <button type="button" disabled={inBlockEditor} data-testid={`block-point-delete-${name}-${point.name}`} onClick={() => setResult(onDeleteBasePoint(name, point.name))}>
                                  削除
                                </button>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                    </div>
                  );
                })}
            </div>
          ))}
        </div>
      )}
      {result !== null && (
        <div className={result.ok ? "layer-manager__result" : "layer-manager__result layer-manager__result--error"} role={result.ok ? "status" : "alert"} data-testid="block-panel-result">
          {result.message}
        </div>
      )}
      <div className="layer-manager__note">
        数は、図面に置いた参照の数です(「+」は、ほかのブロックの中でも使われているもの)。削除できるのは、使われていないブロックだけです。「登録」で、ブロックライブラリ(BLOCKLIB)に写し、別の図面でも使えます。
      </div>
      <div className="layer-manager__actions">
        <button type="button" data-testid="block-panel-close" onClick={onClose}>
          閉じる
        </button>
      </div>
    </div>
  );
}
