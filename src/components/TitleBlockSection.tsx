import { useState } from "react";
import type { EditOutcome } from "../app/document/editing";
import { STANDARD_TITLE_BLOCK_NAME } from "../core/layout/paperContent";
import { fieldLabel, SHEET_INFO_FIELDS } from "../core/project/projectInfo";
import type { CadLayout, ProjectInfo, SheetInfoField } from "../types/cad";

/** 表題欄に使うブロックの選び方(パネルの一覧の値) */
export type TitleBlockChoice = { kind: "standard" } | { kind: "block"; name: string } | { kind: "library"; name: string };

/** 表題欄の、案件情報から入らない属性(手で入れる値) */
export type ManualTag = { tag: string; prompt: string; value: string };

type TitleBlockSectionProps = {
  layout: CadLayout;
  info: ProjectInfo;
  editable: boolean;
  /** 図面のブロック(標準の表題欄を除く)と、ライブラリのブロックの名前 */
  blockNames: readonly string[];
  libraryNames: readonly string[];
  manualTags: readonly ManualTag[];
  onSetFrame: (frame: { binding: boolean } | null) => EditOutcome;
  onPlace: (choice: TitleBlockChoice) => EditOutcome;
  onRemove: () => EditOutcome;
  onMove: (position: { x: number; y: number } | null) => EditOutcome;
  onSetScale: (scale: number) => EditOutcome;
  onSetValue: (tag: string, value: string) => EditOutcome;
  onSetSheetInfo: (field: SheetInfoField, value: string) => EditOutcome;
  onOpenProjectInfo: () => void;
  onResult: (result: EditOutcome) => void;
};

const NONE = "";
const choiceValue = (choice: TitleBlockChoice): string => (choice.kind === "standard" ? "S:" : choice.kind === "block" ? `B:${choice.name}` : `L:${choice.name}`);
function parseChoice(value: string): TitleBlockChoice | null {
  if (value === "S:") return { kind: "standard" };
  if (value.startsWith("B:")) return { kind: "block", name: value.slice(2) };
  if (value.startsWith("L:")) return { kind: "library", name: value.slice(2) };
  return null;
}

/** 入力欄(Enter・フォーカスを外したときに確定する。外部の値が変わったら合わせる) */
export function CommitInput({ value, placeholder, disabled, testId, label, onCommit }: { value: string; placeholder?: string; disabled: boolean; testId: string; label: string; onCommit: (text: string) => boolean }) {
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setText(value);
  }
  // 確定できなかったら(不正な値・断られた)、欄を今の値に戻す(入れた値が残って、変わったように見えないように。理由は結果の欄に出る)
  const commit = () => {
    if (text !== value && !onCommit(text)) setText(value);
  };
  return (
    <input
      className="property-editor__input"
      aria-label={label}
      data-testid={testId}
      value={text}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(event) => setText(event.target.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter") commit();
        if (event.key === "Escape") setText(value);
      }}
      onBlur={commit}
    />
  );
}

const round = (value: number): string => String(Math.round(value * 100) / 100);

/**
 * レイアウトのパネルの「図枠・表題欄」(Phase 26。要件 57・58): 図枠(とじしろ)、表題欄のブロック・位置・倍率、
 * 図面 1 枚だけの案件情報(空 = 図面の案件情報)、案件情報から入らない属性の値。どの変更も Undo の 1 段階
 */
