import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent } from "react";
import { BUILTIN_TEMPLATES } from "../core/template/templateRules";
import type { BuiltinTemplateId } from "../core/template/templateRules";
import "./TemplatePanel.css";

export type UserTemplateRow = { name: string; savedAt: string };

export type TemplateResult = { ok: boolean; message: string };

type TemplatePanelProps = {
  userTemplates: readonly UserTemplateRow[];
  /** ブラウザに保存できるか(false なら、開いている間だけのテンプレート) */
  storageAvailable: boolean;
  /** 保存してあるテンプレートを読み込み中か */
  loading: boolean;
  onCreateBuiltin: (id: BuiltinTemplateId) => void;
  onCreateUser: (name: string) => void;
  onCreateFromFile: (file: File) => void;
  onRename: (from: string, to: string) => Promise<TemplateResult>;
  onDelete: (name: string) => Promise<TemplateResult>;
  onExport: (name: string) => Promise<TemplateResult>;
  onImport: (file: File) => Promise<TemplateResult>;
  onClose: () => void;
};

/**
 * テンプレートのパネル(TEMPLATE・TEMPLATES・スタート画面の「テンプレートから作る」。Phase 28c)。表示と入力だけ。
 * 作る = 新しい図面を作る(いまの図面に未保存の変更があれば、App が確認する)。ユーザーテンプレートは、ブラウザに保存し、ファイル(.cadtmpl)で書き出し・取り込みができる。
 */
export function TemplatePanel({ userTemplates, storageAvailable, loading, onCreateBuiltin, onCreateUser, onCreateFromFile, onRename, onDelete, onExport, onImport, onClose }: TemplatePanelProps) {
  const [result, setResult] = useState<TemplateResult | null>(null);
  const [renaming, setRenaming] = useState<{ from: string; value: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const createInputRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // 開いたら、パネルにフォーカスを移す(Esc で閉じられるように)
  useEffect(() => {
    panelRef.current?.focus();
  }, []);

  async function run(action: () => Promise<TemplateResult>): Promise<void> {
    setBusy(true);
    try {
      setResult(await action());
    } catch (error) {
      setResult({ ok: false, message: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      if (renaming !== null) setRenaming(null);
      else onClose();
    }
  }

  function handlePicked(event: ChangeEvent<HTMLInputElement>, action: (file: File) => void): void {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file !== undefined) action(file);
  }

  function commitRename(): void {
    if (renaming === null) return;
    const { from, value } = renaming;
    setRenaming(null);
    void run(() => onRename(from, value));
  }

  return (
    <div ref={panelRef} tabIndex={-1} className="template-panel" role="dialog" aria-label="テンプレート" data-testid="template-panel" onKeyDown={handleKeyDown}>
      <div className="template-panel__header">
        <span>テンプレートから新しい図面を作る</span>
        <button type="button" data-testid="template-close" onClick={onClose}>
          閉じる
        </button>
      </div>

      <div className="template-panel__section">内蔵</div>
      {BUILTIN_TEMPLATES.map((template) => (
        <div key={template.id} className="template-panel__row" data-testid={`template-builtin-${template.id}`}>
          <span className="template-panel__name">{template.name}</span>
          <span className="template-panel__note">{template.description}</span>
          <button type="button" data-testid={`template-create-${template.id}`} disabled={busy} onClick={() => onCreateBuiltin(template.id)}>
            作る
          </button>
        </div>
      ))}

      <div className="template-panel__section">自分のテンプレート({userTemplates.length})</div>
      {!storageAvailable && <div className="template-panel__note">このブラウザには保存できません。登録したテンプレートは、開いている間だけ使えます(ファイルに書き出せます)</div>}
      {loading && <div className="template-panel__note">読み込み中…</div>}
      {!loading && userTemplates.length === 0 && <div className="template-panel__note">まだありません。図面を整えて TEMPLATESAVE で登録するか、ファイルから取り込めます。</div>}
      {userTemplates.map((template) => (
        <div key={template.name} className="template-panel__row" data-testid={`template-user-${template.name}`}>
          {renaming !== null && renaming.from === template.name ? (
            <input
              className="template-panel__rename"
              data-testid="template-rename-input"
              autoFocus
              value={renaming.value}
              onChange={(event) => setRenaming({ from: renaming.from, value: event.target.value })}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitRename();
                }
              }}
            />
          ) : (
            <span className="template-panel__name" title={template.name}>
              {template.name}
            </span>
          )}
          <span className="template-panel__note">{template.savedAt.slice(0, 10)}</span>
          {deleting === template.name ? (
            <>
              <button
                type="button"
                data-testid={`template-delete-confirm-${template.name}`}
                disabled={busy}
                onClick={() => {
                  setDeleting(null);
                  void run(() => onDelete(template.name));
                }}
              >
                削除する
              </button>
              <button type="button" onClick={() => setDeleting(null)}>
                やめる
              </button>
            </>
          ) : (
            <>
              <button type="button" data-testid={`template-create-user-${template.name}`} disabled={busy} onClick={() => onCreateUser(template.name)}>
                作る
              </button>
              <button type="button" data-testid={`template-rename-${template.name}`} disabled={busy} onClick={() => setRenaming({ from: template.name, value: template.name })}>
                名前変更
              </button>
              <button type="button" data-testid={`template-export-${template.name}`} disabled={busy} onClick={() => void run(() => onExport(template.name))}>
                書き出し
              </button>
              <button type="button" data-testid={`template-delete-${template.name}`} disabled={busy} onClick={() => setDeleting(template.name)}>
                削除
              </button>
            </>
          )}
        </div>
      ))}

      <div className="template-panel__footer">
        <button type="button" data-testid="template-create-file" disabled={busy} onClick={() => createInputRef.current?.click()}>
          ファイルから作る…
        </button>
        <button type="button" data-testid="template-import-file" disabled={busy} onClick={() => importInputRef.current?.click()}>
          ファイルから取り込む…
        </button>
        <input ref={createInputRef} type="file" accept=".cadtmpl,.cadproj" style={{ display: "none" }} data-testid="template-create-file-input" onChange={(event) => handlePicked(event, onCreateFromFile)} />
        <input ref={importInputRef} type="file" accept=".cadtmpl,.cadproj" style={{ display: "none" }} data-testid="template-import-file-input" onChange={(event) => handlePicked(event, (file) => void run(() => onImport(file)))} />
      </div>
      {result !== null && (
        <div className={result.ok ? "template-panel__result" : "template-panel__result template-panel__result--error"} role="status" data-testid="template-result">
          {result.message}
        </div>
      )}
    </div>
  );
}
