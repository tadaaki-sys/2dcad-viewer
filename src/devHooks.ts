// 開発サーバーのときだけ使う、E2Eテスト用の入口(window.__cadDev)。
// 図面を編集するコマンドがまだ無い間(Phase 4で作図ができるまで)、「変更 → 表示 → Undo → Redo」をブラウザで確かめるためのもの。
// App.tsx が `import.meta.env.DEV` のときだけ、動的に読み込む。本番ビルドには含まれない
// (含まれないことは、ビルドの成果物を検索して確認する: docs/regression-checklist.md)。
import { titleBlockInsert } from "./core/layout/paperContent";
import { revisionTableEntities } from "./core/layout/revisionTable";
import type { DocumentSession } from "./app/document/documentSession";
import { addEntitiesChangeSet, removeEntitiesChangeSet, replaceEntitiesChangeSet } from "./core/history";
import { flattenEntities } from "./core/block/blockGeometry";
import { computeAllEntityBounds, unionOfEntityBounds } from "./core/spatial/entityBounds";
import type { CadConstraint, CadEntity, CadLine, CadRevision, EquipmentListSettings, PrintStyle } from "./types/cad";
import type { DiffKind } from "./core/diff/drawingDiff";

/** 図面差分(Phase 33)の様子。stale = 比べたあとに図面が変わった。marks = 図面の上の印の数(今の図面の図形・相手の図形) */
export type DevDiffSnapshot = {
  fileName: string;
  fileKind: string;
  counts: Record<DiffKind, number>;
  unchanged: number;
  matchedById: boolean;
  stale: boolean;
  busy: boolean;
  items: Array<{ kinds: DiffKind[]; currentId: string | null; otherId: string | null; details: string[] }>;
  marks: { colored: number; ghosts: number } | null;
};

export type CadDevHooks = {
  /** 図面の準備(元データの読み込み)が終わっていて、編集できるか */
  ready: () => boolean;
  entityCount: () => number;
  /** 描画順での図形IDの一覧(先頭が最背面) */
  entityOrder: () => string[];
  /** 図形の写し(Phase 38。配列の E2E が、複写の位置を確かめるのに使う)。無ければ null */
  entity: (id: string) => CadEntity | null;
  /** 線を1本、描画順の末尾に追加する(Undoできる変更)。追加した図形のIDを返す */
  addLine: (x1: number, y1: number, x2: number, y2: number, color?: string) => string;
  /** 円を 1 つ、描画順の末尾に追加する(Undoできる変更。Phase 35)。追加した図形のIDを返す */
  addCircle: (x: number, y: number, radius: number) => string;
  /** 図形を削除する(Undoできる変更) */
  removeEntity: (id: string) => void;
  /** 線の位置を置き換える(Undoできる変更。IDは変わらない) */
  moveLine: (id: string, x1: number, y1: number, x2: number, y2: number) => void;
  history: () => { canUndo: boolean; canRedo: boolean; nextUndoLabel: string | null; nextRedoLabel: string | null };
  /** 図面の表(ブロック名・グループ名と人数・レイヤー名)と、未保存か(保存・開き直しの確かめ。Phase 21) */
  tables: () => { blocks: string[]; groups: Array<{ name: string; size: number }>; layers: string[]; references: string[]; dirty: boolean };
  /** 置いた外部参照(Phase 23)。ID・外部参照の名前・表示・ロック・挿入点・尺度 */
  xrefs: () => Array<{ id: string; name: string; hidden: boolean; locked: boolean; x: number; y: number; scale: number }>;
  /** レイアウト(Phase 24)。名前・用紙・向き・ビューポート(ID・位置・大きさ・映す範囲の中心・尺度・ロック・表示しないレイヤー) */
  layouts: () => Array<{
    name: string;
    paper: string;
    orientation: string;
    viewports: Array<{ id: string; cx: number; cy: number; width: number; height: number; vx: number; vy: number; scale: number; locked: boolean; hiddenLayers: string[] }>;
    /** 印刷スタイルの名前(Phase 25。無ければ null = 既定) */
    printStyle: string | null;
    /** 図枠・表題欄・このレイアウトだけの案件情報(Phase 26。無ければ null) */
    frame: { binding: boolean } | null;
    titleBlock: { block: string; x: number; y: number; scale: number; attributes: Record<string, string> } | null;
    sheetInfo: Record<string, string>;
    /** 表題欄に入る値(案件情報・自動の値を入れたあと)。表題欄が無ければ null */
    titleBlockValues: Record<string, string> | null;
    /** 改訂表(Phase 32。無ければ null)と、用紙に描く文字(見出し・値。描く順) */
    revisionTable: { x: number; y: number; scale: number; texts: string[] } | null;
  }>;
  /** 改訂の表(Phase 32。古い順) */
  revisions: () => CadRevision[];
  /** 拘束の表(Phase 34) */
  constraints: () => CadConstraint[];
  /** 赤く強調している、食い違う拘束の番号(Phase 37。無ければ null) */
  constraintConflict: () => string[] | null;
  /** 案件情報(Phase 26) */
  projectInfo: () => Record<string, string>;
  /** ブロックの参照(外部参照を除く。Phase 27): パラメータの値・属性の値と、描いた形の範囲 [minX, minY, maxX, maxY] */
  inserts: () => Array<{ id: string; block: string; position: { x: number; y: number }; machineHidden: boolean; parametric: boolean; parameters: Record<string, number>; attributes: Record<string, string>; bounds: [number, number, number, number] | null }>;
  /** 設備一覧の設定(Phase 31) */
  equipmentList: () => EquipmentListSettings;
  /** 機械の表(Phase 28): 名前・図の間の隙間・各図の参照の ID */
  machines: () => Array<{ name: string; gap: number; views: Record<string, string> }>;
  /** 図面の印刷スタイル(Phase 25。内蔵のものは含まない) */
  printStyles: () => PrintStyle[];
  /** いまの図面を、すぐに自動バックアップする(5 分待たずに、復元を確かめるため。Phase 21) */
  backupNow: () => Promise<void>;
  /** 図面差分(Phase 33)。差分のパネルを開いていなければ null */
  diff: () => DevDiffSnapshot | null;
};