export function TitleBlockSection(props: TitleBlockSectionProps) {
  const { layout, info, editable, blockNames, libraryNames, manualTags, onResult } = props;
  const titleBlock = layout.titleBlock;
  const current = titleBlock === undefined ? NONE : titleBlock.block === STANDARD_TITLE_BLOCK_NAME ? "S:" : `B:${titleBlock.block}`;
  const run = (outcome: EditOutcome): boolean => {
    onResult(outcome);
    return outcome.ok;
  };
  const number = (text: string): number | null => {
    const value = Number(text.trim());
    return text.trim() === "" || !Number.isFinite(value) ? null : value;
  };

  return (
    <div data-testid="title-block-section">
      <div className="property-panel__section-title">
        図枠・表題欄
        <button type="button" data-testid="open-project-info" onClick={props.onOpenProjectInfo} title="案件情報(PROJINFO)">
          案件情報…
        </button>
      </div>
      <div className="property-editor__row">
        <label>
          <input type="checkbox" data-testid="layout-frame" checked={layout.frame !== undefined} disabled={!editable} onChange={(event) => run(props.onSetFrame(event.target.checked ? { binding: false } : null))} />
          図枠
        </label>
        <label>
          <input
            type="checkbox"
            data-testid="layout-frame-binding"
            checked={layout.frame?.binding === true}
            disabled={!editable || layout.frame === undefined}
            onChange={(event) => run(props.onSetFrame({ binding: event.target.checked }))}
          />
          とじしろ(左 20mm)
        </label>
      </div>
      <div className="property-editor__row">
        <span className="property-panel__row-label">表題欄</span>
        <select
          aria-label="表題欄"
          data-testid="title-block-select"
          value={current}
          disabled={!editable}
          onChange={(event) => {
            const choice = parseChoice(event.target.value);
            run(choice === null ? props.onRemove() : props.onPlace(choice));
          }}
        >
          <option value={NONE}>なし</option>
          <option value={choiceValue({ kind: "standard" })}>標準({STANDARD_TITLE_BLOCK_NAME})</option>
          {blockNames.length > 0 && (
            <optgroup label="図面のブロック">
              {blockNames.map((name) => (
                <option key={name} value={`B:${name}`}>
                  {name}
                </option>
              ))}
            </optgroup>
          )}
          {libraryNames.length > 0 && (
            <optgroup label="ライブラリ">
              {libraryNames.map((name) => (
                <option key={name} value={`L:${name}`}>
                  {name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </div>
      {titleBlock !== undefined && (
        <>
          <div className="property-editor__row">
            <span className="property-panel__row-label">位置</span>
            <CommitInput
              label="表題欄の位置 X"
              testId="title-block-x"
              value={round(titleBlock.position.x)}
              disabled={!editable}
              onCommit={(text) => {
                const x = number(text);
                return run(x === null ? { ok: false, message: "X は数で入力してください" } : props.onMove({ x, y: titleBlock.position.y }));
              }}
            />
            <CommitInput
              label="表題欄の位置 Y"
              testId="title-block-y"
              value={round(titleBlock.position.y)}
              disabled={!editable}
              onCommit={(text) => {
                const y = number(text);
                return run(y === null ? { ok: false, message: "Y は数で入力してください" } : props.onMove({ x: titleBlock.position.x, y }));
              }}
            />
            <button type="button" data-testid="title-block-corner" disabled={!editable} onClick={() => run(props.onMove(null))} title="図枠の右下に合わせます">
              右下
            </button>
          </div>
          <div className="property-editor__row">
            <span className="property-panel__row-label">倍率</span>
            <CommitInput
              label="表題欄の倍率"
              testId="title-block-scale"
              value={String(titleBlock.scale)}
              disabled={!editable}
              onCommit={(text) => {
                const scale = number(text);
                return run(scale === null ? { ok: false, message: "倍率は数で入力してください" } : props.onSetScale(scale));
              }}
            />
          </div>
          {manualTags.length > 0 && (
            <>
              <div className="property-panel__section-title">表題欄の値(案件情報から入らないもの)</div>
              {manualTags.map((item) => (
                <div key={item.tag} className="property-editor__row">
                  <span className="property-panel__row-label" title={item.tag}>
                    {item.prompt === "" ? item.tag : item.prompt}
                  </span>
                  <CommitInput label={`表題欄の ${item.tag}`} testId={`title-block-value-${item.tag}`} value={item.value} disabled={!editable} onCommit={(text) => run(props.onSetValue(item.tag, text))} />
                </div>
              ))}
            </>
          )}
        </>
      )}
      <div className="property-panel__section-title">このレイアウトだけの案件情報(空 = 案件情報のまま)</div>
      {SHEET_INFO_FIELDS.map((field) => (
        <div key={field} className="property-editor__row">
          <span className="property-panel__row-label">{fieldLabel(field)}</span>
          <CommitInput
            label={`このレイアウトの${fieldLabel(field)}`}
            testId={`sheet-info-${field}`}
            value={layout.sheetInfo?.[field] ?? ""}
            placeholder={info[field]}
            disabled={!editable}
            onCommit={(text) => run(props.onSetSheetInfo(field, text))}
          />
        </div>
      ))}
    </div>
  );
}
