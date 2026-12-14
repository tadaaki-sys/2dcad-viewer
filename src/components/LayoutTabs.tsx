import "./LayoutTabs.css";

type LayoutTabsProps = {
  names: readonly string[];
  /** 表示中のレイアウト。モデルのタブなら null */
  active: string | null;
  /** レイアウトを作れるか(読み込み中・ブロック編集中は作れない) */
  canCreate: boolean;
  onSelect: (name: string | null) => void;
  onCreate: () => void;
  /** レイアウトの一覧のパネル(名前の変更・複写・削除)を開く */
  onManage: () => void;
  /** 図面が無い・ブロック編集中は、タブを押せない(タブはいつも出す) */
  disabled?: boolean;
};

/** ステータスバーの左端のタブ(Phase 24): モデル / レイアウト… / ＋。タブのダブルクリックで、レイアウトの一覧を開く */
export function LayoutTabs({ names, active, canCreate, onSelect, onCreate, onManage, disabled = false }: LayoutTabsProps) {
  return (
    <div className="layout-tabs" role="tablist" aria-label="モデルとレイアウト" data-testid="layout-tabs">
      <button type="button" role="tab" aria-selected={active === null} className={`layout-tabs__tab${active === null ? " layout-tabs__tab--active" : ""}`} data-testid="layout-tab-model" disabled={disabled} onClick={() => onSelect(null)}>
        モデル
      </button>
      {names.map((name) => (
        <button
          key={name}
          type="button"
          role="tab"
          aria-selected={active === name}
          className={`layout-tabs__tab${active === name ? " layout-tabs__tab--active" : ""}`}
          data-testid={`layout-tab-${name}`}
          disabled={disabled}
          title="ダブルクリック: レイアウトの一覧(名前の変更・複写・削除)"
          onClick={() => onSelect(name)}
          onDoubleClick={onManage}
        >
          {name}
        </button>
      ))}
      <button type="button" className="layout-tabs__add" data-testid="layout-tab-add" disabled={disabled || !canCreate} title="レイアウトを作る(A3 横)" onClick={onCreate}>
        ＋
      </button>
    </div>
  );
}