declare global {
  interface Window {
    __cadDev?: CadDevHooks;
  }
}

export function installDevHooks(options: { getSession: () => DocumentSession | null; backupNow: () => Promise<void>; getDiff: () => DevDiffSnapshot | null; getConstraintConflict?: () => string[] | null }): () => void {
  const session = (): DocumentSession => {
    const current = options.getSession();
    if (current === null) throw new Error("図面の準備ができていません");
    return current;
  };
  const must = (outcome: { ok: true } | { ok: false; error: string }) => {
    if (!outcome.ok) throw new Error(outcome.error);
  };

  const hooks: CadDevHooks = {
    ready: () => options.getSession() !== null,
    entityCount: () => session().document.entities.length,
    entityOrder: () => session().document.entities.map((e) => e.id),
    entity: (id) => {
      const found = session().document.entities.find((e) => e.id === id);
      return found === undefined ? null : (structuredClone(found) as CadEntity);
    },
    addLine: (x1, y1, x2, y2, color = "#ff00ff") => {
      const s = session();
      const id = s.allocateEntityId();
      const line: CadLine = { id, type: "LINE", layer: "0", color, start: { x: x1, y: y1 }, end: { x: x2, y: y2 } };
      must(s.apply(addEntitiesChangeSet(s.document, [line], "線を追加")));
      return id;
    },
    addCircle: (x, y, radius) => {
      const s = session();
      const id = s.allocateEntityId();
      const circle: CadEntity = { id, type: "CIRCLE", layer: "0", color: "#ff00ff", center: { x, y }, radius };
      must(s.apply(addEntitiesChangeSet(s.document, [circle], "円を追加")));
      return id;
    },
    removeEntity: (id) => {
      const s = session();
      must(s.apply(removeEntitiesChangeSet(s.document, [id], "図形を削除")));
    },
    moveLine: (id, x1, y1, x2, y2) => {
      const s = session();
      const current = s.document.entities.find((e) => e.id === id);
      if (current === undefined || current.type !== "LINE") throw new Error(`線が見つかりません: ${id}`);
      const moved: CadLine = { ...current, start: { x: x1, y: y1 }, end: { x: x2, y: y2 } };
      must(s.apply(replaceEntitiesChangeSet(s.document, [moved], "線を移動")));
    },
    history: () => {
      const s = session();
      return { canUndo: s.canUndo, canRedo: s.canRedo, nextUndoLabel: s.nextUndoLabel, nextRedoLabel: s.nextRedoLabel };
    },
    tables: () => {
      const s = session();
      return {
        blocks: s.document.blocks.map((block) => block.name),
        groups: s.document.groups.map((group) => ({ name: group.name, size: group.ids.length })),
        layers: s.document.layers.map((layer) => layer.name),
        references: s.document.references.map((reference) => reference.name),
        dirty: s.isDirty,
      };
    },
    xrefs: () =>
      session().document.entities.flatMap((e) =>
        e.type === "INSERT" && e.xref !== undefined ? [{ id: e.id, name: e.block.name, hidden: e.xref.hidden, locked: e.xref.locked, x: e.position.x, y: e.position.y, scale: e.scale }] : [],
      ),
    layouts: () =>
      session().document.layouts.map((layout) => ({
        name: layout.name,
        paper: layout.paper,
        orientation: layout.orientation,
        viewports: layout.viewports.map((viewport) => ({
          id: viewport.id,
          cx: viewport.center.x,
          cy: viewport.center.y,
          width: viewport.width,
          height: viewport.height,
          vx: viewport.viewCenter.x,
          vy: viewport.viewCenter.y,
          scale: viewport.scale,
          locked: viewport.locked,
          hiddenLayers: viewport.hiddenLayers.slice(),
        })),
        printStyle: layout.printStyle ?? null,
        frame: layout.frame === undefined ? null : { binding: layout.frame.binding },
        titleBlock:
          layout.titleBlock === undefined
            ? null
            : { block: layout.titleBlock.block, x: layout.titleBlock.position.x, y: layout.titleBlock.position.y, scale: layout.titleBlock.scale, attributes: { ...(layout.titleBlock.attributes ?? {}) } },
        sheetInfo: { ...(layout.sheetInfo ?? {}) },
        titleBlockValues: (() => {
          const insert = titleBlockInsert(session().document, layout);
          return insert === null ? null : { ...(insert.attributes ?? {}) };
        })(),
        revisionTable:
          layout.revisionTable === undefined
            ? null
            : {
                x: layout.revisionTable.position.x,
                y: layout.revisionTable.position.y,
                scale: layout.revisionTable.scale,
                texts: revisionTableEntities(layout.revisionTable, session().document.revisions).flatMap((entity) => (entity.type === "TEXT" ? [entity.text] : [])),
              },
      })),
    projectInfo: () => ({ ...session().document.projectInfo }),
    equipmentList: () => structuredClone(session().document.equipmentList),
    revisions: () => structuredClone(session().document.revisions) as CadRevision[],
    constraints: () => structuredClone(session().document.constraints) as CadConstraint[],
    diff: () => options.getDiff(),
    constraintConflict: () => options.getConstraintConflict?.() ?? null,
    inserts: () =>
      session().document.entities.flatMap((e) => {
        if (e.type !== "INSERT" || e.xref !== undefined) return [];
        const bounds = unionOfEntityBounds(computeAllEntityBounds(flattenEntities([e])));
        return [
          {
            id: e.id,
            block: e.block.name,
            position: { x: e.position.x, y: e.position.y },
            machineHidden: e.machineHidden === true,
            parametric: e.block.parametric !== undefined,
            parameters: { ...(e.parameters ?? {}) },
            attributes: { ...(e.attributes ?? {}) },
            bounds: bounds === null ? null : ([bounds.min.x, bounds.min.y, bounds.max.x, bounds.max.y] as [number, number, number, number]),
          },
        ];
      }),
    machines: () => session().document.machines.map((machine) => ({ name: machine.name, gap: machine.gap, views: { ...machine.views } as Record<string, string> })),
    printStyles: () => session().document.printStyles.map((style) => JSON.parse(JSON.stringify(style)) as PrintStyle),
    backupNow: () => options.backupNow(),
  };

  window.__cadDev = hooks;
  return () => {
    if (window.__cadDev === hooks) delete window.__cadDev;
  };
}
