import { useMemo, useState } from "react";
import type { KeyboardEvent } from "react";
import type { DxfExportPrecheck } from "../io/dxf/export/dxfExportPrecheck";
import { versionLabel } from "../io/dxf/export/dxfExportPrecheck";
import type { DxfExportVersion } from "../io/dxf/export/dxfTemplate";
import { defaultXrefMode } from "../io/dxf/export/dxfXrefs";
import type { XrefExportChoices, XrefExportMode } from "../io/dxf/export/dxfXrefs";
import "./DxfExportDialog.css";

type DxfExportDialogProps = {
  /** 最初に選んでおく版 */
  initialVersion: DxfExportVersion;
  /** 版ごとの、書き出しの前の注意 */
  precheck: (version: DxfExportVersion) => DxfExportPrecheck;
  /** 外部参照(Phase 23)。外部参照ごとに、書き方を選ぶ(既定: DWG は外部参照として、DXF は図形を取り込んで) */
  references?: ReadonlyArray<{ name: string; fileName: string; fromDwg: boolean }>;
  /** 選んだ書き方での、外部参照の注意 */
  xrefWarnings?: (choices: XrefExportChoices) => string[];
  /** レイアウトの数(Phase 24)。レイアウトは書き出さない(モデルだけ)ので、あれば知らせる */
  layoutCount?: number;
  /** 書き出す(このボタンを押した直後に、保存先を選ぶ画面を開く) */
  onExport: (version: DxfExportVersion, mode: DxfExportPrecheck["mode"], xrefModes: XrefExportChoices) => void;
  onCancel: () => void;
};

const XREF_MODES: ReadonlyArray<{ value: XrefExportMode; label: string }> = [
  { value: "external", label: "外部参照として書く" },
  { value: "bind", label: "図形を取り込んで書く" },
];

const VERSIONS: ReadonlyArray<{ value: DxfExportVersion; label: string; note: string }> = [
  { value: "AC1024", label: "AutoCAD 2010 形式(AC1024)", note: "文字コード UTF-8。新しい図面の標準" },
  { value: "AC1015", label: "AutoCAD 2000 形式(AC1015)", note: "文字コード Shift_JIS。古い CAD に渡すとき" },
];

const MODE_LABELS: Readonly<Record<DxfExportPrecheck["mode"], string>> = {
  patch: "元の DXF に、変更した図形だけを書き込みます(触っていない図形は、元のまま)",
  rebuild: "図面の図形を、新しい DXF に書き直します",
  new: "新しい DXF を作ります",
};

/**
 * DXF の書き出し(DXFOUT。Phase 22)。版を選び、書き出しの前の注意を読んでから、書き出す。
 * 書き出した DXF は、読み直して確かめ、違いがあれば書き出さない(元のファイルは上書きしない)
 */
export function DxfExportDialog({ initialVersion, precheck, references = [], xrefWarnings, layoutCount = 0, onExport, onCancel }: DxfExportDialogProps) {
  const [version, setVersion] = useState<DxfExportVersion>(initialVersion);
  const check = useMemo(() => precheck(version), [precheck, version]);
  const [xrefModes, setXrefModes] = useState<XrefExportChoices>(() => Object.fromEntries(references.map((reference) => [reference.name, defaultXrefMode(reference)])));
  const warnings = useMemo(
    () => [
      ...check.warnings,
      ...(xrefWarnings?.(xrefModes) ?? []),
      // レイアウト(Phase 24)は、まだ書き出さない(モデルだけを書き出す)
      ...(layoutCount > 0 ? [`レイアウトは書き出しません(レイアウト ${layoutCount} 個は、プロジェクトファイルにだけ保存されます。DXF にはモデルだけを書き出します)`] : []),
    ],
    [check, xrefWarnings, xrefModes, layoutCount],
  );
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onCancel();
    }
  };
  return (
    <div className="dxf-export-dialog__backdrop">
      <div className="dxf-export-dialog" role="dialog" aria-label="DXF の書き出し" data-testid="dxf-export-dialog" onKeyDown={handleKeyDown}>
        <h2 className="dxf-export-dialog__title">DXF に書き出す</h2>
        <fieldset className="dxf-export-dialog__versions">
          <legend>版</legend>
          {VERSIONS.map((item) => (
            <label key={item.value} className="dxf-export-dialog__version">
              <input type="radio" name="dxf-version" value={item.value} checked={version === item.value} onChange={() => setVersion(item.value)} data-testid={`dxf-version-${item.value}`} />
              <span>{item.label}</span>
              <span className="dxf-export-dialog__muted">{item.note}</span>
            </label>
          ))}
        </fieldset>
        {references.length > 0 && (
          <fieldset className="dxf-export-dialog__versions" data-testid="dxf-export-xrefs">
            <legend>外部参照</legend>
            {references.map((reference) => (
              <div key={reference.name} className="dxf-export-dialog__version">
                <span>
                  {reference.name}({reference.fileName})
                </span>
                {XREF_MODES.map((item) => (
                  <label key={item.value}>
                    <input
                      type="radio"
                      name={`dxf-xref-${reference.name}`}
                      value={item.value}
                      checked={xrefModes[reference.name] === item.value}
                      onChange={() => setXrefModes((previous) => ({ ...previous, [reference.name]: item.value }))}
                      data-testid={`dxf-xref-${reference.name}-${item.value}`}
                    />{" "}
                    {item.label}
                  </label>
                ))}
              </div>
            ))}
          </fieldset>
        )}
        <div className="dxf-export-dialog__mode" data-testid="dxf-export-mode">
          {MODE_LABELS[check.mode]}
          {check.sourceVersion !== null ? `(元の DXF: ${versionLabel(check.sourceVersion)})` : ""}
        </div>
        {warnings.length > 0 && (
          <ul className="dxf-export-dialog__warnings" data-testid="dxf-export-warnings">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
        <div className="dxf-export-dialog__muted">書き出した DXF は、読み直して確かめます。違いが見つかったときは、書き出しません。元の図面のファイルは変わりません。</div>
        <div className="dxf-export-dialog__actions">
          <button type="button" onClick={() => onExport(version, check.mode, xrefModes)} data-testid="dxf-export-run" autoFocus>
            書き出す
          </button>
          <button type="button" onClick={onCancel} data-testid="dxf-export-cancel">
            キャンセル
          </button>
        </div>
      </div>
    </div>
  );
}
