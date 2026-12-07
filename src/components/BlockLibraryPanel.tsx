import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { entryCategory, entryTopBlock, splitImport } from "../core/block/blockLibrary";
import type { LibraryEntry } from "../core/block/blockLibrary";
import { expandInsert, MAX_BLOCK_DEPTH } from "../core/block/blockGeometry";
import { getEntitySegments } from "../core/geometry/entityGeometry";
import type { BlockLibraryStatus, LibraryOutcome } from "../hooks/useBlockLibrary";
import type { CadBlock, CadEntity, CadInsert } from "../types/cad";
import "./LayerManagerPanel.css";

/** 読み込むライブラリファイルの大きさの上限 */
export const MAX_LIBRARY_FILE_BYTES = 50 * 1024 * 1024;
/** プレビュー図に描く線分の数の上限(大きなブロックでも、一覧の表示を止めない) */
const MAX_THUMBNAIL_SEGMENTS = 20_000;

/** 参照の中身を、入れ子を1段ずつ展開しながら、参照でない図形を順に返す(必要な分だけ展開する。上限に届いたら、残りは展開しない) */
function* leavesOf(insert: CadInsert, depth = 0): Generator<CadEntity> {
  for (const child of expandInsert(insert)) {
    if (child.type !== "INSERT") yield child;
    else if (depth + 1 < MAX_BLOCK_DEPTH) yield* leavesOf(child, depth + 1);
  }
}
const THUMB_WIDTH = 64;
const THUMB_HEIGHT = 44;

/** ブロックの形の小さな図(保存はせず、表示のときに定義から描く) */
function BlockThumbnail({ block }: { block: CadBlock }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (canvas === null || ctx === null || ctx === undefined) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = THUMB_WIDTH * ratio;
    canvas.height = THUMB_HEIGHT * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, THUMB_WIDTH, THUMB_HEIGHT);
    const insert: CadInsert = { id: "thumb", type: "INSERT", layer: "0", color: "#ffffff", block, position: block.basePoint, rotation: 0, scale: 1 };
    const segments: Array<[{ x: number; y: number }, { x: number; y: number }]> = [];
    for (const leaf of leavesOf(insert)) {
      for (const segment of getEntitySegments(leaf)) {
        segments.push(segment);
        if (segments.length >= MAX_THUMBNAIL_SEGMENTS) break;
      }
      if (segments.length >= MAX_THUMBNAIL_SEGMENTS) break;
    }
    if (segments.length === 0) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [a, b] of segments) {
      minX = Math.min(minX, a.x, b.x);
      minY = Math.min(minY, a.y, b.y);
      maxX = Math.max(maxX, a.x, b.x);
      maxY = Math.max(maxY, a.y, b.y);
    }
    const pad = 3;
    const width = Math.max(maxX - minX, 1e-9);
    const height = Math.max(maxY - minY, 1e-9);
    const scale = Math.min((THUMB_WIDTH - pad * 2) / width, (THUMB_HEIGHT - pad * 2) / height);
    if (!Number.isFinite(scale)) return;
    const offsetX = (THUMB_WIDTH - width * scale) / 2;
    const offsetY = (THUMB_HEIGHT - height * scale) / 2;
    ctx.strokeStyle = getComputedStyle(canvas).color || "#cccccc";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const [a, b] of segments) {
      ctx.moveTo(offsetX + (a.x - minX) * scale, THUMB_HEIGHT - (offsetY + (a.y - minY) * scale));
      ctx.lineTo(offsetX + (b.x - minX) * scale, THUMB_HEIGHT - (offsetY + (b.y - minY) * scale));
    }
    ctx.stroke();
  }, [block]);
  return <canvas ref={ref} className="block-library__thumb" style={{ width: THUMB_WIDTH, height: THUMB_HEIGHT }} aria-hidden="true" />;
}

type BlockLibraryPanelProps = {
  entries: readonly LibraryEntry[];
  status: BlockLibraryStatus;
  /** 読み込みの注意(保存できない・読めなかった件など)。無ければ null */
  note: string | null;
  /** 図面のブロックの名前(大文字)。同じ名前の件に、印を付ける */
  drawingBlockKeys: ReadonlySet<string>;
  /** 図面が開いていて、挿入できるか */
  canInsert: boolean;
  onInsert: (name: string) => void;
  onRetitle: (name: string, nextName: string | null, nextCategory: string | null | undefined) => Promise<LibraryOutcome>;
  onRemove: (name: string) => Promise<LibraryOutcome>;
  /** ファイルを読んで、件を返す(形式が正しくなければ、理由) */
  onReadFile: (file: File) => Promise<{ ok: true; entries: LibraryEntry[] } | { ok: false; error: string }>;
  onImport: (entries: readonly LibraryEntry[], overwrite: boolean) => Promise<LibraryOutcome>;
  onExport: (entries: readonly LibraryEntry[]) => LibraryOutcome;
  onClose: () => void;
};

