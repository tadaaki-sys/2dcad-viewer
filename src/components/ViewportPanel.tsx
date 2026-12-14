import { useState } from "react";
import type { ReactNode } from "react";
import type { EditOutcome } from "../app/document/editing";
import { formatScale, PAPER_SIZE_NAMES, paperDimensions, parseScale, STANDARD_SCALES } from "../core/layout/layoutRules";
import { DEFAULT_PRINT_STYLE_NAME } from "../core/print/printStyle";
import type { CadLayer, CadLayout, CadViewport, PaperOrientation, PaperSize } from "../types/cad";
import "./PropertyPanel.css";
import "./LayerManagerPanel.css";

type ViewportPanelProps = {
  layout: CadLayout;
  layers: readonly CadLayer[];
  selectedViewportId: string | null;
  /** 編集できるか(読み込み中・ブロック編集中は、見るだけ) */
  editable: boolean;
  onSelectViewport: (id: string | null) => void;
  onPageSetup: (paper: PaperSize, orientation: PaperOrientation) => EditOutcome;
  onSetScale: (id: string, scale: number) => EditOutcome;
  onSetLocked: (id: string, locked: boolean) => EditOutcome;
  onSetLayerHidden: (id: string, layer: string, hidden: boolean) => EditOutcome;
  onFit: (id: string) => EditOutcome;
  onDelete: (id: string) => EditOutcome;
  /** ビューポートを置く(MVIEW を始める) */
  onAdd: () => void;
  /** 選べる印刷スタイルの名前(Phase 25。内蔵 → 図面の順)。省くと、印刷スタイルの欄を出さない */
  printStyleNames?: readonly string[];
  onSetPrintStyle?: (name: string) => EditOutcome;
  /** 印刷スタイルの画面を開く(PRINTSTYLE) */
  onOpenPrintStyles?: () => void;
  /** 図枠・表題欄の欄(Phase 26)。結果は、パネルの結果の欄に出す */
  paperSection?: (onResult: (result: EditOutcome) => void) => ReactNode;
};

const round = (value: number): string => String(Math.round(value * 100) / 100);

/**
 * レイアウトのタブの右側のパネル(Phase 24): 用紙の設定と、ビューポートの一覧・選んだビューポートの設定(尺度・ロック・レイヤーの表示)。
 * 表示と入力だけ。どの変更も Undo の1段階
 */
