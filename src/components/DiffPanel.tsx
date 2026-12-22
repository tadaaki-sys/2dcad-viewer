import { useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { DIFF_KIND_LABELS, DIFF_KINDS } from "../core/diff/drawingDiff";
import type { DiffItem, DiffKind, DrawingDiff } from "../core/diff/drawingDiff";
import { DIFF_ADDED_COLOR, DIFF_CHANGED_COLOR, DIFF_DELETED_COLOR, itemShown } from "../core/diff/diffMarks";
import type { CadEntity } from "../types/cad";
import "./LayerManagerPanel.css";
import "./EquipmentListPanel.css";
import "./DiffPanel.css";

type DiffPanelProps = {
  /** 比べる相手のファイルの名前と、種類(プロジェクト・DXF・DWG) */
  fileName: string;
  fileKind: string;
  diff: DrawingDiff;
  /** 表示する種類(絞り込み。図面の上の印も、これに合わせる) */
  kinds: ReadonlySet<DiffKind>;
  onChangeKinds: (next: ReadonlySet<DiffKind>) => void;
  /** 比べたあとに、図面が変わった(印は消している。比べ直すまで、一覧は古い) */
  stale: boolean;
  /** 比べ直している最中 */
  busy: boolean;
  onRecompare: () => void;
  /** 行をクリックした: その場所へ寄せる(panel = このパネルの位置。隠れない所に表示するため)。null なら、行のクリックは使えない */
  onShowItem: ((item: DiffItem, panel: DOMRect | null) => void) | null;
  onClose: () => void;
};

/** 画面の表に出す行の数(「さらに表示」で、この数ずつ増やす) */
const MAX_SHOWN_ROWS = 500;

const TYPE_LABELS: Readonly<Record<CadEntity["type"], string>> = {
  LINE: "線",
  LWPOLYLINE: "折れ線",
  POLYLINE: "折れ線",
  CIRCLE: "円",
  ARC: "円弧",
  ELLIPSE: "楕円",
  SPLINE: "スプライン",
  TEXT: "文字",
  DIMENSION: "寸法",
  POINT: "点",
  INSERT: "ブロック",
};

function typeLabel(item: DiffItem): string {
  const label = TYPE_LABELS[item.type] ?? item.type;
  const entity = item.other;
  if (item.type === "INSERT" && entity !== null && entity.type === "INSERT" && item.kinds[0] === "deleted") return `${label}「${entity.block.name}」`;
  return label;
}

function kindColor(item: DiffItem): string {
  if (item.kinds[0] === "added") return DIFF_ADDED_COLOR;
  if (item.kinds[0] === "deleted") return DIFF_DELETED_COLOR;
  return DIFF_CHANGED_COLOR;
}

/**
 * 図面差分のパネル(DIFF。Phase 33)。表示と入力だけ。比べるのは core/diff/drawingDiff.ts(ワーカー)。
 * 種類ごとの件数(チェックで絞り込み)と、変わった図形の一覧。行のクリックで、その場所へ寄せる(今の図面の図形なら、選ぶ)
 */
export function DiffPanel({ fileName, fileKind, diff, kinds, onChangeKinds, stale, busy, onRecompare, onShowItem, onClose }: DiffPanelProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => diff.items.filter((item) => itemShown(item, kinds)), [diff.items, kinds]);
  // 表に出す行の数。比べ直したり、絞り込みを変えたりしたら(shown が替わったら)、最初の数に戻す
  const [more, setMore] = useState<{ list: readonly DiffItem[]; count: number }>({ list: shown, count: MAX_SHOWN_ROWS });
  const limit = more.list === shown ? more.count : MAX_SHOWN_ROWS;

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  }

  function toggleKind(kind: DiffKind): void {
    const next = new Set(kinds);
    if (next.has(kind)) next.delete(kind);
    else next.add(kind);
    onChangeKinds(next);
  }

  const clickable = onShowItem !== null && !stale;
  const rows = shown.slice(0, limit);

  return (
    <div ref={rootRef} className="layer-manager equipment-list diff-panel" role="dialog" aria-label="図面差分" data-testid="diff-panel" onKeyDown={handleKeyDown}>
      <div className="layer-manager__scale">
        <span>
          図面差分(比べる相手: {fileName}・{fileKind})
        </span>
      </div>
      <div className="layer-manager__note" data-testid="diff-summary">
        今の図面 {diff.currentCount} 個・相手 {diff.otherCount} 個のうち、変わらない図形 {diff.unchanged} 個。
        {diff.matchedById ? "図形の ID と形で対応させました。" : "図形の ID が合わないため、形で対応させました(形が変わった図形は、削除と追加になります)。"}
      </div>
      <div className="diff-panel__kinds">
        {DIFF_KINDS.map((kind) => (
          <label key={kind} className="diff-panel__kind" data-testid={`diff-kind-${kind}`}>
            <input type="checkbox" checked={kinds.has(kind)} onChange={() => toggleKind(kind)} /> {DIFF_KIND_LABELS[kind]} <span data-testid={`diff-count-${kind}`}>{diff.counts[kind]}</span>
          </label>
        ))}
      </div>
      {stale && (
        <div className="layer-manager__result layer-manager__result--error" role="alert" data-testid="diff-stale">
          比べたあとに、図面が変わりました。図面の上の印は消しています。「比べ直す」で、今の図面と比べ直してください。
        </div>
      )}
      <div className="equipment-list__table-wrap">
        <table className={clickable ? "equipment-list__table" : "equipment-list__table equipment-list__table--readonly"} data-testid="diff-table">
          <thead>
            <tr>
              <th>種類</th>
              <th>図形</th>
              <th>レイヤー</th>
              <th>内容</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((item, r) => (
              <tr
                key={r}
                data-testid={`diff-row-${r}`}
                title={clickable ? "クリックで、その場所へ寄せて表示します(今の図面の図形なら、選びます)" : undefined}
                onClick={clickable ? () => onShowItem(item, rootRef.current?.getBoundingClientRect() ?? null) : undefined}
              >
                <td>
                  <span className="diff-panel__swatch" style={{ background: kindColor(item) }} />
                  {item.kinds.map((kind) => DIFF_KIND_LABELS[kind]).join("・")}
                </td>
                <td>{typeLabel(item)}</td>
                <td>{item.layer}</td>
                <td>{item.details.join("、")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="layer-manager__note" data-testid="diff-row-count">
        {shown.length} 件{shown.length > limit ? `(画面には最初の ${limit} 件)` : ""}
        {shown.length > limit && (
          <button type="button" className="diff-panel__more" data-testid="diff-more" onClick={() => setMore({ list: shown, count: limit + MAX_SHOWN_ROWS })}>
            さらに {Math.min(MAX_SHOWN_ROWS, shown.length - limit)} 件を表示
          </button>
        )}
      </div>
      <div className="layer-manager__note">
        図面の上の印: <span style={{ color: DIFF_ADDED_COLOR }}>緑 = 追加</span>、<span style={{ color: DIFF_CHANGED_COLOR }}>橙 = 変更</span>(破線は変更する前)、
        <span style={{ color: DIFF_DELETED_COLOR }}>赤の破線 = 削除</span>。印は比べている間だけで、図面には入りません。用紙(レイアウト・表題欄・改訂表)は比べません。
      </div>
      <div className="layer-manager__actions">
        <button type="button" data-testid="diff-recompare" disabled={busy} onClick={onRecompare}>
          {busy ? "比べています…" : "比べ直す"}
        </button>
        <button type="button" data-testid="diff-close" onClick={onClose}>
          閉じる
        </button>
      </div>
    </div>
  );
}
