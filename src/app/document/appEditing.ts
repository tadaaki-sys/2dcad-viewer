// 編集コマンドが使う情報(AppEditing)を作る。画面の側が、いまの図面・編集可否の判断・選択を、関数で渡す。
// 関数で渡すので、コマンドは、始まる時点の(最新の)状態を読める。React にも画面にも依存しない。
import { findAnchorsAt } from "../../core/dimension/dimensionRefs";
import { createBreakPreview, createOffsetPreview, createSelectionPreview, createStretchPreview } from "../../core/commands/entityPreview";
import { boundsTouchWindow } from "../../core/geometry/stretch";
import { BOUNDS_STRIDE, computeAllEntityBounds } from "../../core/spatial/entityBounds";
import { getBlock, getEntity } from "../../core/model";
import { composeAffine, rotationMatrix, scaleMatrix, translationMatrix } from "../../core/geometry/transform";
import type { EntityId } from "../../core/model";
import type { CadBlock, CadEntity, CadInsert, CadReference } from "../../types/cad";
import { attributeDefinitionsOf } from "../../core/block/blockAttributes";
import { insertParametersProblem, isStretched, parameterValues } from "../../core/block/parametric";
import { createStandardConveyor, STANDARD_CONVEYOR_NAME } from "../../core/block/standardConveyor";
import { entryTopBlock } from "../../core/block/blockLibrary";
import type { LibraryEntry } from "../../core/block/blockLibrary";
import { createGripPreview } from "../../core/grip/gripPreview";
import { isParameterGripIndex, parameterGripOf } from "../../core/grip/parameterGrips";
import { groupOf } from "../../core/group/groups";
import { BUILTIN_CONVEYOR_PARAMETERS } from "../commands/types";
import type { AppEditing, BlockSource, GripTarget, PartRulesInfo } from "../commands/types";
import { parameterUsage } from "./parametric";
import { drivingConstraintOf } from "./constraints";
import { resolveEditTargets } from "./editability";
import { ANY_EDITABILITY, pickEntityAt, pickTargetOf } from "./picking";
import type { Editability } from "./editability";
import type { DocumentSession } from "./documentSession";
import { prepareLibraryImport } from "./blockLibraryImport";
import { insertAttributesOf } from "./attributeEditing";
import { resolvedClipboard } from "./clipboard";
import { machineInfos } from "./machineViews";

/** 内蔵の標準コンベヤ(仮表示用。1度だけ作る) */
let builtinConveyorBlock: CadBlock | null = null;
const builtinConveyor = (): CadBlock => (builtinConveyorBlock ??= createStandardConveyor());
import type { Clipboard } from "./clipboard";

/** 置いた外部参照だけを指せる(ロック・読み取り専用でも)。ブロックの参照が重なっていても、その下の外部参照を指せる(XBIND の一部) */
function xrefOnly(session: DocumentSession): Editability {
  const reasonFor = (id: EntityId): string | null => {
    const entity = getEntity(session.document, id);
    return entity !== undefined && entity.type === "INSERT" && entity.xref !== undefined ? null : "外部参照ではありません";
  };
  return { isEditable: (id) => reasonFor(id) === null, reasonFor };
}

export type AppEditingSources = {
  /** 図面の準備ができていて(読み込み中でなく)、編集できるか */
  ready: boolean;
  getSession: () => DocumentSession | null;
  getEditability: () => Editability;
  getSelection: () => Iterable<EntityId>;
  /** 表示中のレイヤーの名前(非表示のレイヤーの図形は、クリックで指せない) */
  getVisibleLayerNames: () => ReadonlySet<string>;
  /** 最後に図面をクリックしたときの、図形を指す許容距離(図面上の長さ) */
  getPickTolerance: () => number;
  /** グリップのクリックで始まった GRIPEDIT が、動かすグリップ(1回だけ取り出せる)。無ければ null */
  takePendingGrip: () => GripTarget | null;
  /** ブロックライブラリの件(Phase 20b)。省略すると、空 */
  getLibrary?: () => readonly LibraryEntry[];
  /** クリップボードの中身(Phase 20c)。省略すると、空 */
  getClipboard?: () => Clipboard | null;
  /** 読み込んで、まだ置いていない外部参照(Phase 23)。省略すると、無し */
  getPendingReference?: () => CadReference | null;
  /** ブロック編集中のブロックの、部品のきまり(Phase 27b。BRULE)。ブロック編集中でない・パラメータが無ければ null。省略すると、null */
  getPartRules?: () => PartRulesInfo | null;
}