export function ViewportPanel({
  layout,
  layers,
  selectedViewportId,
  editable,
  onSelectViewport,
  onPageSetup,
  onSetScale,
  onSetLocked,
  onSetLayerHidden,
  onFit,
  onDelete,
  onAdd,
  printStyleNames,
  onSetPrintStyle,
  onOpenPrintStyles,
  paperSection,
}: ViewportPanelProps) {
  const [result, setResult] = useState<EditOutcome | null>(null);
  const selected = layout.viewports.find((viewport) => viewport.id === selectedViewportId) ?? null;
  const paper = paperDimensions(layout.paper, layout.orientation);
  // レイアウト・選んだビューポートが変わったら、前の結果の表示を消す
  const [shownFor, setShownFor] = useState({ layout: layout.name, viewport: selectedViewportId });
  if (shownFor.layout !== layout.name || shownFor.viewport !== selectedViewportId) {
    setShownFor({ layout: layout.name, viewport: selectedViewportId });
    setResult(null);
  }

  return (
    <div className="property-panel" data-testid="viewport-panel">
      <div className="property-panel__title">レイアウト: {layout.name}</div>
      <div className="property-panel__section-title">用紙</div>
      <div className="property-editor__row">
        <select
          aria-label="用紙の大きさ"
          data-testid="layout-paper"
          value={layout.paper}
          disabled={!editable}
          onChange={(event) => setResult(onPageSetup(event.target.value as PaperSize, layout.orientation))}
        >
          {PAPER_SIZE_NAMES.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <select
          aria-label="用紙の向き"
          data-testid="layout-orientation"
          value={layout.orientation}
          disabled={!editable}
          onChange={(event) => setResult(onPageSetup(layout.paper, event.target.value as PaperOrientation))}
        >
          <option value="landscape">横</option>
          <option value="portrait">縦</option>
        </select>
        <span className="property-panel__summary-count">
          {paper.width} × {paper.height} mm
        </span>
      </div>
      {printStyleNames !== undefined && onSetPrintStyle !== undefined && (
        <div className="property-editor__row">
          <span>印刷スタイル</span>
          <select
            aria-label="印刷スタイル"
            data-testid="layout-print-style"
            value={layout.printStyle ?? DEFAULT_PRINT_STYLE_NAME}
            disabled={!editable}
            onChange={(event) => setResult(onSetPrintStyle(event.target.value))}
          >
            {printStyleNames.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          {onOpenPrintStyles !== undefined && (
            <button type="button" data-testid="layout-print-style-open" onClick={onOpenPrintStyles} title="印刷スタイルを作る・変える(PRINTSTYLE)">
              …
            </button>
          )}
        </div>
      )}

      {paperSection?.(setResult)}

      <div className="property-panel__section-title">
        ビューポート({layout.viewports.length})
        {editable && (
          <button type="button" data-testid="viewport-add" onClick={onAdd} title="用紙の上で2点を指示して、ビューポートを置きます(MVIEW)">
            置く
          </button>
        )}
      </div>
      {layout.viewports.length === 0 ? (
        <div className="property-panel__empty">ビューポートはありません(「置く」または MVIEW で置けます)</div>
      ) : (
        <div className="layer-manager__list">
          {layout.viewports.map((viewport) => (
            <div
              key={viewport.id}
              className={`layer-manager__row${viewport.id === selectedViewportId ? " layer-manager__tab--active" : ""}`}
              data-testid={`viewport-row-${viewport.id}`}
              onClick={() => onSelectViewport(viewport.id)}
            >
              <span className="layer-manager__name">{viewport.id}</span>
              <span className="layer-manager__count">
                {formatScale(viewport.scale)}
                {viewport.locked ? "・ロック" : ""}
              </span>
            </div>
          ))}
        </div>
      )}

      {selected !== null && (
        <ViewportDetail
          key={selected.id}
          viewport={selected}
          layers={layers}
          editable={editable}
          onResult={setResult}
          onSetScale={onSetScale}
          onSetLocked={onSetLocked}
          onSetLayerHidden={onSetLayerHidden}
          onFit={onFit}
          onDelete={onDelete}
        />
      )}
      {result !== null && (
        <div className={`property-editor__result${result.ok ? "" : " property-editor__result--error"}`} role={result.ok ? "status" : "alert"} data-testid="viewport-result">
          {result.message}
        </div>
      )}
      <div className="property-panel__empty">
        ビューポートをダブルクリックすると、中を拡大縮小・移動できます(ロック中は不可)。モデルの作図・編集は、モデルのタブで行います。
      </div>
    </div>
  );
}

type DetailProps = {
  viewport: CadViewport;
  layers: readonly CadLayer[];
  editable: boolean;
  onResult: (result: EditOutcome) => void;
  onSetScale: (id: string, scale: number) => EditOutcome;
  onSetLocked: (id: string, locked: boolean) => EditOutcome;
  onSetLayerHidden: (id: string, layer: string, hidden: boolean) => EditOutcome;
  onFit: (id: string) => EditOutcome;
  onDelete: (id: string) => EditOutcome;
};

function ViewportDetail({ viewport, layers, editable, onResult, onSetScale, onSetLocked, onSetLayerHidden, onFit, onDelete }: DetailProps) {
  const [scaleText, setScaleText] = useState(formatScale(viewport.scale));
  // 尺度が変わったら(一覧・Undo など)、入力欄も合わせる
  const [shownScale, setShownScale] = useState(viewport.scale);
  if (shownScale !== viewport.scale) {
    setShownScale(viewport.scale);
    setScaleText(formatScale(viewport.scale));
  }
  const viewEditable = editable && !viewport.locked;
  const standard = STANDARD_SCALES.includes(viewport.scale);
  const hidden = new Set(viewport.hiddenLayers);

  function submitScale(): void {
    const parsed = parseScale(scaleText);
    if (!parsed.ok) {
      onResult({ ok: false, message: parsed.error });
      return;
    }
    if (parsed.value === viewport.scale) return;
    onResult(onSetScale(viewport.id, parsed.value));
  }

  return (
    <div data-testid="viewport-detail">
      <div className="property-panel__section-title">ビューポート {viewport.id}</div>
      <div className="property-panel__rows">
        <div className="property-panel__row">
          <span className="property-panel__row-label">位置・大きさ</span>
          <span className="property-panel__row-value">
            ({round(viewport.center.x)}, {round(viewport.center.y)})・{round(viewport.width)} × {round(viewport.height)} mm
          </span>
        </div>
      </div>
      <div className="property-editor__row">
        <span className="property-panel__row-label">尺度</span>
        <select
          aria-label="尺度の一覧"
          data-testid="viewport-scale-select"
          value={standard ? String(viewport.scale) : ""}
          disabled={!viewEditable}
          onChange={(event) => {
            if (event.target.value !== "") onResult(onSetScale(viewport.id, Number(event.target.value)));
          }}
        >
          {!standard && <option value="">{formatScale(viewport.scale)}</option>}
          {STANDARD_SCALES.map((scale) => (
            <option key={scale} value={String(scale)}>
              {formatScale(scale)}
            </option>
          ))}
        </select>
        <input
          className="property-editor__input"
          aria-label="尺度"
          data-testid="viewport-scale-input"
          value={scaleText}
          disabled={!viewEditable}
          onChange={(event) => setScaleText(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter") submitScale();
          }}
          onBlur={() => setScaleText(formatScale(viewport.scale))}
        />
      </div>
      <div className="property-editor__row">
        <label>
          <input type="checkbox" data-testid="viewport-lock" checked={viewport.locked} disabled={!editable} onChange={(event) => onResult(onSetLocked(viewport.id, event.target.checked))} />
          ロック(尺度・映す範囲を固定)
        </label>
      </div>
      <div className="property-editor__row">
        <button type="button" data-testid="viewport-fit" disabled={!viewEditable} onClick={() => onResult(onFit(viewport.id))} title="モデル全体が入るように、尺度の一覧から尺度を選び、中心を合わせます">
          モデル全体を入れる
        </button>
        <button type="button" data-testid="viewport-delete" disabled={!editable} onClick={() => onResult(onDelete(viewport.id))}>
          削除
        </button>
      </div>
      <div className="property-panel__section-title">このビューポートで表示するレイヤー</div>
      <div className="layer-manager__list" data-testid="viewport-layers">
        {layers.map((layer) => (
          <label key={layer.name} className="layer-manager__row" title={layer.visible ? undefined : "モデルで非表示のレイヤーは、ビューポートにも表示されません"}>
            <input
              type="checkbox"
              data-testid={`viewport-layer-${layer.name}`}
              checked={!hidden.has(layer.name)}
              disabled={!editable}
              onChange={(event) => onResult(onSetLayerHidden(viewport.id, layer.name, !event.target.checked))}
            />
            <span className="layer-manager__name">
              {layer.name}
              {layer.visible ? "" : "(モデルで非表示)"}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