type Field = { name: string; field: "name" | "category"; text: string };

/**
 * ブロックライブラリのパネル(BLOCKLIB。Phase 20b)。分類ごとの一覧・絞り込み・プレビュー図・名前と分類の変更・削除(確認つき)・挿入・
 * ファイルの書き出し(表示中の件)と読み込み(同じ名前の件は、上書き・飛ばす・中止を選ぶ)。表示と入力だけで、保存は呼び出し側が行う。
 */
export function BlockLibraryPanel({ entries, status, note, drawingBlockKeys, canInsert, onInsert, onRetitle, onRemove, onReadFile, onImport, onExport, onClose }: BlockLibraryPanelProps) {
  const [result, setResult] = useState<LibraryOutcome | null>(null);
  const [filter, setFilter] = useState("");
  const [field, setField] = useState<Field | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<{ entries: LibraryEntry[]; conflicts: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const query = filter.trim().toUpperCase();
  const visible = useMemo(
    () => entries.filter((entry) => query === "" || entry.name.toUpperCase().includes(query) || (entryCategory(entry) ?? "").toUpperCase().includes(query)),
    [entries, query],
  );
  const categories = [...new Set(visible.map((entry) => entryCategory(entry) ?? ""))].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, "ja")));

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      if (field !== null) setField(null);
      else if (confirmDelete !== null) setConfirmDelete(null);
      else if (pendingImport !== null) setPendingImport(null);
      else onClose();
    }
  }

  async function run(action: () => Promise<LibraryOutcome>): Promise<LibraryOutcome> {
    setBusy(true);
    try {
      const outcome = await action();
      setResult(outcome);
      return outcome;
    } finally {
      setBusy(false);
    }
  }

  async function commitField(current: Field): Promise<void> {
    const outcome = await run(() => (current.field === "name" ? onRetitle(current.name, current.text, undefined) : onRetitle(current.name, null, current.text)));
    if (outcome.ok) setField(null);
  }

  async function handleFile(file: File | undefined): Promise<void> {
    if (file === undefined) return;
    if (file.size > MAX_LIBRARY_FILE_BYTES) {
      setResult({ ok: false, message: `ファイルが大きすぎます(${Math.round(MAX_LIBRARY_FILE_BYTES / 1024 / 1024)}MB まで)` });
      return;
    }
    setBusy(true);
    try {
      const read = await onReadFile(file);
      if (!read.ok) {
        setResult({ ok: false, message: `読み込めませんでした: ${read.error}` });
        return;
      }
      const { conflicts } = splitImport(entries, read.entries);
      if (conflicts.length > 0) {
        setPendingImport({ entries: read.entries, conflicts: conflicts.length });
        setResult(null);
        return;
      }
      setResult(await onImport(read.entries, false));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="layer-manager" role="dialog" aria-label="ブロックライブラリ" data-testid="block-library-panel" onKeyDown={handleKeyDown}>
      <div className="layer-manager__scale">
        <span>ブロックライブラリ({entries.length})</span>
        <input
          type="text"
          className="layer-manager__input"
          placeholder="名前・分類で絞り込み"
          aria-label="ライブラリの絞り込み"
          data-testid="library-filter"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      </div>
      {status === "loading" && <div className="layer-manager__note">読み込み中…</div>}
      {note !== null && (
        <div className="layer-manager__note" data-testid="library-note">
          {note}
        </div>
      )}
      {entries.length === 0 && status !== "loading" ? (
        <div className="layer-manager__note">ライブラリは空です。BLOCKS パネルの「登録」で、図面のブロックを登録できます。</div>
      ) : (
        <div className="layer-manager__list">
          {categories.map((category) => (
            <div key={category} data-testid={`library-category-${category === "" ? "none" : category}`}>
              <div className="layer-manager__note">{category === "" ? "分類なし" : category}</div>
              {visible
                .filter((entry) => (entryCategory(entry) ?? "") === category)
                .sort((a, b) => a.name.localeCompare(b.name, "ja"))
                .map((entry) => {
                  const name = entry.name;
                  const top = entryTopBlock(entry);
                  const editing = field?.name === name ? field : null;
                  const inDrawing = drawingBlockKeys.has(name.toUpperCase());
                  const points = top.basePoints?.length ?? 0;
                  return (
                    <div key={name} className="layer-manager__row" data-testid={`library-row-${name}`}>
                      <BlockThumbnail block={top} />
                      {editing !== null ? (
                        <input
                          type="text"
                          autoFocus
                          className="layer-manager__input layer-manager__name"
                          aria-label={editing.field === "name" ? "新しいブロック名" : "分類"}
                          data-testid={`library-${editing.field}-input-${name}`}
                          value={editing.text}
                          onChange={(event) => setField({ ...editing, text: event.target.value })}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) void commitField(editing);
                          }}
                        />
                      ) : (
                        <span className="layer-manager__name" title={`${name}(図形 ${top.entities.length} 個${points > 0 ? `・基準点 ${points} 個` : ""}${inDrawing ? "・図面にも同じ名前のブロックがあります" : ""})`}>
                          {name}
                          {inDrawing ? " *" : ""}
                        </span>
                      )}
                      <span className="layer-manager__count">{top.entities.length} 図形</span>
                      {confirmDelete === name ? (
                        <>
                          <span>削除しますか?(元に戻せません)</span>
                          <button type="button" data-testid={`library-delete-confirm-${name}`} disabled={busy} onClick={() => void run(() => onRemove(name)).then(() => setConfirmDelete(null))}>
                            削除する
                          </button>
                          <button type="button" onClick={() => setConfirmDelete(null)}>
                            やめる
                          </button>
                        </>
                      ) : (
                        <>
                          <button type="button" data-testid={`library-insert-${name}`} disabled={!canInsert || busy} onClick={() => onInsert(name)}>
                            挿入
                          </button>
                          <button type="button" data-testid={`library-rename-${name}`} disabled={busy} onClick={() => setField(editing?.field === "name" ? null : { name, field: "name", text: name })}>
                            名前
                          </button>
                          <button
                            type="button"
                            data-testid={`library-category-edit-${name}`}
                            disabled={busy}
                            onClick={() => setField(editing?.field === "category" ? null : { name, field: "category", text: entryCategory(entry) ?? "" })}
                          >
                            分類
                          </button>
                          <button type="button" data-testid={`library-delete-${name}`} disabled={busy} onClick={() => setConfirmDelete(name)}>
                            削除
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
            </div>
          ))}
        </div>
      )}
      {pendingImport !== null && (
        <div className="layer-manager__note" role="alert" data-testid="library-import-conflict">
          読み込むファイルの {pendingImport.entries.length} 件のうち、{pendingImport.conflicts} 件は、ライブラリに同じ名前があります。
          <div className="layer-manager__actions">
            <button type="button" data-testid="library-import-overwrite" disabled={busy} onClick={() => void run(() => onImport(pendingImport.entries, true)).then(() => setPendingImport(null))}>
              上書きする
            </button>
            <button type="button" data-testid="library-import-skip" disabled={busy} onClick={() => void run(() => onImport(pendingImport.entries, false)).then(() => setPendingImport(null))}>
              同じ名前は飛ばす
            </button>
            <button
              type="button"
              data-testid="library-import-cancel"
              onClick={() => {
                setPendingImport(null);
                setResult({ ok: true, message: "読み込みを中止しました" });
              }}
            >
              中止
            </button>
          </div>
        </div>
      )}
      {result !== null && (
        <div className={result.ok ? "layer-manager__result" : "layer-manager__result layer-manager__result--error"} role={result.ok ? "status" : "alert"} data-testid="library-panel-result">
          {result.message}
        </div>
      )}
      <div className="layer-manager__note">
        ライブラリは、このブラウザに保存されます(図面とは別。Undo では戻りません)。図面に置いたブロックは写しなので、ライブラリを直しても変わりません。「*」は、図面にも同じ名前のブロックがあるものです。
      </div>
      <div className="layer-manager__actions">
        <button type="button" data-testid="library-export" disabled={visible.length === 0} onClick={() => setResult(onExport(visible))}>
          表示中の {visible.length} 件を書き出す
        </button>
        <button type="button" data-testid="library-import" disabled={busy} onClick={() => fileRef.current?.click()}>
          ファイルから読み込む
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          style={{ display: "none" }}
          data-testid="library-import-file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            void handleFile(file);
          }}
        />
        <button type="button" data-testid="library-panel-close" onClick={onClose}>
          閉じる
        </button>
      </div>
    </div>
  );
}
