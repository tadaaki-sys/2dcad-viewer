import { useEffect, useState } from "react";
import type { EditOutcome } from "../app/document/editing";
import type { ProjectInfoPatch } from "../app/document/titleBlocks";
import { DEFAULT_PDF_NAME_PATTERN, MAX_PROJECT_INFO_LENGTH, PDF_NAME_TOKENS, PROJECT_INFO_FIELDS, pdfNameFromPattern, sheetValues, todayText, validatePdfNamePattern } from "../core/project/projectInfo";
import type { CadLayout, ProjectInfo, ProjectInfoField } from "../types/cad";
import "./PdfExportDialog.css";

type ProjectInfoDialogProps = {
  info: ProjectInfo;
  editable: boolean;
  /** 例のファイル名に使うレイアウト(表示中のレイアウト。その上書きも使う。1 枚のレイアウトを書き出すときと同じ。無ければ null) */
  sampleLayout: CadLayout | null;
  onSave: (patch: ProjectInfoPatch) => EditOutcome;
  onClose: () => void;
};

type Draft = Record<ProjectInfoField | "pdfNamePattern", string>;

/**
 * 案件情報(PROJINFO。Phase 26。要件 58): 顧客・案件名・図面名・図番・設計者・日付・改訂・備考と、PDF のファイル名の形。
 * 表題欄の属性(タグが同じもの)へ入る。図面名・図番・日付・改訂・備考は、レイアウトごとに上書きできる(レイアウトのパネル)。
 * 「保存」で 1 つの変更(Undo は 1 段階)
 */
export function ProjectInfoDialog({ info, editable, sampleLayout, onSave, onClose }: ProjectInfoDialogProps) {
  const [draft, setDraft] = useState<Draft>(() => ({ ...info }));
  const [result, setResult] = useState<EditOutcome | null>(null);
  const set = (key: keyof Draft, value: string) => setDraft((previous) => ({ ...previous, [key]: value }));
  const pattern = validatePdfNamePattern(draft.pdfNamePattern);
  const trimmed = Object.fromEntries(PROJECT_INFO_FIELDS.map((field) => [field.key, draft[field.key].trim()])) as Record<ProjectInfoField, string>;
  const sample = pattern.ok ? pdfNameFromPattern(pattern.value, sheetValues({ ...trimmed, pdfNamePattern: pattern.value }, sampleLayout), sampleLayout?.name ?? null) : "";
  const changed = PROJECT_INFO_FIELDS.some((field) => trimmed[field.key] !== info[field.key]) || (pattern.ok && pattern.value !== info.pdfNamePattern);
  const save = () => {
    const outcome = onSave(draft);
    setResult(outcome);
    if (outcome.ok) onClose();
  };
  // Esc で閉じる(入力欄の外にフォーカスがあっても)
  useEffect(() => {
    const handle = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", handle, true);
    return () => window.removeEventListener("keydown", handle, true);
  }, [onClose]);

  return (
    <div className="print-dialog__backdrop">
      <div className="print-dialog" role="dialog" aria-label="案件情報" data-testid="project-info-dialog">
        <h2 className="print-dialog__title">案件情報</h2>
        <div className="print-dialog__group">
          {PROJECT_INFO_FIELDS.map((field, index) => (
            <label key={field.key} className="print-dialog__row">
              <span style={{ width: 64 }}>{field.label}</span>
              <input
                type="text"
                value={draft[field.key]}
                maxLength={MAX_PROJECT_INFO_LENGTH}
                disabled={!editable}
                onChange={(event) => set(field.key, event.target.value)}
                data-testid={`projinfo-${field.key}`}
                style={{ flex: 1 }}
                autoFocus={index === 0}
              />
              {field.key === "date" && (
                <button type="button" disabled={!editable} onClick={() => set("date", todayText(new Date()))} data-testid="projinfo-today">
                  今日
                </button>
              )}
              {field.perSheet && <span className="print-dialog__muted" title="レイアウトごとに上書きできます(レイアウトのパネル)">*</span>}
            </label>
          ))}
          <div className="print-dialog__message">* はレイアウトごとに上書きできます。表題欄の属性のタグ(例: DWGNO・図番)が同じなら、ここの値が入ります</div>
        </div>
        <div className="print-dialog__group">
          <label className="print-dialog__row">
            <span>PDF のファイル名</span>
            <input
              type="text"
              value={draft.pdfNamePattern}
              placeholder={DEFAULT_PDF_NAME_PATTERN}
              disabled={!editable}
              onChange={(event) => set("pdfNamePattern", event.target.value)}
              data-testid="projinfo-pdfNamePattern"
              style={{ flex: 1 }}
            />
          </label>
          <div className="print-dialog__indent">
            {[...PDF_NAME_TOKENS.keys()].map((token) => (
              <button key={token} type="button" disabled={!editable} onClick={() => set("pdfNamePattern", `${draft.pdfNamePattern}{${token}}`)}>
                {`{${token}}`}
              </button>
            ))}
          </div>
          {pattern.ok ? (
            <div className="print-dialog__message" data-testid="projinfo-pdf-sample">
              例: {sample === "" ? "(項目が空のため、「図面名_レイアウト名.pdf」になります)" : `${sample}.pdf`}
            </div>
          ) : (
            <div className="print-dialog__error">{pattern.error}</div>
          )}
        </div>
        {result !== null && !result.ok && <div className="print-dialog__error">{result.message}</div>}
        <div className="print-dialog__actions">
          <button type="button" disabled={!editable || !changed || !pattern.ok} onClick={save} data-testid="projinfo-save">
            保存
          </button>
          <button type="button" onClick={onClose} data-testid="projinfo-cancel">
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
}