export function createAppEditing(sources: AppEditingSources): AppEditing {
  return {
    ready: sources.ready,
    getSelection: () => [...sources.getSelection()],
    resolveTargets: (ids) => resolveEditTargets(sources.getEditability(), ids),
    createPreview: (ids) => {
      const session = sources.getSession();
      const entities: CadEntity[] = [];
      if (session !== null) {
        for (const id of ids) {
          const entity = getEntity(session.document, id);
          if (entity !== undefined) entities.push(entity);
        }
      }
      return createSelectionPreview(entities);
    },
    findInWindow: (window) => {
      const session = sources.getSession();
      if (session === null) return { editable: [], skipped: 0, reason: null };
      // 窓に範囲が重なる図形を、全部の図形から探す(1回の操作につき1回だけ。10万図形でも数十ミリ秒)
      const entities = session.document.entities;
      const bounds = computeAllEntityBounds(entities);
      const touching: EntityId[] = [];
      for (let i = 0; i < entities.length; i++) {
        if (boundsTouchWindow(bounds, i * BOUNDS_STRIDE, window)) touching.push(entities[i].id);
      }
      return resolveEditTargets(sources.getEditability(), touching);
    },
    createStretchPreview: (ids, window) => {
      const session = sources.getSession();
      const entities: CadEntity[] = [];
      if (session !== null) {
        for (const id of ids) {
          const entity = getEntity(session.document, id);
          if (entity !== undefined) entities.push(entity);
        }
      }
      return createStretchPreview(entities, window);
    },
    pickEntity: (point, name, kind = "curve") => {
      const session = sources.getSession();
      if (session === null) return { ok: false, message: "図面の準備中です" };
      const target = pickTargetOf(kind);
      // 基準の指定(reference)・外部参照の一部の取り込み(xref)は、指した図形を変えないので、ロック・読み取り専用の図形も選べる
      const editability = kind === "xref" ? xrefOnly(session) : kind === "reference" ? ANY_EDITABILITY : sources.getEditability();
      const picked = pickEntityAt(session, editability, point, sources.getPickTolerance(), sources.getVisibleLayerNames(), target.types, name, undefined, target.label);
      return picked.ok ? { ok: true, id: picked.entity.id } : picked;
    },
    createOffsetPreview: (id) => {
      const entity = sources.getSession() === null ? undefined : getEntity(sources.getSession()!.document, id);
      return entity === undefined ? () => [] : createOffsetPreview(entity);
    },
    createBreakPreview: (id, first) => {
      const entity = sources.getSession() === null ? undefined : getEntity(sources.getSession()!.document, id);
      return entity === undefined ? () => [] : createBreakPreview(entity, first);
    },
    anchorsAt: (points) => {
      const session = sources.getSession();
      return session === null ? points.map(() => null) : findAnchorsAt(session.document.entities, sources.getVisibleLayerNames(), points);
    },
    takePendingGrip: () => sources.takePendingGrip(),
    groupNameOf: (id) => {
      const session = sources.getSession();
      return session === null ? null : (groupOf(session.document.groups, id)?.name ?? null);
    },
    parameterGripInfo: (id, index) => {
      const session = sources.getSession();
      const entity = session === null ? undefined : getEntity(session.document, id);
      if (entity === undefined || entity.type !== "INSERT" || !isParameterGripIndex(index)) return null;
      const grip = parameterGripOf(entity, index);
      return grip === null ? null : { name: grip.parameter.name, value: parameterValues(entity)[grip.parameter.name], min: grip.parameter.min, max: grip.parameter.max };
    },
    createGripPreview: (id, index) => {
      const session = sources.getSession();
      const entity = session === null ? undefined : getEntity(session.document, id);
      return entity === undefined ? () => [] : createGripPreview(entity, index);
    },
    entityOf: (id) => {
      const session = sources.getSession();
      return (session === null ? undefined : getEntity(session.document, id)) ?? null;
    },
    drivingValueOf: (id) => {
      const session = sources.getSession();
      return session === null ? null : (drivingConstraintOf(session.document, id)?.value ?? null);
    },
    textOf: (id) => {
      const session = sources.getSession();
      const entity = session === null ? undefined : getEntity(session.document, id);
      return entity !== undefined && entity.type === "TEXT" ? { text: entity.text, isMText: entity.isMText === true } : null;
    },
    blockNames: () => sources.getSession()?.document.blocks.map((block) => block.name) ?? [],
    blockNameOf: (id) => {
      const session = sources.getSession();
      const entity = session === null ? undefined : getEntity(session.document, id);
      // 外部参照(Phase 23)は、ブロックではない(BEDIT・BPOINT・ATTEDIT の対象にしない)
      return entity !== undefined && entity.type === "INSERT" && entity.xref === undefined ? entity.block.name : null;
    },
    createBlockPreview: (name, source = "drawing") => {
      const block = blockFrom(name, source);
      if (block === undefined) return () => [];
      // 原点に、倍率1・回転0で置いた参照を、挿入点・倍率・回転の変換で動かした形(基準点が、挿入点に来る)
      const atOrigin: CadInsert = { id: "preview", type: "INSERT", layer: "0", color: "#ffffff", block, position: { x: 0, y: 0 }, rotation: 0, scale: 1 };
      const preview = createSelectionPreview([atOrigin]);
      const origin = { x: 0, y: 0 };
      return (position, scale, rotation) => {
        if (!(scale > 0) || !Number.isFinite(scale) || !Number.isFinite(rotation)) return [];
        const matrix = composeAffine(composeAffine(scaleMatrix(origin, scale), rotationMatrix(origin, rotation)), translationMatrix(position.x, position.y));
        return preview([matrix]);
      };
    },
    createConveyorPreview: (length, width) => {
      // 図面の「コンベヤ_標準」(BEDIT で直したものも)。無ければ、内蔵の定義(置くときに図面に足す)
      const session = sources.getSession();
      const block = (session === null ? undefined : getBlock(session.document, STANDARD_CONVEYOR_NAME)) ?? builtinConveyor();
      const parameters = { L: length, W: width };
      if (insertParametersProblem({ block, parameters }) !== null) return () => [];
      const atOrigin: CadInsert = { id: "preview", type: "INSERT", layer: "0", color: "#ffffff", block, position: { x: 0, y: 0 }, rotation: 0, scale: 1, parameters };
      const preview = createSelectionPreview([atOrigin]);
      return (position, rotation) => (Number.isFinite(rotation) ? preview([composeAffine(rotationMatrix({ x: 0, y: 0 }, rotation), translationMatrix(position.x, position.y))]) : []);
    },
    conveyorParameters: () => {
      const session = sources.getSession();
      const parameters = (session === null ? undefined : getBlock(session.document, STANDARD_CONVEYOR_NAME))?.parametric?.parameters;
      const length = parameters?.find((parameter) => parameter.name === "L");
      const width = parameters?.find((parameter) => parameter.name === "W");
      return length !== undefined && width !== undefined ? { length, width } : { length: BUILTIN_CONVEYOR_PARAMETERS.length, width: BUILTIN_CONVEYOR_PARAMETERS.width };
    },
    machines: () => {
      const session = sources.getSession();
      return session === null ? [] : machineInfos(session.document);
    },
    parametricInfoOf: (id) => {
      const session = sources.getSession();
      const entity = session === null ? undefined : getEntity(session.document, id);
      if (session === null || entity === undefined || entity.type !== "INSERT" || entity.xref !== undefined) return null;
      const usage = parameterUsage(session.document, entity.block);
      return { blockName: entity.block.name, parameters: entity.block.parametric?.parameters ?? [], inserts: usage.inserts, customized: usage.customized, hasCustomValues: isStretched(entity) };
    },
    partRulesInEditor: () => sources.getPartRules?.() ?? null,
    libraryNames: () => (sources.getLibrary?.() ?? []).map((entry) => entry.name),
    clipboardInfo: () => {
      const clipboard = sources.getClipboard?.() ?? null;
      if (clipboard === null) return null;
      // B で選ぶ点は、貼り付け先の図面の定義で求める(同じ名前の定義は、図面のものを使って貼り付けるため)
      const resolved = resolvedClipboard(sources.getSession()?.document ?? null, clipboard);
      return { count: clipboard.entities.length, basePoint: clipboard.basePoint, anchors: resolved.anchors };
    },
    createClipboardPreview: () => {
      const clipboard = sources.getClipboard?.() ?? null;
      if (clipboard === null) return () => [];
      const preview = createSelectionPreview(resolvedClipboard(sources.getSession()?.document ?? null, clipboard).entities);
      return (offset) => preview([translationMatrix(offset.x, offset.y)]);
    },
    blockAttributes: (name, source = "drawing") => {
      const block = blockFrom(name, source);
      return block === undefined ? [] : attributeDefinitionsOf(block).map(({ tag, prompt, defaultValue }) => ({ tag, prompt, defaultValue }));
    },
    attributesOf: (id) => {
      const session = sources.getSession();
      const entity = session === null ? undefined : getEntity(session.document, id);
      return entity === undefined || entity.type !== "INSERT" ? null : insertAttributesOf(entity).map(({ tag, prompt, value }) => ({ tag, prompt, value }));
    },
    referenceNames: () => sources.getSession()?.document.references.map((reference) => reference.name) ?? [],
    pendingReferenceName: () => sources.getPendingReference?.()?.name ?? null,
    referenceNameOf: (id) => {
      const session = sources.getSession();
      const entity = session === null ? undefined : getEntity(session.document, id);
      if (entity === undefined || entity.type !== "INSERT" || entity.xref === undefined) return null;
      return session!.document.references.find((reference) => reference.block === entity.block)?.name ?? null;
    },
    blockAnchors: (name, source = "drawing") => {
      const block = blockFrom(name, source);
      return block === undefined ? null : { basePoint: block.basePoint, points: block.basePoints ?? [] };
    },
  };

  /**
   * 名前のブロック(図面のブロック表、またはライブラリの件)。ライブラリの件は、図面に取り込んだときの定義(図面にある入れ子は図面の定義、
   * レイヤーは図面の設定)で返す。仮表示と、置いたあとの形を合わせるため。図面に同じ名前があるのにライブラリから置くのは、定義し直すときだけ。
   */
  function blockFrom(name: string, source: BlockSource): CadBlock | undefined {
    const session = sources.getSession();
    if (source === "reference") {
      const pending = sources.getPendingReference?.() ?? null;
      return pending !== null && pending.name.toUpperCase() === name.trim().toUpperCase() ? pending.block : undefined;
    }
    if (source === "library") {
      const key = name.trim().toUpperCase();
      const entry = (sources.getLibrary?.() ?? []).find((item) => item.name.toUpperCase() === key);
      if (entry === undefined) return undefined;
      if (session === null) return entryTopBlock(entry);
      const mode = getBlock(session.document, entry.name) === undefined ? "useDrawing" : "redefine";
      try {
        const prepared = prepareLibraryImport(session.document, entry, mode);
        return typeof prepared === "string" ? entryTopBlock(entry) : prepared.target;
      } catch {
        return entryTopBlock(entry);
      }
    }
    return session === null ? undefined : getBlock(session.document, name);
  }
}
