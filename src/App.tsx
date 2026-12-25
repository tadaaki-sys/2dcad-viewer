import { downloadTextFile } from "./utils/download";
import { watchDesktopWindowClose } from "./utils/desktopApp";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Toolbar } from "./components/Toolbar";
import { LayerPanel } from "./components/LayerPanel";
import { PropertyPanel } from "./components/PropertyPanel";
import { MeasurementPanel } from "./components/MeasurementPanel";
import { StatusBar } from "./components/StatusBar";
import { StartScreen } from "./components/StartScreen";
import { TemplatePanel } from "./components/TemplatePanel";
import type { TemplateResult } from "./components/TemplatePanel";
import { useTemplates } from "./hooks/useTemplates";
import { builtinTemplateContent } from "./app/document/builtinTemplates";
import { buildTemplateFile, readTemplateFile } from "./io/project/templateFile";
import { BUILTIN_TEMPLATES, templateFileName, templateNameFromFile, templateSizeProblem } from "./core/template/templateRules";
import type { BuiltinTemplateId } from "./core/template/templateRules";
import { CommandLine } from "./components/CommandLine";
import { ResizablePanel } from "./components/ResizablePanel";
import { LoadingOverlay } from "./components/LoadingOverlay";
import { CadCanvas } from "./cad-view/CadCanvas";
import type { CadCanvasHandle } from "./cad-view/CadCanvas";
import { LayoutCanvas } from "./cad-view/LayoutCanvas";
import type { LayoutCanvasHandle } from "./cad-view/LayoutCanvas";
import { LayoutTabs } from "./components/LayoutTabs";
import { LayoutPanel } from "./components/LayoutPanel";
import { ViewportPanel } from "./components/ViewportPanel";
import {
  addViewport,
  copyLayout,
  createLayout,
  deleteLayout,
  deleteViewport,
  fitViewportToModel,
  renameLayout,
  setPageSetup,
  setViewportLayerHidden,
  setViewportLocked,
  setViewportScale,
  updateViewport,
} from "./app/document/layouts";
import { PerformanceOverlay } from "./components/PerformanceOverlay";
import { useRecentFiles } from "./hooks/useRecentFiles";
import { validateDxfFile } from "./io/dxf/validateDxfFile";
import { isDwgFileName } from "./io/dxf/dwgFormat";
import type { DxfLoadingStage, DxfWorkerRequest, DxfWorkerResponse } from "./io/dxf/dxfWorkerProtocol";
import type { CadEntity, CadLayer, CadLineType, CadModel, CadReference, DocumentInfo, Measurement, Point2D, PrintStyle } from "./types/cad";
import { buildLineTypeTable, createDashFactory } from "./core/style/lineTypes";
import { LayerManagerPanel } from "./components/LayerManagerPanel";
import { createLayer, deleteLayer, editLayer, moveToLayer, renameLayer, setLineTypeScale } from "./app/document/layering";
import type { LayerPatch } from "./app/document/layering";
import type { GripTarget, LayerPanelTab } from "./app/commands/types";
import { gripCountOf, gripsOf, MAX_GRIP_ENTITIES, MAX_GRIPS } from "./core/grip/grips";
import { gripKeyOf } from "./cad-view/renderer/gripRender";
import type { GripMark } from "./cad-view/renderer/gripRender";
import { addVertexAt, deleteVertexAt, moveGrip, setGeometryProperty, setParameterGrip, setPolylinesClosed } from "./app/document/gripEditing";
import { setStyleProperty } from "./app/document/propertyEditing";
import { setAttributeDefinition, setAttributeValues } from "./app/document/attributeEditing";
import type { AttributeDefinitionChange } from "./app/document/attributeEditing";
import { AttributeExportPanel } from "./components/AttributeExportPanel";
import { toCsv, toSheetRows } from "./app/document/attributeExport";
import type { EquipmentTable } from "./app/document/attributeExport";
import { setEquipmentList } from "./app/document/equipmentList";
import { buildXlsx } from "./io/xlsx/xlsxWriter";
import type { EquipmentListSettings } from "./types/cad";
import type { StyleProperty } from "./app/document/propertyEditing";
import type { GeometryField } from "./core/geometry/propertyGeometry";
import { withLockedLayers } from "./app/document/editability";
import { reorderEntities, textToFront } from "./app/document/reorder";
import { createGroup, editGroup, renameGroup, ungroup } from "./app/document/grouping";
import { addConstraint, addDimensionConstraint, constraintSummary, deleteConstraintById, deleteConstraints, drivingConstraintOf, drivingValueFromInput, drivingValueToInput, setDrivingValue } from "./app/document/constraints";
import { constraintMarksOf } from "./core/constraint/constraintMarks";
import { expandSelectionChange } from "./core/group/groups";
import type { SelectionChangeMode } from "./core/group/groups";
import { setLayerLocked } from "./app/document/layering";
import { GroupPanel } from "./components/GroupPanel";
import { MachinePanel } from "./components/MachinePanel";
import { ReferencePanel } from "./components/ReferencePanel";
import { attachReference, bindReference, bindReferencePart, detachReference, referenceRows, reloadReference, setXrefState } from "./app/document/references";
import type { ReferenceRow } from "./app/document/references";
import { referenceNameFor, sameReferenceIn } from "./core/reference/referenceRules";
import { loadReferenceInWorker } from "./utils/referenceLoader";
import type { CadGroup, CadLayout, CadParametricPartRule, CadParametricRule, CadViewport, PaperOrientation, PaperSize } from "./types/cad";
import { createDocument, documentFromCadModel, getBlock, getEntity, getLayout, hasEntity } from "./core/model";
import type { CadDocument } from "./core/model";
import {
  addBasePoint,
  blockUsage,
  createBlock,
  deleteBasePoint,
  deleteBlock,
  explodeInserts,
  insertBlock,
  makeIndependent,
  redefineBlockContents,
  renameBasePoint,
  renameBlock,
  setBlockCategory,
  takenBlockNames,
} from "./app/document/blocks";
import { insertLibraryBlock } from "./app/document/blockLibraryImport";
import { copyToClipboard, pasteClipboard } from "./app/document/clipboard";
import type { Clipboard } from "./app/document/clipboard";
import { entryFromDocument, findEntry, parseLibraryFile, serializeLibraryFile } from "./core/block/blockLibrary";
import { isHiddenInsert, isLockedXref } from "./core/block/blockGeometry";
import type { LibraryEntry } from "./core/block/blockLibrary";
import { BlockLibraryPanel } from "./components/BlockLibraryPanel";
import { useBlockLibrary } from "./hooks/useBlockLibrary";
import type { LibraryOutcome } from "./hooks/useBlockLibrary";
import type { InsertStyle } from "./app/document/blocks";
import { BlockPanel } from "./components/BlockPanel";
import type { BlockRow } from "./components/BlockPanel";
import { IN_BLOCK_EDITOR_MESSAGE } from "./app/commands/blockCommands";
import { describeHistoryOutcome, DOCUMENT_NOT_READY_MESSAGE, DocumentSession } from "./app/document/documentSession";
import type { DocumentChange, DocumentSessionState } from "./app/document/documentSession";
import { paperModelFor, renderModelFromDocument } from "./app/document/renderModel";
import {
  FIELD_LABELS,
  applyTypedValues,
  dynamicModeOf,
  formatDynamicValue,
  inputFieldsOf,
  nextField,
  parseCoordinateInput,
  parseFieldText,
  resolveDynamicPoint,
} from "./core/commands";
import type { ActiveCommand, DynamicField, DynamicMode, DynamicValues, SessionResult } from "./core/commands";
import { DynamicInput } from "./components/DynamicInput";
import type { SnapSettings } from "./core/snap/snapSettings";
import type { SnapToggleSetting, TrackingToggleSetting } from "./app/commands/builtinCommands";
import { loadSnapSettings, saveSnapSettings } from "./utils/snapSettingsStorage";
import { toggleTracking } from "./core/tracking/trackingSettings";
import type { TrackingSettings } from "./core/tracking/trackingSettings";
import { loadTrackingSettings, saveTrackingSettings } from "./utils/trackingSettingsStorage";
import { createAppCommands } from "./app/commands/builtinCommands";
import { defaultLayerName, resolveDrawTarget, resolveNamedLayerTarget } from "./app/drawing/drawTarget";
import { reorderSelection } from "./app/document/reorder";
import { createAppEditing } from "./app/document/appEditing";
import { createEditability } from "./app/document/editability";
import type { Editability, EditabilitySource } from "./app/document/editability";
import { copyEntities, deleteEntities, stretchEntities, transformEntities } from "./app/document/editing";
import { breakAt } from "./app/document/breaking";
import { cornerAt } from "./app/document/filleting";
import { reassociateDimension } from "./app/document/dimensioning";
import { editTextContent } from "./app/document/texting";
import { currentTextStyle, DEFAULT_TEXT_STYLE } from "./core/text/textStyle";
import { currentDimensionStyle, DEFAULT_DIMENSION_STYLE } from "./core/dimension/dimensionStyle";
import type { DimensionStyleTable } from "./core/dimension/dimensionStyle";
import { loadDimensionStyleTable, saveDimensionStyleTable } from "./utils/dimensionStyleStorage";
import { DimensionStylePanel } from "./components/DimensionStylePanel";
import type { TextStyleTable } from "./core/text/textStyle";
import { loadTextStyleTable, saveTextStyleTable } from "./utils/textStyleStorage";
import { TextInputPanel } from "./components/TextInputPanel";
import { TextStylePanel } from "./components/TextStylePanel";
import { offsetAt } from "./app/document/offsetting";
import { trimOrExtendAt } from "./app/document/trimming";
import type { EditOutcome } from "./app/document/editing";
import { NO_EDITING } from "./app/commands/types";
import { addEntitiesChangeSet } from "./core/history";
import type { AppRequest } from "./app/commands/builtinCommands";
import { isTypingTarget } from "./utils/dom";
import { summarizeSource } from "./io/dxf/source";
import { isLargeChange } from "./app/document/backupPolicy";
import type { BackupEntry, RecoverableSession } from "./app/document/backupPolicy";
import type { ProjectSourceInfo } from "./core/project/projectFormat";
import type { ProjectContent } from "./core/project/projectFormat";
import { PROJECT_FILE_EXTENSION } from "./core/project/projectFormat";
import { BackupController, discardSession, findRecoverableSessions, listBackupSessions, markSessionHandled, readBackup } from "./utils/backupController";
import type { BackupSnapshot } from "./utils/backupController";
import { buildProjectInWorker } from "./utils/projectBuilder";
import { canWriteFiles, downloadBytes, dxfFileNameFor, ensureWritePermission, fileHasBytes, isSameFile, pdfFileNameFromInfo, pickFileToOpen, pickSaveTarget, projectFileNameFor, writeVerified } from "./utils/projectFileAccess";
import { RecoveryDialog } from "./components/RecoveryDialog";
import { DxfExportDialog } from "./components/DxfExportDialog";
import { PdfExportDialog } from "./components/PdfExportDialog";
import type { PdfExportLayoutItem, PdfExportSelection } from "./components/PdfExportDialog";
import { PrintStylePanel } from "./components/PrintStylePanel";
import { ProjectInfoDialog } from "./components/ProjectInfoDialog";
import { RevisionDialog } from "./components/RevisionDialog";
import { RevisionTableSection } from "./components/RevisionTableSection";
import { addRevision, deleteRevision, moveRevision, moveRevisionTable, placeRevisionTable, removeRevisionTable, revisionDefaults, setRevisionTableScale, updateRevision } from "./app/document/revisions";
import type { RevisionPatch } from "./app/document/revisions";
import { TitleBlockSection } from "./components/TitleBlockSection";
import type { ManualTag, TitleBlockChoice } from "./components/TitleBlockSection";
import { moveTitleBlock, placeTitleBlock, removeTitleBlock, setLayoutFrame, setProjectInfo, setSheetInfo, setTitleBlockScale, setTitleBlockValue } from "./app/document/titleBlocks";
import type { ProjectInfoPatch } from "./app/document/titleBlocks";
import { placeMachine } from "./app/document/machine";
import { alignMachine, findMachine, machineInfos, projectionGuides, setMachineViewsVisible } from "./app/document/machineViews";
import { addBlockParameter, placeStandardConveyor, removeBlockParameter, setInsertParameters, setParameterRange } from "./app/document/parametric";
import { RULE_LABELS, sameRules } from "./core/block/parametric";
import { STANDARD_TITLE_BLOCK_NAME } from "./core/layout/paperContent";
import { isLinkedTag, todayText } from "./core/project/projectInfo";
import { attributeDefinitionsOf } from "./core/block/blockAttributes";
import { createPrintStyle, deletePrintStyle, importPrintStyles, renamePrintStyle, setLayoutPrintStyle, setPrintStyleLayerRule, updatePrintStyle } from "./app/document/printStyles";
import type { PrintStylePatch } from "./app/document/printStyles";
import { allPrintStyles, DEFAULT_PRINT_STYLE_NAME, printStyleOrDefault } from "./core/print/printStyle";
import { layoutSheet, modelSheet } from "./io/pdf/plotDocument";
import type { ModelPlotSettings } from "./io/pdf/plotDocument";
import { readPrintStylesFromProject } from "./io/project/printStyleImport";
import { plotPdfInWorker } from "./utils/pdfExporter";
import { dxfVersionOf, precheckDxfExport } from "./io/dxf/export/dxfExportPrecheck";
import type { DxfExportPrecheck } from "./io/dxf/export/dxfExportPrecheck";
import type { DxfExportVersion } from "./io/dxf/export/dxfTemplate";
import { exportDxfInWorker } from "./utils/dxfExporter";
import { xrefExportWarnings } from "./io/dxf/export/dxfXrefs";
import { parametricExportWarnings } from "./io/dxf/export/dxfParametric";
import { machineExportWarnings } from "./io/dxf/export/dxfMachines";
import type { XrefExportChoices } from "./io/dxf/export/dxfXrefs";
import type { DxfSource, SourceSummary } from "./io/dxf/source";
import { DiffPanel } from "./components/DiffPanel";
import { DIFF_KINDS } from "./core/diff/drawingDiff";
import type { DiffItem, DiffKind, DrawingDiff } from "./core/diff/drawingDiff";
import { diffMarksOf } from "./core/diff/diffMarks";
import { diffItemBounds, diffSummary } from "./app/document/drawingDiff";
import { clearCompareWorker, compareInWorker } from "./utils/compareLoader";
import type { DevDiffSnapshot } from "./devHooks";
import "./App.css";

const DXF_ERROR_MESSAGE =
  "DXFの解析に失敗しました。\n\n考えられる原因：\n・ASCII DXFではない\n・ファイルが破損している\n・未対応形式";

const DWG_ERROR_MESSAGE =
  "DWGの読み込みに失敗しました。\n\n考えられる原因：\n・ファイルが破損している\n・パスワード保護されている\n・未対応のDWGバージョン/内容\n\n対処：AutoCADで「名前を付けて保存」から、DXFまたは旧形式のDWGとして保存し直してお試しください。";

function loadErrorMessageFor(file: File): string {
  return isDwgFileName(file.name) ? DWG_ERROR_MESSAGE : DXF_ERROR_MESSAGE;
}

/** Ctrl+Z(元に戻す)、Ctrl+YまたはCtrl+Shift+Z(やり直し)。該当しなければ null */
function historyShortcutOf(event: KeyboardEvent): "undo" | "redo" | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  if (key === "y" && !event.shiftKey) return "redo";
  return null;
}

/** Ctrl+C(COPYCLIP)・Ctrl+Shift+C(COPYBASE)・Ctrl+X(CUTCLIP)・Ctrl+V(PASTECLIP)(Phase 20c)。該当しなければ null */
function clipboardShortcutOf(event: KeyboardEvent): string | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (key === "c") return event.shiftKey ? "COPYBASE" : "COPYCLIP";
  if (event.shiftKey) return null;
  if (key === "x") return "CUTCLIP";
  if (key === "v") return "PASTECLIP";
  return null;
}

const NO_HISTORY_STATE: DocumentSessionState = { canUndo: false, canRedo: false, isDirty: false };

const EMPTY_DYNAMIC_VALUES: DynamicValues = {};

/** Snap の設定の切り替えを、コマンドラインに表示するときの名前 */
const SNAP_SETTING_LABELS: Record<SnapToggleSetting, string> = {
  objectSnap: "OSNAP(図形への吸着)",
  gridSnap: "SNAP(格子点への吸着)",
  gridDisplay: "GRID(格子点の表示)",
};

/** F3=OSNAP、F7=GRID、F9=SNAP(AutoCAD と同じ) */
const SNAP_FUNCTION_KEYS: Record<string, SnapToggleSetting> = { F3: "objectSnap", F7: "gridDisplay", F9: "gridSnap" };

/** F8=ORTHO、F10=POLAR、F11=OTRACK(AutoCAD と同じ。F11 は、ブラウザの全画面の切り替えと重なる環境がある) */
const TRACKING_FUNCTION_KEYS: Record<string, TrackingToggleSetting> = { F8: "ortho", F10: "polar", F11: "objectTracking" };

/**
 * 取り込んだ図形の分類(元データ)を、編集可否の判断に使う形に直す(io/ の分類を、app/ の層へ渡す橋渡し)。
 * importedIds = 取り込んだときの図形の ID の並び(分類の添字の順)。
 * 元データが無い、または元データとの対応づけに失敗した図面は、null(取り込んだ図形は、編集できない)。
 */
function editabilitySourceOf(importedIds: readonly string[] | null, source: DxfSource | null): EditabilitySource | null {
  if (importedIds === null || source === null || source.recordOfParserEntity === null || source.classification === null) return null;
  return {
    importedIndexById: new Map(importedIds.map((id, index) => [id, index])),
    nested: source.origin.nested,
    parserIndex: source.origin.parserIndex,
  };
}

/** 白紙の図面(NEW)の名前 */
const NEW_DRAWING_NAME = "新規図面";

/** プロジェクトファイルの名前か(開けなかったときの、メッセージの出し分け) */
const isProjectFileName = (name: string): boolean => name.toLowerCase().endsWith(".cadproj");

/** 読み込む図面: ファイル(handle = 上書き保存のための扱い。プロジェクトファイルを選ぶ画面から開いたときだけ)か、自動バックアップ */
type LoadInput =
  | { kind: "file"; file: File; handle: FileSystemFileHandle | null }
  | { kind: "backup"; bytes: Uint8Array; source: Uint8Array | null; title: string; fromSessionId: string };

/** コマンドラインに残すメッセージの最大行数 */
const COMMAND_LOG_LIMIT = 100;
/** 印刷スタイルを取り込むファイルの大きさの上限(スタイルだけを読むが、ファイルは全体を読むため) */
const MAX_PRINT_STYLE_SOURCE_BYTES = 512 * 1024 * 1024;

type LoadingProgress = {
  stage: DxfLoadingStage;
  entityCount: number | null;
};

export default function App() {
  const [fileInfo, setFileInfo] = useState<DocumentInfo | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isMeasurementMode, setIsMeasurementMode] = useState(false);
  const [layers, setLayers] = useState<CadLayer[]>([]);
  // グリップのクリックで始まる GRIPEDIT が、動かすグリップ(コマンドが始まるときに、1回だけ取り出す)と、動かしている最中のグリップ(赤く描く)
  const pendingGripRef = useRef<GripTarget | null>(null);
  const [hotGrip, setHotGrip] = useState<GripMark | null>(null);
  // グループ単位の選択(PICKSTYLE。Phase 19)。初期はオン。選択の変更のたびに読むので、参照にも写す
  const [pickStyle, setPickStyle] = useState(true);
  const pickStyleRef = useRef(true);
  // グループの一覧のパネル(GROUPS)と、画面が読むグループ表(ドキュメントから写す)
  const [showGroups, setShowGroups] = useState(false);
  // 機械(Phase 28b): 一覧のパネル・投影基準線(表示専用の補助線)の表示
  const [showMachines, setShowMachines] = useState(false);
  const [machineGuides, setMachineGuides] = useState(false);
  const [groups, setGroups] = useState<readonly CadGroup[]>([]);
  // レイアウト(Phase 24)。表示中のレイアウト(null = モデルのタブ)・選んでいるビューポート・レイアウトの一覧のパネル
  const [layouts, setLayouts] = useState<readonly CadLayout[]>([]);
  // 印刷スタイル(Phase 25)。画面が読む表(ドキュメントから写す)・印刷スタイルの画面・PDF の書き出しの画面
  const [printStyles, setPrintStyles] = useState<readonly PrintStyle[]>([]);
  const [showPrintStyles, setShowPrintStyles] = useState(false);
  // 案件情報の画面(PROJINFO。Phase 26)
  const [showProjectInfo, setShowProjectInfo] = useState(false);
  // 改訂の画面(REVISION。Phase 32)
  const [showRevisions, setShowRevisions] = useState(false);
  // 図面差分(DIFF。Phase 33)。base = 比べた時点の図面(図面が変わると、印を消して、比べ直しを促す)
  const [diffView, setDiffView] = useState<{ fileName: string; fileKind: string; diff: DrawingDiff; base: CadDocument } | null>(null);
  const [diffKinds, setDiffKinds] = useState<ReadonlySet<DiffKind>>(() => new Set(DIFF_KINDS));
  /** 拘束の記号を出すか(Phase 34。CONSTRAINTBAR で切り替える表示の設定。保存しない) */
  const [showConstraintMarks, setShowConstraintMarks] = useState(true);
  /** 食い違う拘束の番号(Phase 37。断ったときに赤く強調し、次に図面が変わるか Esc で消す) */
  const [constraintConflict, setConstraintConflict] = useState<ReadonlySet<string> | null>(null);
  const constraintConflictRef = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    constraintConflictRef.current = constraintConflict;
  }, [constraintConflict]);
  const showConstraintMarksRef = useRef(true);
  const [diffBusy, setDiffBusy] = useState(false);
  const diffBusyRef = useRef(false);
  /** 図面差分を閉じた(または図面を替えた)回数。比べている間に閉じたら、届いた結果は出さない */
  const diffGenerationRef = useRef(0);
  const runDiffRef = useRef<((file: File | null) => void) | null>(null);
  const devDiffRef = useRef<DevDiffSnapshot | null>(null);
  const [printStyleNotice, setPrintStyleNotice] = useState<string | null>(null);
  const [pdfExport, setPdfExport] = useState<{ layouts: PdfExportLayoutItem[]; activeLayout: string | null; printStyleNames: string[] } | null>(null);
  // モデルのタブの印刷の設定・ビューポートの枠(前回の値。図面には保存しない)
  const [modelPlot, setModelPlot] = useState<ModelPlotSettings>({ paper: "A3", orientation: "landscape", scale: "fit", style: DEFAULT_PRINT_STYLE_NAME });
  const [pdfFrames, setPdfFrames] = useState(false);
  // 書き出しの画面を開いたときの図面(画面の一覧と、書き出す図面を同じにする。違えば書き出さない)
  const pdfExportSessionRef = useRef<DocumentSession | null>(null);
  const [activeLayoutName, setActiveLayoutName] = useState<string | null>(null);
  const [selectedViewportId, setSelectedViewportId] = useState<string | null>(null);
  const [showLayoutPanel, setShowLayoutPanel] = useState(false);
  const layoutCanvasRef = useRef<LayoutCanvasHandle>(null);
  // 表示中のレイアウトが無くなった(削除・Undo)ときは、モデルのタブを表示する。選んでいたビューポートが無くなったときは、選んでいないことにする
  const activeLayout = useMemo(() => (activeLayoutName === null ? null : (layouts.find((layout) => layout.name === activeLayoutName) ?? null)), [layouts, activeLayoutName]);
  // 表示中のレイアウトが無くなったら(削除・Undo・別の図面)、モデルのタブに戻す(名前を残すと、同じ名前のレイアウトができたとき、ひとりでにそのタブに移るため)
  if (activeLayoutName !== null && activeLayout === null) setActiveLayoutName(null);
  const shownViewportId = activeLayout !== null && activeLayout.viewports.some((viewport) => viewport.id === selectedViewportId) ? selectedViewportId : null;
  // ブロックの一覧のパネル(BLOCKS)と、画面が読むブロック表(ドキュメントから写す。Phase 20)
  const [showBlocks, setShowBlocks] = useState(false);
  // 外部参照の一覧のパネル(Phase 23)
  const [showReferences, setShowReferences] = useState(false);
  // ブロックの参照の数を数える図面(元の図面。ブロック編集の間も、元の図面のまま)
  const [blockTableDocument, setBlockTableDocument] = useState<CadDocument | null>(null);
  // ブロック編集(BEDIT)。編集の間は、定義の中身だけの別のドキュメント(edit)を、いまの図面として扱い、元の図面(main)と、その編集可否の判断を預かる
  // rules = 部品の伸び縮みのきまり(BRULE。Phase 27b)の作業コピー(図形の ID → きまり)。rulesChanged なら、保存のときに定義へ反映する
  const blockEditRef = useRef<{
    name: string;
    main: DocumentSession;
    mainEditability: Editability;
    unsubscribe: () => void;
    rules: Record<string, CadParametricPartRule>;
    /** 編集を始めたときのきまり(作業コピーが、これと意味として違うときだけ、保存で定義へ反映する) */
    originalRules: Readonly<Record<string, CadParametricPartRule>>;
    rulesChanged: boolean;
  } | null>(null);
  const [blockEditName, setBlockEditName] = useState<string | null>(null);
  // 図面の線種表と、全体の線種尺度(新しい図形の破線を作る・レイヤー管理パネルに見せる)。図面のドキュメントから写す
  const [lineStyle, setLineStyle] = useState<{ lineTypes: readonly CadLineType[]; ltScale: number }>(() => ({ lineTypes: buildLineTypeTable(undefined), ltScale: 1 }));
  const dashes = useMemo(() => createDashFactory(lineStyle.lineTypes, lineStyle.ltScale), [lineStyle]);
  // レイヤーの管理パネル(LAYER・LINETYPE・LINEWEIGHT)
  const [layerPanelTab, setLayerPanelTab] = useState<LayerPanelTab | null>(null);
  // 画面の layers(表示用)が、いまのドキュメントのどのレイヤー表の写しか(変わったときだけ、画面の側を更新する)
  const documentLayersRef = useRef<readonly CadLayer[] | null>(null);
  // 表示中のレイヤー(TRIM・EXTEND で、非表示のレイヤーの図形を、対象にも境界にもしないため)
  const visibleLayerNames = useMemo(() => new Set(layers.filter((layer) => layer.visible).map((layer) => layer.name)), [layers]);
  // 図面のクリックの、図形を指す許容距離(図面上の長さ。クリックのたびに、画面の拡大率から受け取る)
  const pickToleranceRef = useRef(1);
  // コマンドが、クリックの位置の図形を探すときに使う(表示中のレイヤー)。最新の値を、再描画なしで読めるように入れ物に入れる
  const visibleLayerNamesRef = useRef<ReadonlySet<string>>(visibleLayerNames);
  useLayoutEffect(() => {
    visibleLayerNamesRef.current = visibleLayerNames;
  });
  const [cadModel, setCadModel] = useState<CadModel | null>(null);
  const [cursorWorld, setCursorWorld] = useState<Point2D | null>(null);
  const [selectedEntityIds, setSelectedEntityIds] = useState<ReadonlySet<string>>(new Set());
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const [selectedMeasurementId, setSelectedMeasurementId] = useState<string | null>(null);
  const [parseTimeMs, setParseTimeMs] = useState<number | null>(null);
  // 開いている図面のドキュメントと変更の履歴(Undo/Redo)。元データの準備(sourceメッセージ)が終わってから作る。
  // 図面を閉じる・開き直すときに解放する(履歴も一緒に捨てる)
  const documentSessionRef = useRef<DocumentSession | null>(null);
  // 開いた図面ごとの番号。画面は、番号が変わったときだけ全体表示する(編集・Undoでは表示位置を動かさない)
  const [drawingKey, setDrawingKey] = useState(0);
  const sourceRef = useRef<DxfSource | null>(null);
  const [sourceSummary, setSourceSummary] = useState<SourceSummary | null>(null);
  const cadCanvasRef = useRef<CadCanvasHandle>(null);
  const { recentFiles, addRecentFile } = useRecentFiles();
  // ブロックライブラリ(Phase 20b)。図面とは別に、このブラウザに保存する。コマンド(INSERT・LIBINSERT)は、関数で最新の一覧を読む
  const blockLibrary = useBlockLibrary();
  // テンプレート(Phase 28c)。ユーザーテンプレートは、このブラウザに保存する(図面とは別のデータ)
  const templates = useTemplates();
  const [showTemplates, setShowTemplates] = useState(false);
  const libraryEntriesRef = useRef<readonly LibraryEntry[]>([]);
  // クリップボード(Phase 20c)。このタブの中だけ。図面を開き直しても残る(別の図面に貼り付けられる)
  const clipboardRef = useRef<Clipboard | null>(null);
  useEffect(() => {
    libraryEntriesRef.current = blockLibrary.entries;
  }, [blockLibrary.entries]);
  const [showLibrary, setShowLibrary] = useState(false);
  // 設備一覧(EQUIPLIST・ATTEXT。Phase 20d・31)のパネル
  const [showAttributeExport, setShowAttributeExport] = useState(false);

  const selectedEntities = useMemo(
    () => cadModel?.entities.filter((entity) => selectedEntityIds.has(entity.id)) ?? [],
    [cadModel, selectedEntityIds],
  );

  const [loadingProgress, setLoadingProgress] = useState<LoadingProgress | null>(null);
  const [loadStartedAt, setLoadStartedAt] = useState<number | null>(null);
  const workerRef = useRef<Worker | null>(null);

  const [leftWidth, setLeftWidth] = useState(200);
  const [rightWidth, setRightWidth] = useState(240);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);

  const openFileInputRef = useRef<HTMLInputElement>(null);
  // 外部参照(Phase 23): 読み込んで、まだ置いていない外部参照。読み込み中か。読み込みを始める関数(依頼の実行より後で作る)
  const loadReferenceFileRef = useRef<((file: File, reload?: { name: string; expected: CadReference | undefined }) => void) | null>(null);
  const pendingReferenceRef = useRef<CadReference | null>(null);
  const referenceLoadingRef = useRef(false);
  // 読み込みが終わってから、置く位置を聞くコマンドを始めるため(applyCommandResult は、依頼の実行より後で作る)
  const applyCommandResultRef = useRef<((result: SessionResult<AppRequest>, echo?: string) => void) | null>(null);

  const isDocumentOpen = fileInfo !== null;

  // コマンド(ツールバー・ショートカット・コマンドライン・図面のクリックは、すべてこの1つの入口から動く)
  // 初期のコンテキストは「描けない」。実際の状態は、下のeffectがすぐに設定する(コマンドを動かせるのは、その後)
  const [commands] = useState(() =>
    createAppCommands({
      isDocumentOpen,
      drawTarget: { ok: false, reason: DOCUMENT_NOT_READY_MESSAGE },
      editing: NO_EDITING,
      textStyle: DEFAULT_TEXT_STYLE,
      dimensionStyle: DEFAULT_DIMENSION_STYLE,
      layerTarget: () => ({ ok: false, reason: DOCUMENT_NOT_READY_MESSAGE }),
      ltScale: 1,
      allocateEntityId: () => {
        throw new Error("図面の準備ができていません");
      },
    }),
  );
  // 編集してよい図形の判断(取り込んだ図形の分類。元データが届いたときに作る)と、いまの選択(コマンドが、始まる時点の最新を読めるように)
  const editabilityRef = useRef<Editability>(createEditability(null));
  // 描画(グリップ・プロパティ欄)が読む、編集可否の判断。参照(ref)と同じものを、状態にも持つ
  const [editabilityState, setEditabilityState] = useState<Editability>(() => createEditability(null));
  const selectedIdsRef = useRef<ReadonlySet<string>>(new Set());
  useLayoutEffect(() => {
    selectedIdsRef.current = selectedEntityIds;
  });
  const commandSession = commands.session;
  // 新しい図形を描くレイヤー(現在のレイヤー)。図面を開くたびに、初期値(レイヤー0など)に戻す
  const [currentLayerName, setCurrentLayerName] = useState<string | null>(null);
  // 画面に見せる・削除の判断に使う、現在のレイヤー。なくなったとき(作成を Undo したなど)は、初期値(レイヤー0など)にする(ラジオが、どれも選ばれない状態にしない)
  const activeLayerName = useMemo(
    () => (currentLayerName !== null && layers.some((layer) => layer.name === currentLayerName) ? currentLayerName : defaultLayerName(layers)),
    [layers, currentLayerName],
  );
  // ドキュメントと履歴の準備(元データの読み込み)が終わっていて、編集できるか
  const [isDocumentEditable, setIsDocumentEditable] = useState(false);
  // 元に戻す・やり直しができるか、未保存の変更があるか(ボタンの有効・無効と、未保存の表示・確認に使う)
  const [sessionState, setSessionState] = useState<DocumentSessionState>(NO_HISTORY_STATE);
  // コマンドの状態が変わるたびに増える番号(ゴム紐を作り直すきっかけ)
  const [commandRevision, setCommandRevision] = useState(0);
  // Snap の設定(OSNAP・SNAP・GRID と、種類ごとのオン・オフ、格子の間隔)。このブラウザに保存する
  const [snapSettings, setSnapSettings] = useState<SnapSettings>(loadSnapSettings);
  useEffect(() => {
    saveSnapSettings(snapSettings);
  }, [snapSettings]);
  // トラッキングの設定(ORTHO・POLAR・OTRACK、角度の刻み、間隔)。同じく、このブラウザに保存する
  const [trackingSettings, setTrackingSettings] = useState<TrackingSettings>(loadTrackingSettings);
  useEffect(() => {
    saveTrackingSettings(trackingSettings);
  }, [trackingSettings]);
  // 文字スタイルの一覧と、現在のスタイル(TEXT・MTEXT で描く文字の見た目)。同じく、このブラウザに保存する。TEXTSTYLE で、管理パネルを開く
  const [textStyles, setTextStyles] = useState<TextStyleTable>(loadTextStyleTable);
  useEffect(() => {
    saveTextStyleTable(textStyles);
  }, [textStyles]);
  const [showTextStyles, setShowTextStyles] = useState(false);
  // 寸法スタイルの一覧と、現在のスタイル(寸法を描くときの見た目)。同じく、このブラウザに保存する。DIMSTYLE で、管理パネルを開く
  const [dimensionStyles, setDimensionStyles] = useState<DimensionStyleTable>(loadDimensionStyleTable);
  useEffect(() => {
    saveDimensionStyleTable(dimensionStyles);
  }, [dimensionStyles]);
  const [showDimensionStyles, setShowDimensionStyles] = useState(false);
  // 保存と自動バックアップ(Phase 21)が読む、最新のスタイル(コールバックを作り直さずに読めるように、参照にも写す)
  const textStylesRef = useRef(textStyles);
  const dimensionStylesRef = useRef(dimensionStyles);
  // スタイルを変えた回数(スタイルもプロジェクトに保存するので、変えたら未保存にする。保存の間に変えたかを、保存の後で確かめる)
  const styleRevisionRef = useRef(0);
  useLayoutEffect(() => {
    textStylesRef.current = textStyles;
    dimensionStylesRef.current = dimensionStyles;
  });
  // 取り込んだ元の DXF(DXF・DWG から開いた図面だけ)。プロジェクトに埋め込む(Phase 21)
  const importRef = useRef<{ info: ProjectSourceInfo; bytes: Uint8Array } | null>(null);
  // いま開いているプロジェクトファイル(上書き保存の先)。handle が null なら、上書きできない(名前を付けて保存になる)。
  // DXF・DWG から開いた図面・新規図面・バックアップから復元した図面は null(元の DXF を上書きしない)
  const projectFileRef = useRef<{ handle: FileSystemFileHandle | null; name: string } | null>(null);
  const savingRef = useRef(false);
  // 開いた DXF・DWG のファイル(ファイルを選ぶ画面から開いたときだけ)。DXF の書き出しで、元のファイルへの上書きを断るため(Phase 22)
  const sourceFileHandleRef = useRef<FileSystemFileHandle | null>(null);
  const exportingRef = useRef(false);
  // DXF の書き出しの画面(DXFOUT。Phase 22)。開いたときの図面の状態で、注意を決める
  const [dxfExport, setDxfExport] = useState<{
    initialVersion: DxfExportVersion;
    precheck: (version: DxfExportVersion) => DxfExportPrecheck;
    references: ReadonlyArray<{ name: string; fileName: string; fromDwg: boolean }>;
    xrefWarnings: (choices: XrefExportChoices) => string[];
    layoutCount: number;
  } | null>(null);
  // 自動バックアップからの復元のダイアログ(startup = 起動時に尋ねる、list = RECOVER)
  const [recovery, setRecovery] = useState<{ mode: "startup" | "list"; sessions: RecoverableSession[] } | null>(null);
  /** バックアップする図面の、いまの状態。ブロック編集の間は、元の図面(編集中の定義の中身は、まだ図面に入っていない) */
  const backupSnapshot = useCallback((): BackupSnapshot | null => {
    const editing = blockEditRef.current;
    const session = editing?.main ?? documentSessionRef.current;
    if (session === null) return null;
    const content: ProjectContent = {
      document: session.document,
      styles: { text: textStylesRef.current, dimension: dimensionStylesRef.current },
      source: importRef.current?.info ?? null,
      savedAt: new Date().toISOString(),
    };
    const isDirty = session.isDirty || (editing !== null && (documentSessionRef.current?.isDirty ?? false));
    return { content, sourceBytes: importRef.current?.bytes ?? null, stateToken: `${session.saveToken}:${styleRevisionRef.current}`, isDirty };
  }, []);
  /** 文字・寸法スタイルを、利用者が変えた。開いている図面を未保存にする(ブロック編集の間は、元の図面) */
  const noteStyleEdit = useCallback(() => {
    styleRevisionRef.current++;
    (blockEditRef.current?.main ?? documentSessionRef.current)?.markUnsaved();
  }, []);
  const handleTextStylesChange = useCallback(
    (table: TextStyleTable) => {
      setTextStyles(table);
      noteStyleEdit();
    },
    [noteStyleEdit],
  );
  const handleDimensionStylesChange = useCallback(
    (table: DimensionStyleTable) => {
      setDimensionStyles(table);
      noteStyleEdit();
    },
    [noteStyleEdit],
  );
  const [backup] = useState(() => new BackupController());
  useEffect(() => {
    commands.setContext({
      isDocumentOpen,
      drawTarget:
        loadingProgress !== null
          ? { ok: false, reason: "図面を読み込み中です。完了してからお試しください" }
          : isDocumentEditable
            ? resolveDrawTarget(layers, currentLayerName, dashes)
            : { ok: false, reason: DOCUMENT_NOT_READY_MESSAGE },
      editing: createAppEditing({
        ready: isDocumentEditable && loadingProgress === null,
        getSession: () => documentSessionRef.current,
        getEditability: () => withLockedLayers(editabilityRef.current, () => documentSessionRef.current?.document ?? null),
        getSelection: () => selectedIdsRef.current,
        getVisibleLayerNames: () => visibleLayerNamesRef.current,
        getPickTolerance: () => pickToleranceRef.current,
        takePendingGrip: () => {
          const grip = pendingGripRef.current;
          pendingGripRef.current = null;
          return grip;
        },
        getLibrary: () => libraryEntriesRef.current,
        getClipboard: () => clipboardRef.current,
        getPendingReference: () => pendingReferenceRef.current,
        getPartRules: () => {
          const state = blockEditRef.current;
          const parametric = state === null ? undefined : getBlock(state.main.document, state.name)?.parametric;
          if (state === null || parametric === undefined) return null;
          return { axes: [...new Set(parametric.parameters.map((parameter) => parameter.axis))], rules: state.rules };
        },
      }),
      allocateEntityId: () => {
        const session = documentSessionRef.current;
        if (session === null) throw new Error("図面の準備ができていません");
        return session.allocateEntityId();
      },
      textStyle: currentTextStyle(textStyles),
      dimensionStyle: currentDimensionStyle(dimensionStyles),
      layerTarget: (name) => resolveNamedLayerTarget(layers, name, dashes),
      ltScale: lineStyle.ltScale,
      blockEditing: blockEditName,
      layout: activeLayout === null ? null : { layout: activeLayout, selectedViewportId: shownViewportId },
      layoutNames: layouts.map((layout) => layout.name),
    });
  }, [commands, isDocumentOpen, isDocumentEditable, layers, currentLayerName, loadingProgress, textStyles, dimensionStyles, dashes, lineStyle.ltScale, blockEditName, activeLayout, shownViewportId, layouts]);
  const [commandLog, setCommandLog] = useState<string[]>([]);
  useLayoutEffect(() => {
    backup.connect(backupSnapshot, (message) => setCommandLog((prev) => [...prev, message].slice(-COMMAND_LOG_LIMIT)));
  }, [backup, backupSnapshot]);
  const [activeCommand, setActiveCommand] = useState<ActiveCommand | null>(null);
  // グリップ(選択した、編集できる図形のつかむ点)。コマンド・測定・読み込みの最中は出さない。選択が多すぎる・グリップが多すぎるときも出さない
  // ロックされたレイヤー(Phase 19)。図形を選べず、編集できない(グリップ・プロパティの編集欄にも出さない)
  const lockedLayerNames = useMemo(() => new Set(layers.filter((layer) => layer.locked === true).map((layer) => layer.name)), [layers]);
  // レイヤーをロックしたら、そのレイヤーの図形を、選択から外す(ロックした図形は選べない、という決まりを、選んであった図形にも当てる)
  useEffect(() => {
    if (lockedLayerNames.size === 0) return;
    const session = documentSessionRef.current;
    if (session === null) return;
    const document = session.document;
    setSelectedEntityIds((previous) => {
      if (previous.size === 0) return previous;
      const kept = new Set<string>();
      for (const id of previous) {
        const index = document.indexById.get(id);
        if (index === undefined || !lockedLayerNames.has(document.entities[index].layer)) kept.add(id);
      }
      return kept.size === previous.size ? previous : kept;
    });
  }, [lockedLayerNames]);
  // 選択を待つ段階が、グループ単位に広げない段階(GROUPEDIT で図形を選ぶとき)か。選択の変更の処理(handleSelectionChange)が見る
  const individualSelectionRef = useRef(false);
  useEffect(() => {
    individualSelectionRef.current = activeCommand?.individualSelection === true;
  }, [activeCommand]);
  const gripMarks = useMemo((): GripMark[] => {
    if (!isDocumentEditable || loadingProgress !== null || activeCommand !== null || isMeasurementMode || selectedEntities.length === 0) return [];
    const editable = selectedEntities.filter((entity) => editabilityState.isEditable(entity.id) && !lockedLayerNames.has(entity.layer));
    if (editable.length === 0 || editable.length > MAX_GRIP_ENTITIES) return [];
    let total = 0;
    for (const entity of editable) total += gripCountOf(entity);
    if (total > MAX_GRIPS) return [];
    return editable.flatMap((entity) => gripsOf(entity).map((grip) => ({ key: gripKeyOf(entity.id, grip.index), entityId: entity.id, index: grip.index, kind: grip.kind, point: grip.point })));
  }, [isDocumentEditable, loadingProgress, activeCommand, isMeasurementMode, selectedEntities, editabilityState, lockedLayerNames]);
  const commandInputRef = useRef<HTMLInputElement>(null);

  // ダイナミック入力(カーソル付近の X・Y・長さ・角度の表示と、数値の入力)。
  // 入力はコマンドラインで受け、Tab で確定した値(locked)と、いま入力している項目(field)をここで持つ。
  // 値は、コマンドの状態が進む(revision が変わる)たびに捨てる。点の指示・キーワード・コマンドの終了のあと、古い値が残らないように
  const [cursorScreen, setCursorScreen] = useState<Point2D | null>(null);
  const [commandText, setCommandText] = useState("");
  const [dynamicState, setDynamicState] = useState<{ revision: number; locked: DynamicValues; field: DynamicField }>({
    revision: -1,
    locked: {},
    field: "x",
  });
  // 打っている途中の値が変わったときに増える(ゴム紐を作り直すきっかけ)
  const [dynamicTick, setDynamicTick] = useState(0);
  const dynamicMode = dynamicModeOf(activeCommand);
  const dynamicFields = dynamicMode === null ? [] : inputFieldsOf(dynamicMode);
  const dynamicIsCurrent = dynamicState.revision === commandRevision && dynamicFields.includes(dynamicState.field);
  const dynamicLocked: DynamicValues = dynamicIsCurrent ? dynamicState.locked : EMPTY_DYNAMIC_VALUES;
  const dynamicField: DynamicField = dynamicIsCurrent ? dynamicState.field : (dynamicFields[0] ?? "x");
  // 描画・キー操作のコールバックから、最新の値を読むための入れ物(コールバックを作り直さずに済む)
  const dynamicRef = useRef({
    mode: null as DynamicMode | null,
    base: null as Point2D | null,
    locked: EMPTY_DYNAMIC_VALUES,
    field: "x" as DynamicField,
    text: "",
    cursor: null as Point2D | null,
    revision: 0,
  });
  // 描画後すぐ(子の effect より前)に最新の値へ更新する。子(CadCanvas)がゴム紐を作り直すとき、古い値を読まないように
  useLayoutEffect(() => {
    dynamicRef.current = {
      mode: dynamicMode,
      base: activeCommand?.basePoint ?? null,
      locked: dynamicLocked,
      field: dynamicField,
      text: commandText,
      cursor: cursorWorld,
      revision: commandRevision,
    };
  });
  const canvasAreaRef = useRef<HTMLDivElement>(null);
  const [canvasAreaSize, setCanvasAreaSize] = useState<{ width: number; height: number } | null>(null);

  const terminateWorker = useCallback(() => {
    workerRef.current?.terminate();
    workerRef.current = null;
  }, []);

  /** 図面(ドキュメント)が変わった(変更・Undo・Redo)ので、表示用のモデルを作り直して画面へ反映する */
  const handleDocumentChange = useCallback((change: DocumentChange) => {
    // ブロック編集の間は、元の図面の未保存の変更も、未保存として扱う(ページを閉じる前の確認が、元の図面の変更を見落とさないように)
    const editing = blockEditRef.current;
    const state = editing === null ? change.state : { ...change.state, isDirty: change.state.isDirty || editing.main.isDirty };
    setSessionState(state);
    backup.noteDirty(state.isDirty);
    // 大きな変更(1000 図形以上)の前の状態を、自動バックアップに残す(Phase 21)。ブロック編集の中の変更は、元の図面ではないので除く
    if (change.kind === "apply" && editing === null && isLargeChange(change.changeCount)) {
      const before = backupSnapshot();
      if (before !== null) void backup.backup("largeChange", { content: { ...before.content, document: change.previous } });
    }
    // 履歴の破棄・保存済みの記録では、図面は変わらない(状態だけが変わる)
    if (change.kind === "reset" || change.kind === "saved") return;
    // 図面が変わったら、食い違う拘束の強調を消す(Phase 37)
    if (change.kind !== "view") setConstraintConflict(null);
    // レイヤー表(作成・変更・削除・表示の切り替え)が変わったときだけ、画面のレイヤー一覧と線種尺度を更新する
    if (change.document.layers !== documentLayersRef.current) {
      documentLayersRef.current = change.document.layers;
      setLayers(change.document.layers.slice());
    }
    setLineStyle((previous) => (previous.ltScale === change.document.ltScale ? previous : { lineTypes: change.document.lineTypes, ltScale: change.document.ltScale }));
    setGroups(change.document.groups);
    if (editing === null) {
      setBlockTableDocument(change.document);
      setLayouts(change.document.layouts);
      setPrintStyles(change.document.printStyles);
    }
    // レイヤーの表示・非表示だけの変更では、図形は変わらないので、描画用のモデルは作り直さない
    if (change.kind === "view") return;
    setCadModel(renderModelFromDocument(change.document));
    // 消えた図形が選択に残らないようにする(選択が変わらないときは、同じ集合のままにして余計な再描画を避ける)
    setSelectedEntityIds((previous) => {
      const kept = [...previous].filter((id) => hasEntity(change.document, id));
      return kept.length === previous.size ? previous : new Set(kept);
    });
  }, [backup, backupSnapshot]);

  /** 図面を表示する(開いた・作った直後)。前の図面の状態(選択・測定・コマンドの途中経過・元データ・保存先)は、持ち越さない */
  const beginDrawing = useCallback(
    (model: CadModel, info: DocumentInfo, elapsedMs: number) => {
      setLoadingProgress(null);
      setLoadStartedAt(null);
      setFileInfo(info);
      addRecentFile(info.fileName);
      setLayers(model.layers);
      setCadModel(model);
      // 元データは、図面の表示を遅らせないよう、続けて届く(sourceメッセージ)。それまでは、前の図面の分を残さない
      sourceRef.current = null;
      importRef.current = null;
      projectFileRef.current = null;
      editabilityRef.current = createEditability(null);
      setEditabilityState(editabilityRef.current);
      documentSessionRef.current = null;
      setIsDocumentEditable(false);
      setSessionState(NO_HISTORY_STATE);
      setCurrentLayerName(defaultLayerName(model.layers));
      setDrawingKey((key) => key + 1);
      setSourceSummary(null);
      // 前の図面のコマンドの途中経過と直前の点は、新しい図面には持ち越さない
      commandSession.reset();
      setActiveCommand(null);
      setSelectedEntityIds(new Set());
      setMeasurements([]);
      setSelectedMeasurementId(null);
      setParseTimeMs(elapsedMs);
    },
    [addRecentFile, commandSession],
  );

  /** 図面のドキュメントと履歴を用意して、編集できるようにする。自動バックアップの作業も、ここから始める */
  const attachSession = useCallback(
    (document: CadDocument, editabilitySource: EditabilitySource | null, title: string): DocumentSession => {
      editabilityRef.current = createEditability(editabilitySource);
      setEditabilityState(editabilityRef.current);
      const session = new DocumentSession(document);
      session.subscribe(handleDocumentChange);
      session.subscribeConflict((conflict) => setConstraintConflict(new Set(conflict.constraintIds)));
      setConstraintConflict(null);
      documentSessionRef.current = session;
      documentLayersRef.current = session.document.layers;
      setGroups(session.document.groups);
      setLayouts(session.document.layouts);
      setPrintStyles(session.document.printStyles);
      setBlockTableDocument(session.document);
      setLineStyle({ lineTypes: session.document.lineTypes, ltScale: session.document.ltScale });
      setIsDocumentEditable(true);
      setSessionState(session.state);
      backup.start(title);
      return session;
    },
    [handleDocumentChange, backup],
  );

  /** 図面を読み込む(DXF・DWG・プロジェクトファイル・自動バックアップ)。読み込みは、ワーカーで行う */
  const startLoad = useCallback((input: LoadInput) => {
    terminateWorker();
    setErrorMessage(null);
    setLoadStartedAt(Date.now());
    setLoadingProgress({ stage: input.kind === "backup" ? "projectReading" : "reading", entityCount: null });

    const worker = new Worker(new URL("./io/dxf/dxf.worker.ts", import.meta.url), { type: "module" });
    workerRef.current = worker;
    // このワーカーが、図面のデータ(success)を送り終えたか。送った後の異常で、表示中の図面を止めないために使う
    let succeeded = false;
    let pendingModel: CadModel | null = null;
    const loadName = input.kind === "file" ? input.file.name : input.title;
    const failureMessage = (detail: string | null): string => {
      if (input.kind === "backup") return `バックアップを開けませんでした${detail ? `: ${detail}` : ""}`;
      if (isProjectFileName(input.file.name)) return `プロジェクトファイルを開けませんでした${detail ? `: ${detail}` : ""}`;
      return loadErrorMessageFor(input.file);
    };

    worker.onmessage = (event: MessageEvent<DxfWorkerResponse>) => {
      // 別の図面を開き直した・閉じた後に、前のワーカーから遅れて届いたメッセージは捨てる
      // (受け付けると、前の図面の元データが混ざったり、今読み込み中のワーカーを止めてしまう)
      if (workerRef.current !== worker) return;
      const message = event.data;
      if (message.type === "progress") {
        setLoadingProgress({ stage: message.stage, entityCount: message.entityCount });
      } else if (message.type === "success" && input.kind === "file") {
        console.log("[App] DXF parse succeeded", {
          elapsedMs: message.elapsedMs,
          stats: message.cadModel.stats,
        });
        beginDrawing(message.cadModel, { fileName: input.file.name, fileSizeBytes: input.file.size }, message.elapsedMs);
        succeeded = true;
        pendingModel = message.cadModel;
        // ワーカーは、元データを送り終えるまで止めない(sourceメッセージで止める)
      } else if (message.type === "source" && input.kind === "file") {
        sourceRef.current = message.source;
        // 取り込んだ元の DXF と、取り込んだ図形の並びの印(プロジェクトに保存する)
        importRef.current = {
          info: { fileName: input.file.name, byteLength: message.sourceBytes.byteLength, fingerprint: message.fingerprint, fromDwg: message.fromDwg },
          bytes: message.sourceBytes,
        };
        if (pendingModel) {
          attachSession(documentFromCadModel(pendingModel), editabilitySourceOf(pendingModel.entities.map((entity) => entity.id), message.source), input.file.name);
        }
        pendingModel = null;
        setSourceSummary(summarizeSource(message.source));
        terminateWorker();
      } else if (message.type === "project") {
        // プロジェクトファイル・自動バックアップを開いた(Phase 21)。図面・スタイル・元データが、1つのメッセージで届く
        const document = message.content.document;
        const info: DocumentInfo = input.kind === "file" ? { fileName: input.file.name, fileSizeBytes: input.file.size } : { fileName: input.title, fileSizeBytes: input.bytes.byteLength };
        beginDrawing(renderModelFromDocument(document), info, message.elapsedMs);
        succeeded = true;
        sourceRef.current = message.source;
        importRef.current = message.content.source !== null && message.sourceBytes !== null ? { info: message.content.source, bytes: message.sourceBytes } : null;
        // 上書き保存の先: プロジェクトファイルを開いたときだけ(バックアップから復元した図面は、名前を付けて保存する)
        projectFileRef.current = input.kind === "file" ? { handle: input.handle, name: input.file.name } : null;
        if (input.kind === "backup") sourceFileHandleRef.current = null;
        // 保存したときのスタイルを使う(決定事項: 保存して、開いたら使う)
        setTextStyles(message.content.styles.text);
        setDimensionStyles(message.content.styles.dimension);
        const session = attachSession(document, editabilitySourceOf(message.importedIds, message.source), info.fileName);
        const lines: string[] = [`${info.fileName} を開きました(図形 ${document.entities.length.toLocaleString()} 個)`];
        if (input.kind === "backup") {
          // 復元した図面は、どのファイルにも保存されていない(未保存として扱う)。元の作業は、次から自動では尋ねない
          session.markUnsaved();
          void markSessionHandled(input.fromSessionId);
          lines.push("バックアップから復元しました。保存するには、名前を付けて保存してください(Ctrl+Shift+S)");
        }
        if (message.mappingIssue !== null) lines.push(`${message.mappingIssue}。取り込んだ図形は、編集できません(新しく描いた図形は、編集できます)`);
        if (document.references.length > 0) lines.push(`外部参照 ${document.references.length} 個(${document.references.map((reference) => reference.name).join("・")})を読み込みました`);
        lines.push(...message.notes);
        if (message.migratedFrom !== null) {
          lines.push(`古い版(${message.migratedFrom})のプロジェクトを、いまの版に直して開きました。上書き保存すると、いまの版で保存されます`);
          if (message.originalBytes !== null) {
            void backup.backupOriginal(message.originalBytes, document.entities.length);
            lines.push("直す前のファイルは、自動バックアップに残しました(RECOVER)");
          }
        }
        setCommandLog((prev) => [...prev, ...lines].slice(-COMMAND_LOG_LIMIT));
        setSourceSummary(summarizeSource(message.source));
        terminateWorker();
      } else if (message.type === "error") {
        console.error("[App] load failed", message.message);
        setLoadingProgress(null);
        setLoadStartedAt(null);
        setErrorMessage(failureMessage(message.message));
        if (input.kind === "backup" || isProjectFileName(loadName)) setCommandLog((prev) => [...prev, failureMessage(message.message)].slice(-COMMAND_LOG_LIMIT));
        terminateWorker();
      }
    };

    worker.onerror = (event) => {
      if (workerRef.current !== worker) return;
      console.error("[App] DXF worker crashed", event.message);
      // 図面の表示が済んだあとの異常(元データを作る途中など)では、表示中の図面を止めない
      if (succeeded) {
        terminateWorker();
        return;
      }
      setLoadingProgress(null);
      setLoadStartedAt(null);
      setErrorMessage(failureMessage(null));
      terminateWorker();
    };

    const request: DxfWorkerRequest = input.kind === "file" ? { type: "parse", file: input.file } : { type: "openProject", bytes: input.bytes, externalSource: input.source };
    worker.postMessage(request);
  }, [terminateWorker, beginDrawing, attachSession, backup]);

  const handleFileSelected = useCallback(
    async (file: File, handle: FileSystemFileHandle | null = null) => {
      const result = await validateDxfFile(file);
      if (!result.valid) {
        setErrorMessage(DXF_ERROR_MESSAGE);
        return;
      }
      // 未保存の変更を捨てて別の図面を開く前に、いまの図面を自動バックアップに残す(RECOVER で戻せる。Phase 21)
      if (backupSnapshot()?.isDirty) void backup.backup("beforeOpen");
      // 上書き保存の扱いは、プロジェクトファイルのときだけ使う(DXF・DWG は、上書きしない)
      sourceFileHandleRef.current = isProjectFileName(file.name) ? null : handle;
      startLoad({ kind: "file", file, handle: isProjectFileName(file.name) ? handle : null });
    },
    [startLoad, backup, backupSnapshot],
  );

  const handleCloseDocument = useCallback(() => {
    terminateWorker();
    // 自動バックアップの作業を終える(未保存の変更を捨てて閉じたときは、それまでのバックアップを RECOVER 用に残す)
    backup.end(backupSnapshot()?.isDirty ?? false);
    importRef.current = null;
    projectFileRef.current = null;
    sourceFileHandleRef.current = null;
    setFileInfo(null);
    setLayers([]);
    documentLayersRef.current = null;
    setLayerPanelTab(null);
    setShowGroups(false);
    setGroups([]);
    setLayouts([]);
    setPrintStyles([]);
    setShowPrintStyles(false);
    setPdfExport(null);
    setActiveLayoutName(null);
    setSelectedViewportId(null);
    setShowLayoutPanel(false);
    setShowBlocks(false);
    setShowReferences(false);
    pendingReferenceRef.current = null;
    setShowAttributeExport(false);
    setDiffView(null);
    diffGenerationRef.current++;
    clearCompareWorker();
    setBlockTableDocument(null);
    blockEditRef.current?.unsubscribe();
    blockEditRef.current = null;
    setBlockEditName(null);
    setCadModel(null);
    sourceRef.current = null;
    editabilityRef.current = createEditability(null);
    setEditabilityState(editabilityRef.current);
    documentSessionRef.current = null;
    setIsDocumentEditable(false);
    setSessionState(NO_HISTORY_STATE);
    setSourceSummary(null);
    setCursorWorld(null);
    setCursorScreen(null);
    setSelectedEntityIds(new Set());
    setMeasurements([]);
    setSelectedMeasurementId(null);
    setIsMeasurementMode(false);
    commandSession.reset();
    setActiveCommand(null);
  }, [terminateWorker, commandSession, backup, backupSnapshot]);

  /** 開く図面を選ぶ。上書き保存ができるブラウザでは、ファイルを選ぶ画面(上書きの扱いも受け取る)。できなければ、ファイルの入力欄 */
  const handleOpenFileRequest = useCallback(() => {
    if (!canWriteFiles()) {
      openFileInputRef.current?.click();
      return;
    }
    pickFileToOpen()
      .then((picked) => {
        if (picked !== null) void handleFileSelected(picked.file, picked.handle);
      })
      .catch((error: unknown) => {
        console.error("[App] failed to pick a file", error);
        setErrorMessage(`ファイルを選べませんでした: ${error instanceof Error ? error.message : String(error)}`);
      });
  }, [handleFileSelected]);

  const handleOpenFileInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) {
        handleFileSelected(file);
      }
    },
    [handleFileSelected],
  );

  const handleToggleMeasurementMode = useCallback(() => {
    setIsMeasurementMode((prev) => {
      const next = !prev;
      if (next) setSelectedMeasurementId(null);
      return next;
    });
  }, []);

  const handleFitDrawing = useCallback(() => {
    // レイアウトのタブでは、用紙の全体を表示する
    if (layoutCanvasRef.current !== null) layoutCanvasRef.current.fitPaper();
    else cadCanvasRef.current?.fitToDrawing();
  }, []);

  const handleCursorMove = useCallback((worldPoint: Point2D | null, screenPoint: Point2D | null) => {
    setCursorWorld(worldPoint);
    setCursorScreen(screenPoint);
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      document.documentElement.requestFullscreen();
    }
  }, []);

  const handleSelectionChange = useCallback((entityIds: ReadonlySet<string>, mode: SelectionChangeMode = "replace") => {
    // グループ単位の選択(Phase 19): 選び足した図形のグループの全員を足し、外した図形のグループの全員を外す
    const session = documentSessionRef.current;
    if (session === null || !pickStyleRef.current || individualSelectionRef.current || session.document.groups.length === 0) {
      setSelectedEntityIds(entityIds);
      return;
    }
    const document = session.document;
    const selectable = (id: string): boolean => {
      const index = document.indexById.get(id);
      if (index === undefined) return false;
      const entity = document.entities[index];
      const layer = document.layers[document.layerIndexByName.get(entity.layer) ?? -1];
      // ロック・非表示の外部参照(Phase 23)も、選ばない
      // 非表示の外部参照は、選ばない。非表示にした機械の図(Phase 28)は、グループの仲間として選ぶ(セット移動で、置き去りにしないため。直接は選べない)
      return layer !== undefined && layer.visible && layer.locked !== true && !isLockedXref(entity) && !(entity.type === "INSERT" && entity.xref?.hidden === true);
    };
    setSelectedEntityIds((previous) => expandSelectionChange(document.groups, previous, entityIds, selectable, mode));
  }, []);

  const handleMeasurementComplete = useCallback((newMeasurement: Measurement) => {
    setMeasurements((prev) => [...prev, newMeasurement]);
  }, []);

  const handleMeasurementSelect = useCallback((measurementId: string | null) => {
    setSelectedMeasurementId(measurementId);
  }, []);

  const handleDeleteMeasurement = useCallback((measurementId: string) => {
    setMeasurements((prev) => prev.filter((m) => m.id !== measurementId));
    setSelectedMeasurementId((prev) => (prev === measurementId ? null : prev));
  }, []);

  const handleDeleteAllMeasurements = useCallback(() => {
    setMeasurements([]);
    setSelectedMeasurementId(null);
  }, []);

  const handleToggleLayerVisibility = useCallback((layerName: string) => {
    // 表示・非表示は、ドキュメントのレイヤー表に持つ(履歴・未保存の状態には入れない表示設定)。レイヤー管理の変更を Undo しても、保たれる
    const session = documentSessionRef.current;
    const current = session?.document.layers.find((layer) => layer.name === layerName);
    if (session !== null && current !== undefined) {
      session.setLayerVisible(layerName, !current.visible);
      return;
    }
    setLayers((prev) =>
      prev.map((layer) => (layer.name === layerName ? { ...layer, visible: !layer.visible } : layer)),
    );
  }, []);

  const appendCommandLog = useCallback((lines: readonly string[]) => {
    if (lines.length > 0) setCommandLog((prev) => [...prev, ...lines].slice(-COMMAND_LOG_LIMIT));
  }, []);

  /** 元に戻す・やり直しを実行して、結果をコマンドラインに表示する */
  const performHistoryStep = useCallback(
    (kind: "undo" | "redo") => {
      const session = documentSessionRef.current;
      if (session === null) {
        appendCommandLog([DOCUMENT_NOT_READY_MESSAGE]);
        return;
      }
      try {
        appendCommandLog([describeHistoryOutcome(kind, kind === "undo" ? session.undo() : session.redo())]);
      } catch (error) {
        // 図面と履歴は更新済みだが、表示の更新で失敗した
        console.error("[App] failed to update the view after undo/redo", error);
        appendCommandLog(["表示の更新に失敗しました。図面を開き直してください"]);
      }
    },
    [appendCommandLog],
  );

  /**
   * 未保存の変更があるとき、図面を閉じる・別の図面を開く・新しく作る前に確認する。続けてよければ true。
   * (確認なしに閉じると、描いたものを失う。保存は、キャンセルしてから QSAVE・Ctrl+S)
   */
  const confirmDiscardChanges = useCallback(
    (action: "close" | "open" | "new"): boolean => {
      // いまの状態を、ドキュメントから直接読む。画面の状態(sessionState)は、同じ処理の中で図形を追加した直後は、まだ古い
      // (作図の途中で「閉じる」を押すと、描きかけの図形を確定してから閉じる依頼が続くため)
      if (!(backupSnapshot()?.isDirty ?? false)) return true;
      const what = action === "close" ? "図面を閉じる" : action === "open" ? "別の図面を開く" : "新しい図面を作る";
      const verb = action === "close" ? "閉じますか" : action === "open" ? "開きますか" : "作りますか";
      return window.confirm(`未保存の変更があります。${what}と、変更は失われます(保存するには、キャンセルして Ctrl+S)。${verb}?`);
    },
    [backupSnapshot],
  );

  /** 白紙の図面を作る(NEW。Phase 21)。レイヤーは「0」だけ。スタイルは、いまのまま */
  const createNewDrawing = useCallback(() => {
    terminateWorker();
    setErrorMessage(null);
    if (backupSnapshot()?.isDirty) void backup.backup("beforeOpen");
    sourceFileHandleRef.current = null;
    const document = createDocument({ layers: [{ name: "0", color: "#ffffff", visible: true }], entities: [] });
    beginDrawing(renderModelFromDocument(document), { fileName: NEW_DRAWING_NAME, fileSizeBytes: 0 }, 0);
    attachSession(document, null, NEW_DRAWING_NAME);
    setCommandLog((prev) => [...prev, "白紙の図面を作りました"].slice(-COMMAND_LOG_LIMIT));
  }, [terminateWorker, backup, backupSnapshot, beginDrawing, attachSession]);

  /**
   * テンプレートから、新しい図面を作る(Phase 28c)。図面とスタイル(文字・寸法)が、テンプレートのものになる(プロジェクトを開くときと同じ)。
   * 保存先は無い(名前を付けて保存する)。いまの図面に未保存の変更があれば、確認する。確認でやめたら false
   */
  const createDrawingFromTemplate = useCallback(
    (content: ProjectContent, templateName: string): boolean => {
      if (blockEditRef.current !== null) {
        setCommandLog((prev) => [...prev, IN_BLOCK_EDITOR_MESSAGE].slice(-COMMAND_LOG_LIMIT));
        return false;
      }
      if (loadingProgress !== null) {
        setCommandLog((prev) => [...prev, "図面を読み込み中です。完了してからお試しください"].slice(-COMMAND_LOG_LIMIT));
        return false;
      }
      if (!confirmDiscardChanges("new")) return false;
      terminateWorker();
      setErrorMessage(null);
      if (backupSnapshot()?.isDirty) void backup.backup("beforeOpen");
      sourceFileHandleRef.current = null;
      const document = content.document;
      beginDrawing(renderModelFromDocument(document), { fileName: NEW_DRAWING_NAME, fileSizeBytes: 0 }, 0);
      setTextStyles(content.styles.text);
      setDimensionStyles(content.styles.dimension);
      attachSession(document, null, NEW_DRAWING_NAME);
      setCommandLog((prev) => [...prev, `テンプレート「${templateName}」から新しい図面を作りました(スタイルは、テンプレートのものになりました)`].slice(-COMMAND_LOG_LIMIT));
      setShowTemplates(false);
      return true;
    },
    [terminateWorker, backup, backupSnapshot, beginDrawing, attachSession, confirmDiscardChanges, loadingProgress],
  );

  const handleCreateBuiltinTemplate = useCallback(
    (id: BuiltinTemplateId) => {
      const info = BUILTIN_TEMPLATES.find((template) => template.id === id);
      if (info === undefined) return;
      let content: ProjectContent;
      try {
        content = builtinTemplateContent(id);
      } catch (error) {
        setCommandLog((prev) => [...prev, `テンプレート「${info.name}」を作れませんでした: ${error instanceof Error ? error.message : String(error)}`].slice(-COMMAND_LOG_LIMIT));
        return;
      }
      createDrawingFromTemplate(content, info.name);
    },
    [createDrawingFromTemplate],
  );

  const handleCreateUserTemplate = useCallback(
    (name: string) => {
      const record = templates.find(name);
      if (record === undefined) {
        setCommandLog((prev) => [...prev, `テンプレート「${name}」はありません`].slice(-COMMAND_LOG_LIMIT));
        return;
      }
      try {
        createDrawingFromTemplate(readTemplateFile(record.bytes).content, record.name);
      } catch (error) {
        setCommandLog((prev) => [...prev, `テンプレート「${record.name}」を開けませんでした: ${error instanceof Error ? error.message : String(error)}`].slice(-COMMAND_LOG_LIMIT));
      }
    },
    [createDrawingFromTemplate, templates],
  );

  /** ファイル(.cadtmpl。プロジェクトファイルでも可)から作る。図形などが入っていても、テンプレートの中身(図形なし)になる */
  const handleCreateTemplateFromFile = useCallback(
    (file: File) => {
      void (async () => {
        try {
          // 大きすぎるファイルは、メモリに読み込む前に断る
          const tooLarge = templateSizeProblem(file.size);
          if (tooLarge !== null) throw new Error(tooLarge);
          const read = readTemplateFile(new Uint8Array(await file.arrayBuffer()));
          if (createDrawingFromTemplate(read.content, templateNameFromFile(file.name)) && read.droppedEntities > 0) {
            setCommandLog((prev) => [...prev, `ファイルの図形 ${read.droppedEntities.toLocaleString()} 個は、入れていません(テンプレートは、図形を持ちません)`].slice(-COMMAND_LOG_LIMIT));
          }
        } catch (error) {
          setCommandLog((prev) => [...prev, `テンプレートのファイルを開けませんでした: ${error instanceof Error ? error.message : String(error)}`].slice(-COMMAND_LOG_LIMIT));
        }
      })();
    },
    [createDrawingFromTemplate],
  );

  const handleImportTemplate = useCallback(
    async (file: File): Promise<TemplateResult> => {
      let read: ReturnType<typeof readTemplateFile>;
      try {
        const tooLarge = templateSizeProblem(file.size);
        if (tooLarge !== null) throw new Error(tooLarge);
        read = readTemplateFile(new Uint8Array(await file.arrayBuffer()));
      } catch (error) {
        return { ok: false, message: `ファイルを読めませんでした: ${error instanceof Error ? error.message : String(error)}` };
      }
      const name = templateNameFromFile(file.name);
      const exists = templates.find(name) !== undefined;
      if (exists && !window.confirm(`テンプレート「${name}」は、すでにあります。上書きしますか?`)) return { ok: false, message: "取り込みをやめました" };
      let bytes: Uint8Array;
      try {
        bytes = buildTemplateFile(read.content);
      } catch (error) {
        return { ok: false, message: `テンプレートにできませんでした: ${error instanceof Error ? error.message : String(error)}` };
      }
      const outcome = await templates.register(name, bytes, exists);
      return read.droppedEntities > 0 && outcome.ok ? { ok: true, message: `${outcome.message}(ファイルの図形 ${read.droppedEntities.toLocaleString()} 個は、入れていません)` } : outcome;
    },
    [templates],
  );

  const handleExportTemplate = useCallback(
    async (name: string): Promise<TemplateResult> => {
      const record = templates.find(name);
      if (record === undefined) return { ok: false, message: `テンプレート「${name}」はありません` };
      downloadBytes(templateFileName(record.name), record.bytes, "application/zip");
      return { ok: true, message: `テンプレート「${record.name}」をファイルに書き出しました(${templateFileName(record.name)})` };
    },
    [templates],
  );

  /** いまの図面を、ユーザーテンプレートに登録する(TEMPLATESAVE)。同じ名前があれば、確認して上書き */
  const saveCurrentAsTemplate = useCallback(
    async (name: string) => {
      const log = (line: string) => setCommandLog((prev) => [...prev, line].slice(-COMMAND_LOG_LIMIT));
      if (blockEditRef.current !== null) {
        log("ブロック編集中はテンプレートに登録できません。BCLOSE で編集を終えてからお試しください");
        return;
      }
      const snapshot = backupSnapshot();
      if (snapshot === null) {
        log(DOCUMENT_NOT_READY_MESSAGE);
        return;
      }
      const existing = templates.find(name);
      if (existing !== undefined && !window.confirm(`テンプレート「${existing.name}」は、すでにあります。上書きしますか?`)) {
        log("登録をやめました");
        return;
      }
      let bytes: Uint8Array;
      try {
        bytes = buildTemplateFile(snapshot.content);
      } catch (error) {
        log(`テンプレートにできませんでした: ${error instanceof Error ? error.message : String(error)}`);
        return;
      }
      const outcome = await templates.register(name, bytes, existing !== undefined);
      log(outcome.ok ? `${outcome.message}(図形・案件情報は入れていません)` : outcome.message);
    },
    [backupSnapshot, templates],
  );

  /**
   * プロジェクトファイルに保存する(QSAVE・SAVEAS。Phase 21。要件 #73〜#75)。
   * 上書き保存の先が無い(DXF・DWG から開いた・新規・復元した図面)ときは、名前を付けて保存になる(元の DXF は上書きしない)。
   * 保存の確かめ: ワーカーで作ったバイト列を読み戻して同じことを確かめ(作れなければ書かない)、書いたファイルも読み直して確かめる。
   * 保存の途中で編集が進んでも、保存を始めた時点の状態だけを保存済みにする
   */
  const saveProject = useCallback(
    async (saveAs: boolean) => {
      const log = (line: string) => setCommandLog((prev) => [...prev, line].slice(-COMMAND_LOG_LIMIT));
      if (blockEditRef.current !== null) {
        log("ブロック編集中は保存できません。BCLOSE で編集を終えてから保存してください");
        return;
      }
      const session = documentSessionRef.current;
      const snapshot = backupSnapshot();
      if (session === null || snapshot === null) {
        log(DOCUMENT_NOT_READY_MESSAGE);
        return;
      }
      if (savingRef.current) {
        log("保存しています。終わってから、もう一度お試しください");
        return;
      }
      const token = session.saveToken;
      const styleRevision = styleRevisionRef.current;
      const current = projectFileRef.current;
      const suggestedName = projectFileNameFor(current?.name ?? fileInfo?.fileName ?? NEW_DRAWING_NAME);
      let handle = saveAs ? null : (current?.handle ?? null);
      savingRef.current = true;
      try {
        // 保存先を選ぶ・書き込みの許可を尋ねるのは、キー・クリックの直後でないとできないので、図面を作る前に行う
        if (canWriteFiles()) {
          if (handle === null) {
            handle = await pickSaveTarget(suggestedName);
            if (handle === null) {
              log("保存を取り消しました");
              return;
            }
          }
          await ensureWritePermission(handle);
        }
        const name = handle?.name ?? suggestedName;
        log(`保存しています: ${name}`);
        const built = await buildProjectInWorker(snapshot.content, snapshot.sourceBytes);
        if (handle !== null) await writeVerified(handle, built.bytes);
        else downloadBytes(name, built.bytes);
        // 保存の間に、別の図面を開いた・閉じたときは、いまの図面の状態を変えない
        if (documentSessionRef.current === session) {
          session.markSaved(token);
          // 保存の間にスタイルを変えたときは、未保存のまま
          if (styleRevisionRef.current !== styleRevision) session.markUnsaved();
          projectFileRef.current = { handle, name };
          setFileInfo({ fileName: name, fileSizeBytes: built.bytes.byteLength });
          addRecentFile(name);
          // 保存の間の編集は、未保存のまま(バックアップも消さない)。ダウンロードは、保存できたか確かめられないので、バックアップを残す
          backup.saved({ stillDirty: session.isDirty, keepBackups: handle === null });
          backup.setTitle(name);
        }
        const megabytes = (built.bytes.byteLength / 1024 / 1024).toFixed(1);
        log(`${handle === null ? "ダウンロードとして保存しました" : "保存しました"}: ${name}(図形 ${built.entityCount.toLocaleString()} 個、${megabytes}MB、${(built.elapsedMs / 1000).toFixed(1)} 秒)`);
        if (handle === null) log("このブラウザでは上書き保存ができないため、ダウンロードのフォルダーに保存しました");
      } catch (error) {
        console.error("[App] failed to save", error);
        log(`保存できませんでした: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        savingRef.current = false;
      }
    },
    [backupSnapshot, fileInfo, addRecentFile, backup],
  );

  /**
   * DXF の書き出しの画面を開く(DXFOUT。Phase 22)。注意(版の変更・DWG から変換した図面・書き直し)は、開いたときの図面の状態で決める。
   * 書き出しは、図面の未保存の印を変えない(プロジェクトファイルへの保存ではないため)
   */
  const openDxfExport = useCallback(() => {
    const log = (line: string) => setCommandLog((prev) => [...prev, line].slice(-COMMAND_LOG_LIMIT));
    if (blockEditRef.current !== null) {
      log("ブロック編集中は書き出せません。BCLOSE で編集を終えてから書き出してください");
      return;
    }
    const snapshot = backupSnapshot();
    if (snapshot === null) {
      log(DOCUMENT_NOT_READY_MESSAGE);
      return;
    }
    if (exportingRef.current) {
      log("DXF を書き出しています。終わってから、もう一度お試しください");
      return;
    }
    const { content, sourceBytes } = snapshot;
    const source = sourceRef.current;
    const sourceVersion = sourceBytes === null ? null : dxfVersionOf(sourceBytes);
    setDxfExport({
      initialVersion: sourceVersion === "AC1015" ? "AC1015" : "AC1024",
      precheck: (version) =>
        precheckDxfExport({
          imported: content.source !== null,
          sourceBytes,
          fromDwg: content.source?.fromDwg ?? false,
          mapped: source !== null && source.recordOfParserEntity !== null && source.classification !== null,
          typeNames: source?.index.typeNames ?? [],
          groupCount: content.document.groups.length,
          unsupportedCount: content.document.importStats?.unsupportedEntityCount ?? 0,
          version,
        }),
      references: content.document.references.map(({ name, fileName, fromDwg }) => ({ name, fileName, fromDwg })),
      // パラメトリックなブロック(Phase 27)の知らせも、同じ欄に出す
      // 拘束(Phase 34)は DXF に書かない(線の形は、そのまま書く)
      xrefWarnings: (choices) => [
        ...xrefExportWarnings(content.document, choices),
        ...parametricExportWarnings(content.document),
        ...machineExportWarnings(content.document),
        ...(content.document.constraints.length > 0 ? [`拘束 ${content.document.constraints.length} 個は、DXF には書きません(図形の形は、そのまま書きます。拘束はプロジェクトファイルにだけ残ります)`] : []),
      ],
      layoutCount: content.document.layouts.length,
    });
  }, [backupSnapshot]);

  /**
   * DXF を書き出す(Phase 22。要件 #79〜#81・#100)。保存先を選び(元の DXF・DWG のファイルは選べない)、ワーカーで作って読み直して確かめ、
   * ファイルに書いてから、もう一度読み直して確かめる。書き出しの途中で編集しても、書き出しを始めたときの図面を書く
   */
  const runDxfExport = useCallback(
    async (version: DxfExportVersion, expectedMode: DxfExportPrecheck["mode"], xrefModes: XrefExportChoices) => {
      setDxfExport(null);
      const log = (line: string) => setCommandLog((prev) => [...prev, line].slice(-COMMAND_LOG_LIMIT));
      const snapshot = backupSnapshot();
      if (snapshot === null) {
        log(DOCUMENT_NOT_READY_MESSAGE);
        return;
      }
      if (exportingRef.current) {
        log("DXF を書き出しています。終わってから、もう一度お試しください");
        return;
      }
      const suggestedName = dxfFileNameFor(fileInfo?.fileName ?? NEW_DRAWING_NAME);
      let handle: FileSystemFileHandle | null = null;
      exportingRef.current = true;
      try {
        // 保存先を選ぶ・書き込みの許可を尋ねるのは、クリックの直後でないとできないので、書き出す前に行う
        if (canWriteFiles()) {
          handle = await pickSaveTarget(suggestedName, "dxf");
          if (handle === null) {
            log("DXF の書き出しを取り消しました");
            return;
          }
          // 元の図面を守る(要件 #100): 開いた元のファイルと同じなら断る。同じか調べられない(ファイルの入力欄から開いた・プロジェクトから開いた
          // ・ブラウザが対応していない)ときは、中身が元の DXF と同じなら断り、名前だけが同じなら、上書きしてよいか尋ねる
          const same = await isSameFile(handle, sourceFileHandleRef.current);
          const sourceName = snapshot.content.source?.fileName ?? null;
          if (same === true || (same === null && snapshot.sourceBytes !== null && (await fileHasBytes(handle, snapshot.sourceBytes)))) {
            log("開いている元の図面のファイルには、書き出せません(元の図面を守るため)。別の名前を付けてください");
            return;
          }
          if (same === null && sourceName !== null && handle.name.toLowerCase() === sourceName.toLowerCase()) {
            if (!window.confirm(`「${handle.name}」は、元の図面と同じ名前です。元の図面のファイルなら、上書きすると元に戻せません。上書きしますか?`)) {
              log("DXF の書き出しを取り消しました");
              return;
            }
          }
          await ensureWritePermission(handle);
        }
        const name = handle?.name ?? suggestedName;
        log(`DXF を書き出しています: ${name}`);
        const exported = await exportDxfInWorker(snapshot.content, snapshot.sourceBytes, version, expectedMode, xrefModes);
        if (handle !== null) await writeVerified(handle, exported.bytes);
        else downloadBytes(name, exported.bytes, "application/dxf");
        const c = exported.counts;
        const megabytes = (exported.bytes.byteLength / 1024 / 1024).toFixed(1);
        const detail =
          exported.mode === "patch"
            ? `元のまま ${c.kept.toLocaleString()}・書き換え ${(c.patched + c.transformed + c.regenerated).toLocaleString()}・複写 ${c.copied}・追加 ${c.added}・削除 ${c.removed}`
            : `図形 ${c.added.toLocaleString()} 個`;
        log(`DXF に書き出しました: ${name}(${version}、${detail}、${megabytes}MB、${(exported.elapsedMs / 1000).toFixed(1)} 秒)`);
        for (const note of exported.notes) log(note);
        if (handle === null) log("このブラウザでは保存先を選べないため、ダウンロードのフォルダーに書き出しました");
      } catch (error) {
        console.error("[App] failed to export DXF", error);
        log(`DXF を書き出せませんでした: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        exportingRef.current = false;
      }
    },
    [backupSnapshot, fileInfo],
  );

  /**
   * PDF の書き出しの画面を開く(PLOT・PDFOUT・Ctrl+P。Phase 25)。書き出しは、図面の未保存の印を変えない。
   * ブロック編集中は断る(編集中の定義の中身は、まだ図面に入っていないため)
   */
  const openPdfExport = useCallback(() => {
    const log = (line: string) => setCommandLog((prev) => [...prev, line].slice(-COMMAND_LOG_LIMIT));
    if (blockEditRef.current !== null) {
      log("ブロック編集中は印刷できません。BCLOSE で編集を終えてから印刷してください");
      return;
    }
    const session = documentSessionRef.current;
    if (session === null || loadingProgress !== null) {
      log(DOCUMENT_NOT_READY_MESSAGE);
      return;
    }
    if (exportingRef.current) {
      log("書き出しています。終わってから、もう一度お試しください");
      return;
    }
    layoutCanvasRef.current?.flush();
    const document = session.document;
    pdfExportSessionRef.current = session;
    setPdfExport({
      layouts: document.layouts.map((layout) => ({
        name: layout.name,
        paper: layout.paper,
        orientation: layout.orientation,
        printStyle: printStyleOrDefault(document.printStyles, layout.printStyle).name,
        viewportCount: layout.viewports.length,
      })),
      activeLayout: activeLayout?.name ?? null,
      printStyleNames: allPrintStyles(document.printStyles).map((style) => style.name),
    });
  }, [activeLayout, loadingProgress]);

  /**
   * PDF を書き出す(Phase 25。要件 55)。保存先を選び、ワーカーで作って、ファイルに書いてから読み直して確かめる。
   * 書き出しを始めたときの図面を書く(途中で編集しても、変わらない)
   */
  const runPdfExport = useCallback(
    async (selection: PdfExportSelection) => {
      setPdfExport(null);
      if (selection.model !== null) setModelPlot(selection.model);
      setPdfFrames(selection.drawViewportFrames);
      const log = (line: string) => setCommandLog((prev) => [...prev, line].slice(-COMMAND_LOG_LIMIT));
      const session = documentSessionRef.current;
      const openedWith = pdfExportSessionRef.current;
      pdfExportSessionRef.current = null;
      if (session === null || blockEditRef.current !== null || loadingProgress !== null) {
        log(DOCUMENT_NOT_READY_MESSAGE);
        return;
      }
      if (session !== openedWith) {
        log("書き出しの画面を開いたあとで、図面が変わりました。もう一度 PLOT から書き出してください");
        return;
      }
      if (exportingRef.current) {
        log("書き出しています。終わってから、もう一度お試しください");
        return;
      }
      const document = session.document;
      const missing = selection.layouts.filter((name) => !document.layouts.some((item) => item.name === name));
      if (missing.length > 0) {
        log(`選んだレイアウト(${missing.join("、")})が、図面にありません。もう一度 PLOT から書き出してください`);
        return;
      }
      const model = renderModelFromDocument(document);
      const sheets = [
        ...(selection.model === null ? [] : [modelSheet(model.bounds, selection.model, document.printStyles)]),
        ...selection.layouts.flatMap((name) => {
          const layout = document.layouts.find((item) => item.name === name);
          if (layout === undefined) return [];
          const paper = paperModelFor(document, layout);
          return [layoutSheet(layout, document.printStyles, selection.drawViewportFrames, paper === null ? null : { entities: paper.entities, entityBounds: paper.entityBounds, layers: paper.layers })];
        }),
      ];
      if (sheets.length === 0) {
        log("印刷する用紙がありません");
        return;
      }
      // 名前は、案件情報の形から(Phase 26)。用紙が 1 枚のレイアウトなら、そのレイアウトの上書きも使う
      const onlyLayout = sheets.length === 1 && selection.model === null ? (document.layouts.find((item) => item.name === sheets[0].name) ?? null) : null;
      const suggestedName = pdfFileNameFromInfo(document.projectInfo, onlyLayout, fileInfo?.fileName ?? NEW_DRAWING_NAME, sheets.length === 1 ? sheets[0].name : null);
      let handle: FileSystemFileHandle | null = null;
      exportingRef.current = true;
      try {
        if (canWriteFiles()) {
          handle = await pickSaveTarget(suggestedName, "pdf");
          if (handle === null) {
            log("PDF の書き出しを取り消しました");
            return;
          }
          await ensureWritePermission(handle);
        }
        const name = handle?.name ?? suggestedName;
        log(`PDF を書き出しています: ${name}`);
        const plotted = await plotPdfInWorker(name.replace(/\.pdf$/i, ""), { entities: model.entities, entityBounds: model.entityBounds, layers: model.layers, pointStyle: model.pointStyle }, sheets);
        if (handle !== null) await writeVerified(handle, plotted.bytes);
        else downloadBytes(name, plotted.bytes, "application/pdf");
        const megabytes = (plotted.bytes.byteLength / 1024 / 1024).toFixed(2);
        log(`PDF に書き出しました: ${name}(${plotted.pages} ページ、図形 ${plotted.counts.entities.toLocaleString()} 個、${megabytes}MB、${(plotted.elapsedMs / 1000).toFixed(1)} 秒)`);
        if (plotted.counts.missingGlyphs > 0) log(`フォントに無い文字 ${plotted.counts.missingGlyphs} 個は、□ で書きました`);
        if (handle === null) log("このブラウザでは保存先を選べないため、ダウンロードのフォルダーに書き出しました");
      } catch (error) {
        console.error("[App] failed to export PDF", error);
        log(`PDF を書き出せませんでした: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        exportingRef.current = false;
      }
    },
    [fileInfo, loadingProgress],
  );

  /** 自動バックアップから復元する(Phase 21。要件 #95)。いまの図面に未保存の変更があれば、確かめてから開く */
  const restoreBackup = useCallback(
    (entry: BackupEntry, target: RecoverableSession) => {
      if (!confirmDiscardChanges("open")) return;
      setRecovery(null);
      readBackup(entry.id)
        .then((data) => {
          if (data === null) {
            setErrorMessage("バックアップを読めませんでした(消えた可能性があります)");
            return;
          }
          if (backupSnapshot()?.isDirty) void backup.backup("beforeOpen");
          startLoad({ kind: "backup", bytes: data.bytes, source: data.source, title: `${target.session.title}(復元)`, fromSessionId: target.session.sessionId });
        })
        .catch((error: unknown) => setErrorMessage(`バックアップを読めませんでした: ${error instanceof Error ? error.message : String(error)}`));
    },
    [confirmDiscardChanges, backupSnapshot, backup, startLoad],
  );

  /** 作業のバックアップを捨てる(元に戻せないので、確かめる) */
  const discardBackupSession = useCallback((target: RecoverableSession) => {
    if (!window.confirm(`「${target.session.title}」のバックアップを破棄します。元に戻せません。よろしいですか?`)) return;
    void discardSession(target.session.sessionId)
      .catch((error: unknown) => console.error("[App] failed to discard backups", error))
      .finally(() =>
        setRecovery((previous) => {
          if (previous === null) return null;
          const sessions = previous.sessions.filter((item) => item.session.sessionId !== target.session.sessionId);
          return sessions.length === 0 ? null : { ...previous, sessions };
        }),
      );
  }, []);

  /** RECOVER: バックアップのある作業の一覧を開く(いまの作業は除く) */
  const openRecoveryList = useCallback(() => {
    listBackupSessions(backup.sessionId)
      .then((sessions) => {
        if (sessions.length === 0) setCommandLog((prev) => [...prev, "復元できるバックアップはありません"].slice(-COMMAND_LOG_LIMIT));
        else setRecovery({ mode: "list", sessions });
      })
      .catch((error: unknown) => setCommandLog((prev) => [...prev, `バックアップの一覧を読めませんでした: ${error instanceof Error ? error.message : String(error)}`].slice(-COMMAND_LOG_LIMIT)));
  }, [backup]);

  /** 作図コマンドが作った図形を、描画順の末尾(最前面)へ追加する(Undoの1段階) */
  const applyNewEntities = useCallback(
    (entities: readonly CadEntity[], label: string) => {
      const session = documentSessionRef.current;
      if (session === null) {
        appendCommandLog([DOCUMENT_NOT_READY_MESSAGE]);
        return;
      }
      try {
        const outcome = session.apply(addEntitiesChangeSet(session.document, entities, label));
        if (!outcome.ok) {
          appendCommandLog([`図形を追加できませんでした: ${outcome.error}`]);
          return;
        }
        // 描いている途中で、レイヤーを非表示にされたときは、見えない理由を伝える
        const layerName = entities[0]?.layer;
        if (layers.some((layer) => layer.name === layerName && !layer.visible)) {
          appendCommandLog([`レイヤー「${layerName}」は非表示のため、追加した図形は表示されません`]);
        }
      } catch (error) {
        console.error("[App] failed to update the view after adding entities", error);
        appendCommandLog(["表示の更新に失敗しました。図面を開き直してください"]);
      }
    },
    [appendCommandLog, layers],
  );

  const performReorder = useCallback(
    (direction: "front" | "back") => {
      const session = documentSessionRef.current;
      if (session === null) {
        appendCommandLog([DOCUMENT_NOT_READY_MESSAGE]);
        return;
      }
      try {
        appendCommandLog([reorderSelection(session, withLockedLayers(editabilityRef.current, () => session.document), selectedEntityIds, direction)]);
      } catch (error) {
        console.error("[App] failed to update the view after reordering", error);
        appendCommandLog(["表示の更新に失敗しました。図面を開き直してください"]);
      }
    },
    [appendCommandLog, selectedEntityIds],
  );

  /** 編集(移動・回転・複写・削除・鏡像・拡大縮小・ストレッチ)を、図面に適用して、結果の説明を表示する(Undo の1段階) */
  const applyEdit = useCallback(
    (run: (session: DocumentSession, editability: Editability) => EditOutcome) => {
      const session = documentSessionRef.current;
      if (session === null) {
        appendCommandLog([DOCUMENT_NOT_READY_MESSAGE]);
        return;
      }
      try {
        const message = run(session, withLockedLayers(editabilityRef.current, () => session.document)).message;
        // 連動寸法の追従で知らせること(参照が切れた・関連付けを解除した)も、続けて知らせる
        const notice = session.takeNotice();
        appendCommandLog(notice === null ? [message] : [message, notice]);
      } catch (error) {
        console.error("[App] failed to apply an edit", error);
        appendCommandLog(["表示の更新に失敗しました。図面を開き直してください"]);
      }
    },
    [appendCommandLog],
  );

  /** レイヤー管理パネルからの編集。結果(成功・失敗の説明)を、パネルにもコマンドラインにも見せるため、applyEdit と違って、結果を返す */
  const runLayerEdit = useCallback(
    (run: (session: DocumentSession, editability: Editability) => EditOutcome): EditOutcome => {
      // ビューポートの中の、まだ図面に入れていない操作を、先に入れる(パネルの変更と、Undo の順が入れ替わらないように)
      layoutCanvasRef.current?.flush();
      const session = documentSessionRef.current;
      if (session === null || loadingProgress !== null) {
        const refused: EditOutcome = { ok: false, message: DOCUMENT_NOT_READY_MESSAGE };
        appendCommandLog([refused.message]);
        return refused;
      }
      try {
        const outcome = run(session, withLockedLayers(editabilityRef.current, () => session.document));
        const notice = session.takeNotice();
        appendCommandLog(notice === null ? [outcome.message] : [outcome.message, notice]);
        return outcome;
      } catch (error) {
        console.error("[App] failed to edit layers", error);
        const failed: EditOutcome = { ok: false, message: "レイヤーの更新に失敗しました。図面を開き直してください" };
        appendCommandLog([failed.message]);
        return failed;
      }
    },
    [appendCommandLog, loadingProgress],
  );

  /** レイヤーを指定している寸法スタイルの名前(レイヤーの名前変更・削除のとき、直すよう知らせる) */
  const dimensionStylesUsingLayer = useCallback((layerName: string) => dimensionStyles.styles.filter((style) => style.layer === layerName).map((style) => style.name), [dimensionStyles]);

  // ブロック編集の最中は、レイヤー表を変えない(編集中のドキュメントのレイヤー表の変更は、元の図面に保存されないため)
  const layerTableLocked = useCallback((): EditOutcome | null => {
    if (blockEditRef.current === null) return null;
    appendCommandLog([IN_BLOCK_EDITOR_MESSAGE]);
    return { ok: false, message: IN_BLOCK_EDITOR_MESSAGE };
  }, [appendCommandLog]);
  const handleCreateLayer = useCallback((input: { name: string; color: string }) => layerTableLocked() ?? runLayerEdit((session) => createLayer(session, input)), [layerTableLocked, runLayerEdit]);
  const handleEditLayer = useCallback((name: string, patch: LayerPatch) => layerTableLocked() ?? runLayerEdit((session) => editLayer(session, name, patch)), [layerTableLocked, runLayerEdit]);
  const handleRenameLayer = useCallback(
    (from: string, to: string) => {
      const locked = layerTableLocked();
      if (locked !== null) return locked;
      const outcome = runLayerEdit((session) => renameLayer(session, from, to));
      if (!outcome.ok) return outcome;
      // 現在のレイヤーを、変えた名前に合わせる(名前は、検証で前後の空白を取った値になる)
      const renamedTo = documentSessionRef.current?.document.layers.find((layer) => layer.name === to.trim())?.name;
      if (renamedTo !== undefined) setCurrentLayerName((current) => (current === from ? renamedTo : current));
      const styles = dimensionStylesUsingLayer(from);
      if (styles.length === 0) return outcome;
      const warning = `寸法スタイル ${styles.map((s) => `「${s}」`).join("")} が、旧い名前「${from}」のレイヤーを指定しています。寸法スタイルのレイヤーを直してください`;
      appendCommandLog([warning]);
      return { ok: true, message: `${outcome.message}。${warning}` };
    },
    [runLayerEdit, dimensionStylesUsingLayer, appendCommandLog, layerTableLocked],
  );
  const handleDeleteLayer = useCallback(
    (name: string) => {
      const locked = layerTableLocked();
      if (locked !== null) return locked;
      const outcome = runLayerEdit((session) => deleteLayer(session, name, activeLayerName));
      if (!outcome.ok) return outcome;
      const styles = dimensionStylesUsingLayer(name);
      if (styles.length === 0) return outcome;
      const warning = `寸法スタイル ${styles.map((s) => `「${s}」`).join("")} が、削除したレイヤー「${name}」を指定しています。寸法スタイルのレイヤーを直してください`;
      appendCommandLog([warning]);
      return { ok: true, message: `${outcome.message}。${warning}` };
    },
    [runLayerEdit, activeLayerName, dimensionStylesUsingLayer, appendCommandLog, layerTableLocked],
  );
  const handleMoveSelectedToLayer = useCallback(
    (name: string) => runLayerEdit((session, editability) => moveToLayer(session, editability, [...selectedIdsRef.current], name)),
    [runLayerEdit],
  );
  const handleSetLtScale = useCallback((value: number) => layerTableLocked() ?? runLayerEdit((session) => setLineTypeScale(session, value)), [layerTableLocked, runLayerEdit]);
  // レイヤーのロック(Phase 19)。レイヤー管理パネルのチェックと、左の Layers 欄の鍵
  const handleSetLayerLocked = useCallback((name: string, locked: boolean) => layerTableLocked() ?? runLayerEdit((session) => setLayerLocked(session, name, locked)), [layerTableLocked, runLayerEdit]);
  const handleToggleLayerLock = useCallback(
    (name: string) => {
      const layer = documentSessionRef.current?.document.layers.find((l) => l.name === name);
      if (layer !== undefined) handleSetLayerLocked(name, layer.locked !== true);
    },
    [handleSetLayerLocked],
  );
  // グループの一覧のパネル(Phase 19)
  const handleSelectGroup = useCallback((group: CadGroup) => {
    const session = documentSessionRef.current;
    if (session === null) return;
    const document = session.document;
    // 選べる図形(表示中・ロックされていないレイヤー)だけを選ぶ
    const ids = group.ids.filter((id) => {
      const index = document.indexById.get(id);
      if (index === undefined) return false;
      const entity = document.entities[index];
      const layer = document.layers[document.layerIndexByName.get(entity.layer) ?? -1];
      // ロック・非表示の外部参照(Phase 23)も、選ばない
      // 非表示の外部参照は、選ばない。非表示にした機械の図(Phase 28)は、グループの仲間として選ぶ(セット移動で、置き去りにしないため。直接は選べない)
      return layer !== undefined && layer.visible && layer.locked !== true && !isLockedXref(entity) && !(entity.type === "INSERT" && entity.xref?.hidden === true);
    });
    setSelectedEntityIds(new Set(ids));
  }, []);
  // 機械の一覧のパネルと投影基準線(Phase 28b)。ブロック編集の最中は、元の図面の機械を触らない
  const machineRows = useMemo(() => (showMachines && blockTableDocument !== null ? machineInfos(blockTableDocument) : []), [showMachines, blockTableDocument]);
  // 図面差分の印(比べたあとに図面が変わったら、消す。ブロック編集の間も、消す)
  const diffStale = diffView !== null && diffView.base !== blockTableDocument;
  const diffMarks = useMemo(() => (diffView !== null && !diffStale && blockEditName === null ? diffMarksOf(diffView.diff, diffKinds) : null), [diffView, diffStale, diffKinds, blockEditName]);
  /** 拘束の記号(Phase 34)。ブロック編集中は出さない */
  const constraintMarks = useMemo(() => {
    if (blockEditName !== null || blockTableDocument === null || blockTableDocument.constraints.length === 0) return null;
    // 記号を隠しているときも、食い違う拘束の記号だけは出す(Phase 37)
    if (!showConstraintMarks && constraintConflict === null) return null;
    const document = blockTableDocument;
    const shown = showConstraintMarks ? document.constraints : document.constraints.filter((constraint) => constraintConflict!.has(constraint.id));
    return constraintMarksOf(
      shown,
      (id) => {
        const at = document.indexById.get(id);
        return at === undefined ? undefined : document.entities[at];
      },
      constraintConflict ?? undefined,
    );
  }, [showConstraintMarks, blockEditName, blockTableDocument, constraintConflict]);
  useEffect(() => {
    devDiffRef.current =
      diffView === null
        ? null
        : {
          fileName: diffView.fileName,
          fileKind: diffView.fileKind,
          counts: { ...diffView.diff.counts },
          unchanged: diffView.diff.unchanged,
          matchedById: diffView.diff.matchedById,
          stale: diffStale,
          busy: diffBusy,
          items: diffView.diff.items.map((item) => ({ kinds: [...item.kinds], currentId: item.currentId, otherId: item.other?.id ?? null, details: [...item.details] })),
          marks: diffMarks === null ? null : { colored: diffMarks.colorById.size, ghosts: diffMarks.ghosts.length },
        };
  }, [diffView, diffStale, diffBusy, diffMarks]);
  const machineGuideLines = useMemo(() => (machineGuides && blockTableDocument !== null && blockEditName === null ? projectionGuides(blockTableDocument) : undefined), [machineGuides, blockTableDocument, blockEditName]);
  /** 機械の図を表示・非表示にする。非表示にした図は、選択から外す(見えない図を、選んだまま編集しないため。外部参照の非表示と同じ) */
  const applyMachineVisibility = useCallback(
    (session: DocumentSession, editability: Editability, name: string, visibility: Readonly<Partial<Record<"top" | "front" | "side", boolean>>>): EditOutcome => {
      const outcome = setMachineViewsVisible(session, editability, name, visibility);
      if (!outcome.ok) return outcome;
      const machine = findMachine(session.document, name);
      const ids = (["top", "front", "side"] as const).flatMap((kind) => (visibility[kind] === false && machine?.views[kind] !== undefined ? [machine.views[kind]] : []));
      if (ids.length > 0) {
        setSelectedEntityIds((previous) => {
          if (!ids.some((id) => previous.has(id))) return previous;
          const next = new Set(previous);
          for (const id of ids) next.delete(id);
          return next;
        });
      }
      return outcome;
    },
    [],
  );
  const handleSetMachineShown = useCallback(
    (name: string, kind: "top" | "front" | "side", shown: boolean) => layerTableLocked() ?? runLayerEdit((session, editability) => applyMachineVisibility(session, editability, name, { [kind]: shown })),
    [layerTableLocked, runLayerEdit, applyMachineVisibility],
  );
  const handleAlignMachine = useCallback(
    (name: string, mode: "rule" | "projection") => layerTableLocked() ?? runLayerEdit((session, editability) => alignMachine(session, editability, name, mode)),
    [layerTableLocked, runLayerEdit],
  );
  /** 一覧から、機械の表示している図を選ぶ(非表示の図・ロックのレイヤーの図は選ばない) */
  const handleSelectMachine = useCallback((machine: { views: Readonly<Partial<Record<"top" | "front" | "side", { id: string; shown: boolean }>>> }) => {
    const document = documentSessionRef.current?.document;
    if (document === undefined) return;
    const ids = Object.values(machine.views).flatMap((view) => {
      if (view === undefined || !view.shown) return [];
      const entity = getEntity(document, view.id);
      const layer = entity === undefined ? undefined : document.layers[document.layerIndexByName.get(entity.layer) ?? -1];
      return entity !== undefined && layer !== undefined && layer.visible && layer.locked !== true ? [view.id] : [];
    });
    setSelectedEntityIds(new Set(ids));
  }, []);
  const handleRenameGroup = useCallback((from: string, to: string) => layerTableLocked() ?? runLayerEdit((session) => renameGroup(session, from, to)), [layerTableLocked, runLayerEdit]);
  const handleUngroupFromPanel = useCallback((group: CadGroup) => layerTableLocked() ?? runLayerEdit((session) => ungroup(session, group.ids)), [layerTableLocked, runLayerEdit]);
  const handleTogglePickStyle = useCallback(() => {
    const next = !pickStyleRef.current;
    pickStyleRef.current = next;
    setPickStyle(next);
    appendCommandLog([`グループ単位の選択(PICKSTYLE): ${next ? "オン" : "オフ"}`]);
  }, [appendCommandLog]);

  // ---- ブロック(Phase 20) ----

  /** 新しい参照の、レイヤー・色など(現在のレイヤー)。描けないときは、理由 */
  const insertStyle = useCallback((): { ok: true; style: InsertStyle } | { ok: false; reason: string } => {
    const target = resolveDrawTarget(layers, currentLayerName, dashes);
    if (!target.ok) return target;
    const { ok: _ok, ...style } = target;
    void _ok;
    return { ok: true, style };
  }, [layers, currentLayerName, dashes]);

  /** 図面(ドキュメント)を、画面に映し直す(ブロック編集の出入りで、いまの図面が入れ替わるとき) */
  const showSessionDocument = useCallback((session: DocumentSession) => {
    const document = session.document;
    documentLayersRef.current = document.layers;
    setLayers(document.layers.slice());
    setLineStyle({ lineTypes: document.lineTypes, ltScale: document.ltScale });
    setGroups(document.groups);
    if (blockEditRef.current === null) {
      setBlockTableDocument(document);
      setLayouts(document.layouts);
      setPrintStyles(document.printStyles);
    }
    setCadModel(renderModelFromDocument(document));
    // ブロック編集の間は、元の図面の未保存の変更も、未保存として扱う(handleDocumentChange と同じ。編集を始めた直後から)
    const editing = blockEditRef.current;
    setSessionState(editing === null ? session.state : { ...session.state, isDirty: session.state.isDirty || editing.main.isDirty });
    setSelectedEntityIds(new Set());
    setDrawingKey((key) => key + 1);
  }, []);

  /** 編集用のセッション edit を、いまの図面にする(元の図面 main と、その編集可否は預かる)。BEDIT の開始と、保存に失敗したときの編集の再開で使う */
  const enterBlockEditor = useCallback(
    (name: string, main: DocumentSession, mainEditability: Editability, edit: DocumentSession, carried?: { rules: Record<string, CadParametricPartRule>; originalRules: Readonly<Record<string, CadParametricPartRule>>; rulesChanged: boolean }) => {
      // 実行中のコマンド(元の図面の図形を対象にしている)は、持ち越さない
      commandSession.reset();
      setActiveCommand(null);
      const unsubscribe = edit.subscribe(handleDocumentChange);
      // 部品のきまりの作業コピー(保存に失敗して戻ったときは、直前の作業コピーを引き継ぐ)
      const originalRules = carried?.originalRules ?? { ...(getBlock(main.document, name)?.parametric?.rules ?? {}) };
      const rules = carried?.rules ?? { ...originalRules };
      blockEditRef.current = { name, main, mainEditability, unsubscribe, rules, originalRules, rulesChanged: carried?.rulesChanged ?? false };
      documentSessionRef.current = edit;
      // 定義の中身は、どれも編集できる(中身は、作ったときに編集できた図形だけ。ロックされたレイヤーの図形だけは、withLockedLayers が除く)
      editabilityRef.current = { isEditable: () => true, reasonFor: () => null };
      setEditabilityState(editabilityRef.current);
      setBlockEditName(name);
      setShowBlocks(false);
      setShowReferences(false);
      // ブロックの編集は、モデルのタブで行う(レイアウトのタブは出さない)
      layoutCanvasRef.current?.flush();
      setActiveLayoutName(null);
      setShowLayoutPanel(false);
      showSessionDocument(edit);
    },
    [handleDocumentChange, showSessionDocument, commandSession],
  );

  /** ブロック編集(BEDIT)を始める: 定義の中身だけのドキュメントを作り、いまの図面として扱う(元の図面と、その履歴は預かる) */
  const openBlockEditor = useCallback(
    (name: string) => {
      const main = documentSessionRef.current;
      if (main === null) {
        appendCommandLog([DOCUMENT_NOT_READY_MESSAGE]);
        return;
      }
      if (blockEditRef.current !== null) {
        appendCommandLog([IN_BLOCK_EDITOR_MESSAGE]);
        return;
      }
      const block = getBlock(main.document, name);
      if (block === undefined) {
        appendCommandLog([`ブロック「${name}」がありません`]);
        return;
      }
      const source = main.document;
      const edit = new DocumentSession(
        createDocument({ layers: source.layers, entities: block.entities, lineTypes: source.lineTypes, ltScale: source.ltScale, blocks: source.blocks, pointStyle: source.pointStyle }),
      );
      enterBlockEditor(block.name, main, editabilityRef.current, edit);
      appendCommandLog([`ブロック「${block.name}」を編集しています(基準点 = ${block.basePoint.x}, ${block.basePoint.y})。BCLOSE で、保存して閉じます`]);
    },
    [appendCommandLog, enterBlockEditor],
  );

  /** ブロック編集を終える。save なら、編集した中身で定義を直し、その名前の参照すべてに反映する(元の図面の Undo の1段階) */
  const closeBlockEditor = useCallback(
    (save: boolean) => {
      const state = blockEditRef.current;
      const edit = documentSessionRef.current;
      if (state === null || edit === null) {
        appendCommandLog(["ブロック編集中ではありません"]);
        return;
      }
      const entities = edit.document.entities;
      const changed = edit.canUndo || state.rulesChanged;
      state.unsubscribe();
      blockEditRef.current = null;
      documentSessionRef.current = state.main;
      editabilityRef.current = state.mainEditability;
      setEditabilityState(state.mainEditability);
      setBlockEditName(null);
      commandSession.reset();
      setActiveCommand(null);
      showSessionDocument(state.main);
      if (!save) {
        appendCommandLog([`ブロック「${state.name}」の編集を破棄しました`]);
        return;
      }
      if (!changed) {
        appendCommandLog([`ブロック「${state.name}」は、変更がありませんでした`]);
        return;
      }
      // ブロック編集の保存(定義の置き換え)の前の図面を、自動バックアップに残す(Phase 21)
      void backup.backup("blockEdit");
      let outcome: { ok: boolean; message: string };
      try {
        outcome = redefineBlockContents(state.main, state.name, entities, state.rulesChanged ? state.rules : undefined);
      } catch (error) {
        console.error("[App] failed to save the block", error);
        outcome = { ok: false, message: `保存できませんでした: ${error instanceof Error ? error.message : String(error)}` };
      }
      appendCommandLog([outcome.message]);
      // 保存できなかったときは、編集を失わないよう、同じ編集(中身と Undo の履歴)のまま、ブロック編集に戻る
      if (!outcome.ok && getBlock(state.main.document, state.name) !== undefined) {
        enterBlockEditor(state.name, state.main, state.mainEditability, edit, { rules: state.rules, originalRules: state.originalRules, rulesChanged: state.rulesChanged });
        appendCommandLog([`ブロック「${state.name}」の編集に戻りました。直してから BCLOSE で保存するか、破棄(BCLOSE → D)してください`]);
      }
    },
    [appendCommandLog, commandSession, showSessionDocument, enterBlockEditor, backup],
  );

  // ブロックの一覧のパネル
  const blockRows = useMemo((): BlockRow[] => {
    if (!showBlocks || blockTableDocument === null) return [];
    const usage = blockUsage(blockTableDocument);
    return blockTableDocument.blocks.map((block) => {
      const entry = usage.get(block.name.toUpperCase());
      return { block, references: entry?.references ?? 0, usedIn: entry?.usedIn ?? [] };
    });
  }, [showBlocks, blockTableDocument]);
  // 外部参照の一覧のパネル(Phase 23)。ブロック編集の最中は、開かない(元の図面の表のため)
  const referenceRowsShown = useMemo((): ReferenceRow[] => (showReferences && blockTableDocument !== null ? referenceRows(blockTableDocument) : []), [showReferences, blockTableDocument]);
  /** 置いた外部参照の表示・ロックを変える。非表示・ロックにしたら、選択から外す(選べない決まりを、選んであった参照にも当てる) */
  const handleSetXrefState = useCallback(
    (id: string, change: { hidden?: boolean; locked?: boolean }) => {
      const locked = layerTableLocked();
      if (locked !== null) return locked;
      const outcome = runLayerEdit((session) => setXrefState(session, [id], change));
      if (outcome.ok && (change.hidden === true || change.locked === true)) {
        setSelectedEntityIds((previous) => {
          if (!previous.has(id)) return previous;
          const next = new Set(previous);
          next.delete(id);
          return next;
        });
      }
      return outcome;
    },
    [layerTableLocked, runLayerEdit],
  );
  /** 一覧から、置いた外部参照を選ぶ。クリックで選ぶときと同じ決まり(非表示・ロックのレイヤー、非表示・ロックの参照は選ばない) */
  const handleSelectReference = useCallback(
    (id: string) => {
      const document = documentSessionRef.current?.document;
      const entity = document === undefined ? undefined : getEntity(document, id);
      if (document === undefined || entity === undefined) return;
      const layer = document.layers[document.layerIndexByName.get(entity.layer) ?? -1];
      if (layer === undefined || !layer.visible || layer.locked === true || isLockedXref(entity) || isHiddenInsert(entity)) {
        appendCommandLog([`レイヤー「${entity.layer}」が非表示かロックされているため、選べません`]);
        return;
      }
      handleSelectionChange(new Set([id]));
    },
    [appendCommandLog, handleSelectionChange],
  );
  const handleDetachReference = useCallback((name: string) => layerTableLocked() ?? runLayerEdit((session) => detachReference(session, name)), [layerTableLocked, runLayerEdit]);
  const handleBindReference = useCallback((name: string) => layerTableLocked() ?? runLayerEdit((session) => bindReference(session, name)), [layerTableLocked, runLayerEdit]);

  // ブロック編集の最中は、ブロック表を変えない(layerTableLocked が断る)
  const handleRenameBlock = useCallback((from: string, to: string) => layerTableLocked() ?? runLayerEdit((session) => renameBlock(session, from, to)), [layerTableLocked, runLayerEdit]);
  const handleSetBlockCategory = useCallback((name: string, category: string) => layerTableLocked() ?? runLayerEdit((session) => setBlockCategory(session, name, category)), [layerTableLocked, runLayerEdit]);
  const handleDeleteBlock = useCallback((name: string) => layerTableLocked() ?? runLayerEdit((session) => deleteBlock(session, name)), [layerTableLocked, runLayerEdit]);
  const handleRenameBasePoint = useCallback(
    (block: string, from: string, to: string) => layerTableLocked() ?? runLayerEdit((session) => renameBasePoint(session, block, from, to)),
    [layerTableLocked, runLayerEdit],
  );
  const handleDeleteBasePoint = useCallback((block: string, name: string) => layerTableLocked() ?? runLayerEdit((session) => deleteBasePoint(session, block, name)), [layerTableLocked, runLayerEdit]);

  // ---- ブロックライブラリ(Phase 20b) ----
  const libraryKeys = useMemo(() => new Set(blockLibrary.entries.map((entry) => entry.name.toUpperCase())), [blockLibrary.entries]);
  const drawingBlockKeys = useMemo(() => new Set((blockTableDocument?.blocks ?? []).map((block) => block.name.toUpperCase())), [blockTableDocument]);
  /** 図面のブロックを、ライブラリに登録する(ブロック編集の最中も、元の図面のブロックを登録する) */
  const handleRegisterBlock = useCallback(
    async (name: string, overwrite: boolean): Promise<LibraryOutcome> => {
      const document = blockEditRef.current?.main.document ?? documentSessionRef.current?.document ?? null;
      const entry = document === null ? null : entryFromDocument(document, name, new Date().toISOString());
      const outcome: LibraryOutcome = entry === null ? { ok: false, message: `ブロック「${name}」がありません` } : await blockLibrary.register(entry, overwrite);
      // パラメトリックなブロック(Phase 27b)は、パラメータと部品のきまりも、ライブラリに入る
      appendCommandLog([outcome.message]);
      return outcome;
    },
    [blockLibrary, appendCommandLog],
  );
  const logLibrary = useCallback(
    async (run: () => Promise<LibraryOutcome>): Promise<LibraryOutcome> => {
      const outcome = await run();
      appendCommandLog([outcome.message]);
      return outcome;
    },
    [appendCommandLog],
  );
  const handleReadLibraryFile = useCallback(async (file: File) => parseLibraryFile(await file.text()), []);
  const handleExportLibrary = useCallback(
    (entries: readonly LibraryEntry[]): LibraryOutcome => {
      try {
        downloadTextFile("block-library.json", serializeLibraryFile(entries, new Date().toISOString()), "application/json");
        const outcome: LibraryOutcome = { ok: true, message: `ブロックライブラリの ${entries.length} 件を、ファイル(block-library.json)に書き出しました` };
        appendCommandLog([outcome.message]);
        return outcome;
      } catch (error) {
        return { ok: false, message: `書き出せませんでした: ${error instanceof Error ? error.message : String(error)}` };
      }
    },
    [appendCommandLog],
  );

  /** 設備一覧(EQUIPLIST・ATTEXT。Phase 20d・31)を、CSV・Excel(.xlsx)のファイルに書き出す */
  const handleExportEquipmentList = useCallback(
    (kind: "csv" | "xlsx", table: EquipmentTable): EditOutcome => {
      try {
        const name = kind === "csv" ? "equipment-list.csv" : "equipment-list.xlsx";
        if (kind === "csv") downloadTextFile(name, toCsv({ header: table.header, rows: table.rows.map((row) => row.cells) }), "text/csv");
        else downloadBytes(name, buildXlsx("設備一覧", table.header, toSheetRows(table)), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        const outcome: EditOutcome = { ok: true, message: `設備一覧(${table.rows.length} 行)を、ファイル(${name})に書き出しました` };
        appendCommandLog([outcome.message]);
        return outcome;
      } catch (error) {
        return { ok: false, message: `書き出せませんでした: ${error instanceof Error ? error.message : String(error)}` };
      }
    },
    [appendCommandLog],
  );

  const executeRequest = useCallback(
    (request: AppRequest) => {
      // 新しい図面を読み込んでいる間は、いまの図面を変更しない(読み込みが終わると、いまの図面と変更は置き換えられるため)
      const changesDocument =
        request.type === "undo" ||
        request.type === "redo" ||
        request.type === "addEntities" ||
        request.type === "reorder" ||
        request.type === "transformEntities" ||
        request.type === "copyEntities" ||
        request.type === "deleteEntities" ||
        request.type === "stretchEntities" ||
        request.type === "trimAt" ||
        request.type === "offsetEntity" ||
        request.type === "breakEntity" ||
        request.type === "filletEntities" ||
        request.type === "chamferEntities" ||
        request.type === "editText" ||
        request.type === "reassociateDimension" ||
        request.type === "setLineTypeScale" ||
        request.type === "moveToLayer" ||
        request.type === "moveGrip" ||
        request.type === "setGripParameter" ||
        request.type === "addVertex" ||
        request.type === "deleteVertex" ||
        request.type === "setPolylinesClosed" ||
        request.type === "drawOrder" ||
        request.type === "textToFront" ||
        request.type === "createGroup" ||
        request.type === "ungroup" ||
        request.type === "editGroup" ||
        request.type === "createBlock" ||
        request.type === "insertBlock" ||
        request.type === "placeConveyor" ||
        request.type === "placeMachine" ||
        request.type === "setMachineViews" ||
        request.type === "alignMachine" ||
        request.type === "addBlockParameter" ||
        request.type === "setParameterRange" ||
        request.type === "removeBlockParameter" ||
        request.type === "explodeInserts" ||
        request.type === "makeIndependent" ||
        request.type === "openBlockEditor" ||
        request.type === "closeBlockEditor" ||
        request.type === "addBasePoint" ||
        request.type === "setAttributes" ||
        (request.type === "copyToClipboard" && request.cut) ||
        request.type === "pasteClipboard" ||
        request.type === "placeReference" ||
        request.type === "detachReference" ||
        request.type === "reloadReference" ||
        request.type === "bindReference" ||
        request.type === "bindReferencePart" ||
        request.type === "createLayout" ||
        request.type === "renameLayout" ||
        request.type === "copyLayout" ||
        request.type === "deleteLayout" ||
        request.type === "setPageSetup" ||
        request.type === "addViewport" ||
        request.type === "setViewportScale" ||
        request.type === "setViewportLocked" ||
        request.type === "newDocument" ||
        request.type === "saveProject";
      // ブロック編集の最中は、元の図面の表(レイヤー・グループ・ブロック)を変える依頼と、図面を開く・閉じる依頼を断る
      const tableChange =
        request.type === "setLineTypeScale" ||
        request.type === "createGroup" ||
        request.type === "ungroup" ||
        request.type === "editGroup" ||
        request.type === "createBlock" ||
        request.type === "makeIndependent" ||
        request.type === "openBlockEditor" ||
        request.type === "addBasePoint" ||
        // ライブラリからの取り込みは、ブロック表(とレイヤー表)を変える
        (request.type === "insertBlock" && request.library !== undefined) ||
        // 標準コンベヤ(Phase 27)は、図面に定義が無ければ、ブロック表に足す
        request.type === "placeConveyor" ||
        request.type === "placeMachine" ||
        // ブロックのパラメータの定義(Phase 27b)は、ブロック表を変える
        request.type === "addBlockParameter" ||
        request.type === "setParameterRange" ||
        request.type === "removeBlockParameter" ||
        // ブロックとしての貼り付けは、ブロック表を変える(図形だけの貼り付けは、表を変えないときだけ認める。pasteClipboard の中で判断)
        (request.type === "pasteClipboard" && request.asBlock) ||
        // 外部参照の表を変える(Phase 23)
        request.type === "attachReference" ||
        request.type === "placeReference" ||
        request.type === "detachReference" ||
        request.type === "reloadReference" ||
        request.type === "bindReference" ||
        request.type === "bindReferencePart" ||
        // レイアウトの表を変える(Phase 24)
        request.type === "createLayout" ||
        request.type === "renameLayout" ||
        request.type === "copyLayout" ||
        request.type === "deleteLayout" ||
        request.type === "openLayoutPanel" ||
        request.type === "setPageSetup" ||
        request.type === "addViewport" ||
        request.type === "setViewportScale" ||
        request.type === "setViewportLocked" ||
        request.type === "openFile" ||
        request.type === "closeDocument" ||
        request.type === "newDocument" ||
        request.type === "recoverBackup";
      if (tableChange && blockEditRef.current !== null) {
        appendCommandLog([IN_BLOCK_EDITOR_MESSAGE]);
        return;
      }
      if (changesDocument && loadingProgress !== null) {
        appendCommandLog(["図面を読み込み中です。完了してからお試しください"]);
        return;
      }
      // ビューポートの中の、まだ図面に入れていない操作(ホイールのひと続き)を、Undo・保存などの前に図面に入れる(Phase 24)
      if (changesDocument || request.type === "exportDxf") layoutCanvasRef.current?.flush();
      switch (request.type) {
        case "openFile":
          if (confirmDiscardChanges("open")) handleOpenFileRequest();
          break;
        case "closeDocument":
          if (confirmDiscardChanges("close")) handleCloseDocument();
          break;
        case "newDocument":
          if (confirmDiscardChanges("new")) createNewDrawing();
          break;
        case "saveProject":
          void saveProject(request.saveAs);
          break;
        case "exportDxf":
          openDxfExport();
          break;
        case "plotPdf":
          openPdfExport();
          break;
        case "openPrintStyles":
          if (blockEditRef.current !== null) appendCommandLog([IN_BLOCK_EDITOR_MESSAGE]);
          else {
            setPrintStyleNotice(null);
            setShowPrintStyles(true);
          }
          break;
        case "recoverBackup":
          openRecoveryList();
          break;
        case "fitDrawing":
          handleFitDrawing();
          break;
        case "toggleMeasurement":
          handleToggleMeasurementMode();
          break;
        case "toggleFullscreen":
          handleToggleFullscreen();
          break;
        case "toggleSnapSetting": {
          const next = { ...snapSettings, [request.setting]: !snapSettings[request.setting] };
          setSnapSettings(next);
          appendCommandLog([`${SNAP_SETTING_LABELS[request.setting]}: ${next[request.setting] ? "オン" : "オフ"}`]);
          break;
        }
        case "toggleTrackingSetting": {
          const toggled = toggleTracking(trackingSettings, request.setting);
          setTrackingSettings(toggled.settings);
          appendCommandLog([toggled.message]);
          break;
        }
        case "transformEntities":
          applyEdit((session, editability) => transformEntities(session, editability, request.ids, request.matrix, request.label, request.noun));
          break;
        case "copyEntities":
          applyEdit((session, editability) => copyEntities(session, editability, request.ids, request.matrices, request.label));
          break;
        case "deleteEntities":
          applyEdit((session, editability) => deleteEntities(session, editability, request.ids, request.label));
          break;
        case "stretchEntities":
          applyEdit((session, editability) => stretchEntities(session, editability, request.ids, request.window, request.dx, request.dy, request.label));
          break;
        case "trimAt":
          applyEdit((session, editability) =>
            trimOrExtendAt(session, editability, request.mode, request.point, pickToleranceRef.current, request.edgeIds, visibleLayerNames),
          );
          break;
        case "offsetEntity":
          applyEdit((session, editability) => offsetAt(session, editability, request.id, request.distance, request.point));
          break;
        case "breakEntity":
          applyEdit((session, editability) => breakAt(session, editability, request.id, request.first, request.second));
          break;
        case "filletEntities":
          applyEdit((session, editability) => cornerAt(session, editability, { kind: "fillet", radius: request.radius }, request.first, request.second));
          break;
        case "chamferEntities":
          applyEdit((session, editability) =>
            cornerAt(session, editability, { kind: "chamfer", distance1: request.distance1, distance2: request.distance2 }, request.first, request.second),
          );
          break;
        case "editText":
          applyEdit((session, editability) => editTextContent(session, editability, request.id, request.text));
          break;
        case "reassociateDimension":
          applyEdit((session, editability) => reassociateDimension(session, editability, request.id, request.dimension));
          break;
        case "setLineTypeScale":
          applyEdit((session) => setLineTypeScale(session, request.value));
          break;
        case "moveToLayer":
          applyEdit((session, editability) => moveToLayer(session, editability, request.ids, request.layer));
          break;
        case "openLayers":
          setLayerPanelTab(request.tab);
          break;
        case "moveGrip":
          applyEdit((session, editability) => moveGrip(session, editability, request.id, request.index, request.point));
          break;
        case "setGripParameter":
          applyEdit((session, editability) => setParameterGrip(session, editability, request.id, request.index, request.value));
          break;
        case "addVertex":
          applyEdit((session, editability) => addVertexAt(session, editability, request.id, request.point));
          break;
        case "deleteVertex":
          // クリックした位置から、頂点までの許容距離は、図形を指す許容距離の2倍(頂点を指しやすく、線分の途中では、遠くの頂点を消さない)
          applyEdit((session, editability) => deleteVertexAt(session, editability, request.id, request.point, pickToleranceRef.current * 2));
          break;
        case "setPolylinesClosed":
          applyEdit((session, editability) => setPolylinesClosed(session, editability, request.ids, request.closed));
          break;
        case "drawOrder":
          applyEdit((session, editability) => reorderEntities(session, editability, request.ids, request.placement));
          break;
        case "textToFront":
          applyEdit((session, editability) => textToFront(session, editability));
          break;
        case "createGroup":
          applyEdit((session, editability) => createGroup(session, editability, request.ids, request.name));
          break;
        case "ungroup":
          applyEdit((session, editability) => ungroup(session, request.ids, editability));
          break;
        case "editGroup":
          applyEdit((session, editability) => editGroup(session, editability, request.name, request.ids, request.mode));
          break;
        case "openGroups":
          setShowGroups(true);
          break;
        case "createBlock": {
          const style = insertStyle();
          if (!style.ok) {
            appendCommandLog([style.reason]);
            break;
          }
          applyEdit((session, editability) =>
            createBlock(session, editability, request.ids, { name: request.name, basePoint: request.basePoint, category: request.category, redefine: request.redefine, style: style.style }),
          );
          break;
        }
        case "insertBlock": {
          const style = insertStyle();
          if (!style.ok) {
            appendCommandLog([style.reason]);
            break;
          }
          const library = request.library;
          if (library !== undefined) {
            const entry = findEntry(libraryEntriesRef.current, request.name);
            if (entry === undefined) {
              appendCommandLog([`ブロック「${request.name}」は、ブロックライブラリにありません(削除された可能性があります)`]);
              break;
            }
            // ライブラリの定義で、図面の定義を置き換える前の図面を、自動バックアップに残す(Phase 21)
            if (library.mode === "redefine") void backup.backup("libraryRedefine");
            applyEdit((session) => insertLibraryBlock(session, entry, library.mode, request.position, request.scale, request.rotation, style.style, request.attributes));
            break;
          }
          applyEdit((session) => insertBlock(session, request.name, request.position, request.scale, request.rotation, style.style, request.attributes));
          break;
        }
        case "placeConveyor": {
          const style = insertStyle();
          if (!style.ok) {
            appendCommandLog([style.reason]);
            break;
          }
          applyEdit((session) => placeStandardConveyor(session, { position: request.position, rotation: request.rotation, length: request.length, width: request.width }, style.style));
          break;
        }
        case "placeMachine": {
          const style = insertStyle();
          if (!style.ok) {
            appendCommandLog([style.reason]);
            break;
          }
          applyEdit((session) => placeMachine(session, { position: request.position, length: request.length, width: request.width, gap: request.gap }, style.style));
          break;
        }
        case "setMachineViews":
          applyEdit((session, editability) => applyMachineVisibility(session, editability, request.name, request.visibility));
          break;
        case "alignMachine":
          applyEdit((session, editability) => alignMachine(session, editability, request.name, request.mode));
          break;
        case "openMachines":
          setShowMachines(true);
          break;
        case "toggleMachineGuides":
          setMachineGuides((previous) => !previous);
          break;
        case "openTemplates":
          setShowTemplates(true);
          break;
        case "saveTemplate":
          void saveCurrentAsTemplate(request.name);
          break;
        case "addBlockParameter":
          applyEdit((session, editability) => addBlockParameter(session, editability, request.id, request.spec));
          break;
        case "setParameterRange":
          applyEdit((session, editability) => setParameterRange(session, editability, request.id, request.name, request.min, request.max));
          break;
        case "removeBlockParameter":
          applyEdit((session, editability) => removeBlockParameter(session, editability, request.id, request.name));
          break;
        case "setPartRules": {
          // 部品のきまりは、ブロック編集の最中の作業コピーに持つ(BCLOSE の保存で、定義に反映する。破棄すれば、捨てる)
          const state = blockEditRef.current;
          if (state === null) {
            appendCommandLog(["BRULE は、ブロック編集中(BEDIT)に使います"]);
            break;
          }
          const next = { ...state.rules };
          // 編集中の図面にある部品だけ(古くなった ID は、保存のときにも外れるが、件数に数えない)
          const ids = request.ids.filter((id) => documentSessionRef.current !== null && getEntity(documentSessionRef.current.document, id) !== undefined);
          if (ids.length === 0) {
            appendCommandLog(["対象の部品が、編集中の図面にありません(きまりは変わりませんでした)"]);
            break;
          }
          for (const id of ids) {
            const rule = { ...(next[id] ?? {}) } as { x?: CadParametricRule; y?: CadParametricRule };
            for (const axis of ["x", "y"] as const) {
              const value = request[axis];
              if (value === undefined) continue;
              // "auto" は、例外の解除(きまりを持たない)
              if (value === "auto") delete rule[axis];
              else rule[axis] = value;
            }
            if (rule.x === undefined && rule.y === undefined) delete next[id];
            else next[id] = rule;
          }
          state.rules = next;
          // 編集を始めたときと意味として同じなら、変更なし(保存で、無駄な定義の更新・Undo の段階を作らない)
          state.rulesChanged = !sameRules(next, state.originalRules);
          const parts = [request.x === undefined ? null : `X=${RULE_LABELS[request.x]}`, request.y === undefined ? null : `Y=${RULE_LABELS[request.y]}`].filter((part) => part !== null);
          appendCommandLog([`${ids.length} 個の部品のきまりを決めました(${parts.join("・")})。BCLOSE で保存すると、定義に反映されます`]);
          break;
        }
        case "addBasePoint":
          applyEdit((session, editability) => addBasePoint(session, editability, request.id, request.name, request.point, request.replace));
          break;
        case "openBlockLibrary":
          setShowLibrary(true);
          break;
        case "setAttributes":
          applyEdit((session, editability) => setAttributeValues(session, editability, request.id, request.values));
          break;
        case "openAttributeExport":
          setShowAttributeExport(true);
          break;
        case "copyToClipboard":
          applyEdit((session, editability) => {
            const copied = copyToClipboard(session.document, editability, request.ids, request.base);
            if (!copied.ok) return copied;
            if (!request.cut) {
              clipboardRef.current = copied.clipboard;
              return copied;
            }
            // 切り取り: 写した図形だけを消す(消せたときだけ、クリップボードを入れ替える)
            const label = copied.ids.length === 1 ? "図形を切り取り" : `${copied.ids.length}個の図形を切り取り`;
            const removed = deleteEntities(session, editability, copied.ids, label);
            if (!removed.ok) return removed;
            clipboardRef.current = copied.clipboard;
            return { ok: true, message: copied.message.replace("クリップボードに写しました", "切り取り、クリップボードに写しました") };
          });
          break;
        case "pasteClipboard": {
          const clipboard = clipboardRef.current;
          if (clipboard === null) {
            appendCommandLog(["クリップボードが空です"]);
            break;
          }
          const style = insertStyle();
          if (request.asBlock && !style.ok) {
            appendCommandLog([style.reason]);
            break;
          }
          const placeStyle: InsertStyle = style.ok ? style.style : { layer: "0", color: "#ffffff" };
          applyEdit((session) => pasteClipboard(session, clipboard, { offset: request.offset, asBlock: request.asBlock, allowTableChanges: blockEditRef.current === null, style: placeStyle }));
          break;
        }
        case "explodeInserts":
          applyEdit((session, editability) => explodeInserts(session, editability, request.ids));
          break;
        // ---- 外部参照(Phase 23) ----
        case "attachReference":
        case "reloadReference": {
          if (referenceLoadingRef.current) {
            appendCommandLog(["外部参照を読み込み中です。終わってから、お試しください"]);
            break;
          }
          const reloadName = request.type === "reloadReference" ? request.name : undefined;
          // 再読み込みする定義(読み込みの後、同じ定義のときだけ差し替える)
          const reloadTarget = reloadName === undefined ? undefined : documentSessionRef.current?.document.references.find((reference) => reference.name === reloadName);
          if (reloadName !== undefined) {
            if (reloadTarget === undefined) {
              appendCommandLog([`外部参照「${reloadName}」はありません`]);
              break;
            }
            appendCommandLog([`外部参照「${reloadName}」の元のファイル(${reloadTarget.fileName})を選んでください`]);
          }
          // ファイルを選ぶ入力欄は、その場で作る(画面に置くと、図面を開く入力欄と見分けにくくなるため)
          const input = window.document.createElement("input");
          input.type = "file";
          input.accept = ".dxf,.dwg";
          input.addEventListener("change", () => {
            const file = input.files?.[0];
            if (file !== undefined) loadReferenceFileRef.current?.(file, reloadName === undefined ? undefined : { name: reloadName, expected: reloadTarget });
          });
          input.click();
          break;
        }
        case "bindReference":
          applyEdit((session) => bindReference(session, request.name));
          break;
        case "bindReferencePart": {
          let added: readonly string[] = [];
          applyEdit((session) => {
            const outcome = bindReferencePart(session, { id: request.id, box: request.box, mode: request.mode });
            added = outcome.ids ?? [];
            return outcome;
          });
          // 取り込んだ図形を選ぶ(続けて移動・削除などができる)
          if (added.length > 0) handleSelectionChange(new Set(added));
          break;
        }
        case "placeReference": {
          const reference = pendingReferenceRef.current;
          pendingReferenceRef.current = null;
          if (reference === null) {
            appendCommandLog(["読み込んだ外部参照がありません(XATTACH から始めてください)"]);
            break;
          }
          const style = insertStyle();
          if (!style.ok) {
            appendCommandLog([style.reason]);
            break;
          }
          applyEdit((session) => attachReference(session, { reference, position: request.position, scale: request.scale, rotation: request.rotation, style: style.style }));
          break;
        }
        case "cancelReference":
          pendingReferenceRef.current = null;
          break;
        case "openReferences":
          setShowReferences(true);
          break;
        case "detachReference":
          applyEdit((session) => detachReference(session, request.name));
          break;
        case "makeIndependent":
          applyEdit((session, editability) => makeIndependent(session, editability, request.ids));
          break;
        case "openBlockEditor":
          openBlockEditor(request.name);
          break;
        case "closeBlockEditor":
          closeBlockEditor(request.save);
          break;
        case "openBlocks":
          setShowBlocks(true);
          break;
        case "togglePickStyle":
          handleTogglePickStyle();
          break;
        case "openDimensionStyles":
          setShowDimensionStyles(true);
          break;
        case "openTextStyles":
          setShowTextStyles(true);
          break;
        case "createLayout":
        case "copyLayout": {
          let created: string | undefined;
          applyEdit((session) => {
            const outcome =
              request.type === "createLayout"
                ? createLayout(session, { name: request.name, paper: "A3", orientation: "landscape", modelBounds: cadModel?.bounds ?? null })
                : copyLayout(session, request.from);
            created = outcome.name;
            return outcome;
          });
          // 作ったレイアウトのタブに切り替える
          if (created !== undefined) {
            setActiveLayoutName(created);
            setSelectedViewportId(null);
          }
          break;
        }
        case "renameLayout": {
          let renamed: string | null = null;
          applyEdit((session) => {
            const index = session.document.layouts.findIndex((layout) => layout.name.toUpperCase() === request.from.toUpperCase());
            const outcome = renameLayout(session, request.from, request.to);
            if (outcome.ok && index >= 0) renamed = session.document.layouts[index].name;
            return outcome;
          });
          if (renamed !== null && activeLayoutName !== null && activeLayoutName.toUpperCase() === request.from.toUpperCase()) setActiveLayoutName(renamed);
          break;
        }
        case "deleteLayout":
          applyEdit((session) => deleteLayout(session, request.name));
          break;
        case "openLayoutPanel":
          setShowLayoutPanel(true);
          break;
        case "setPageSetup":
          applyEdit((session) => setPageSetup(session, request.layout, request.paper, request.orientation));
          break;
        case "addViewport": {
          let added: string | undefined;
          applyEdit((session) => {
            const outcome = addViewport(session, request.layout, request.a, request.b, cadModel?.bounds ?? null);
            added = outcome.id;
            return outcome;
          });
          if (added !== undefined) setSelectedViewportId(added);
          break;
        }
        case "setViewportScale":
          applyEdit((session) => setViewportScale(session, request.layout, request.id, request.scale));
          break;
        case "setViewportLocked":
          applyEdit((session) => setViewportLocked(session, request.layout, request.id, request.locked));
          break;
        // ---- 案件情報・図枠・表題欄(Phase 26) ----
        case "openProjectInfo":
          if (blockEditRef.current !== null) appendCommandLog([IN_BLOCK_EDITOR_MESSAGE]);
          else setShowProjectInfo(true);
          break;
        case "openRevisions":
          if (blockEditRef.current !== null) appendCommandLog([IN_BLOCK_EDITOR_MESSAGE]);
          else setShowRevisions(true);
          break;
        // ---- 図面差分(Phase 33) ----
        // ---- 拘束(Phase 34) ----
        case "addConstraint":
          applyEdit((session, editability) => addConstraint(session, editability, request.kind, request.ids, { points: request.points }));
          break;
        case "deleteConstraints":
          applyEdit((session, editability) => deleteConstraints(session, editability, request.ids));
          break;
        case "deleteConstraintById":
          applyEdit((session, editability) => deleteConstraintById(session, editability, request.constraintId));
          break;
        case "drivingDimension":
          applyEdit((session, editability) => {
            const at = session.document.indexById.get(request.id);
            const dimension = at === undefined ? undefined : session.document.entities[at];
            if (dimension === undefined || dimension.type !== "DIMENSION") return { ok: false, message: "寸法が見つかりません" };
            const value = request.value === undefined ? undefined : drivingValueFromInput(dimension, request.value);
            if (drivingConstraintOf(session.document, request.id) === null) return addDimensionConstraint(session, editability, request.id, value);
            return value === undefined ? { ok: false, message: "駆動寸法の値を入力してください" } : setDrivingValue(session, editability, request.id, value);
          });
          break;
        case "toggleConstraintMarks":
          showConstraintMarksRef.current = !showConstraintMarksRef.current;
          setShowConstraintMarks(showConstraintMarksRef.current);
          appendCommandLog([showConstraintMarksRef.current ? "拘束の記号を出しました" : "拘束の記号を隠しました(CONSTRAINTBAR でまた出せます)"]);
          break;
        case "openDiff": {
          if (blockEditRef.current !== null) {
            appendCommandLog([IN_BLOCK_EDITOR_MESSAGE]);
            break;
          }
          if (diffBusyRef.current) {
            appendCommandLog(["図面差分を比べている最中です。終わってから、お試しください"]);
            break;
          }
          appendCommandLog(["図面差分: 比べる相手のファイル(プロジェクト・DXF・DWG)を選んでください"]);
          // ファイルを選ぶ入力欄は、その場で作る(画面に置くと、図面を開く入力欄と見分けにくくなるため)
          const input = window.document.createElement("input");
          input.type = "file";
          input.accept = ".cadproj,.dxf,.dwg";
          input.addEventListener("change", () => {
            const file = input.files?.[0];
            if (file !== undefined) runDiffRef.current?.(file);
          });
          input.click();
          break;
        }
        case "setLayoutFrame":
          applyEdit((session) => setLayoutFrame(session, request.layout, request.frame));
          break;
        case "placeTitleBlock": {
          const source = request.source;
          if (source.kind === "library") {
            const entry = findEntry(libraryEntriesRef.current, source.name);
            if (entry === null || entry === undefined) {
              appendCommandLog([`ライブラリにブロック「${source.name}」がありません`]);
              break;
            }
            applyEdit((session) => placeTitleBlock(session, request.layout, { kind: "library", entry }));
          } else applyEdit((session) => placeTitleBlock(session, request.layout, source));
          break;
        }
        case "moveTitleBlock":
          applyEdit((session) => moveTitleBlock(session, request.layout, request.position));
          break;
        case "removeTitleBlock":
          applyEdit((session) => removeTitleBlock(session, request.layout));
          break;
        case "undo":
          performHistoryStep("undo");
          break;
        case "redo":
          performHistoryStep("redo");
          break;
        case "addEntities":
          applyNewEntities(request.entities, request.label);
          break;
        case "reorder":
          performReorder(request.direction);
          break;
      }
    },
    [
      applyMachineVisibility,
      saveCurrentAsTemplate,
      handleOpenFileRequest,
      handleCloseDocument,
      createNewDrawing,
      saveProject,
      openDxfExport,
      openPdfExport,
      openRecoveryList,
      handleFitDrawing,
      handleToggleMeasurementMode,
      handleToggleFullscreen,
      performHistoryStep,
      applyNewEntities,
      performReorder,
      confirmDiscardChanges,
      loadingProgress,
      appendCommandLog,
      applyEdit,
      visibleLayerNames,
      snapSettings,
      trackingSettings,
      handleTogglePickStyle,
      insertStyle,
      openBlockEditor,
      closeBlockEditor,
      backup,
      handleSelectionChange,
      cadModel,
      activeLayoutName,
    ],
  );

  /** GRID・SNAP・OSNAP のオン・オフ(ステータスバーのボタンと F7・F9・F3)。実行中のコマンドは、終わらせずに続ける */
  const handleToggleSnap = useCallback(
    (setting: SnapToggleSetting) => executeRequest({ type: "toggleSnapSetting", setting }),
    [executeRequest],
  );

  /** ORTHO・POLAR・OTRACK のオン・オフ(ステータスバーのボタンと F8・F10・F11)。実行中のコマンドは、終わらせずに続ける */
  const handleToggleTracking = useCallback(
    (setting: TrackingToggleSetting) => executeRequest({ type: "toggleTrackingSetting", setting }),
    [executeRequest],
  );

  /** コマンドの結果を反映する(メッセージの表示、実行中の状態、アプリへの依頼の実行)。echo は、入力した文字の表示 */
  const applyCommandResult = useCallback(
    (result: SessionResult<AppRequest>, echo?: string) => {
      const lines = echo === undefined ? result.messages : [`> ${echo}`, ...result.messages];
      appendCommandLog(lines);
      setActiveCommand(result.active);
      setCommandRevision((revision) => revision + 1);
      for (const request of result.requests) executeRequest(request);
    },
    [appendCommandLog, executeRequest],
  );
  useEffect(() => {
    applyCommandResultRef.current = applyCommandResult;
  }, [applyCommandResult]);

  /**
   * 外部参照のファイルを選んだ(Phase 23): ワーカーで読み込み、図面に合わせた名前を付けて、置く位置を聞くコマンド(XREFPLACE)を始める。
   * 図面に同じ中身(同じファイル名・同じ印)の外部参照があれば、それを置く(中身を共有する)。読み込みの間に図面が変わったら、置かない
   */
  /** 外部参照のファイルを読み込む。reloadName があれば、その外部参照の中身を差し替える(XRELOAD)。無ければ、置く(XATTACH → XREFPLACE) */
  const loadReferenceFile = useCallback(
    (file: File, reload?: { name: string; expected: CadReference | undefined }) => {
      const reloadName = reload?.name;
      const session = documentSessionRef.current;
      if (session === null) return;
      referenceLoadingRef.current = true;
      appendCommandLog([`外部参照「${file.name}」を読み込んでいます…`]);
      loadReferenceInWorker(file, "XREF")
        .then(({ reference, elapsedMs }) => {
          const current = documentSessionRef.current;
          if (current !== session || blockEditRef.current !== null) {
            appendCommandLog([`読み込みの間に、別の図面になった(またはブロック編集を始めた)ため、外部参照は${reloadName === undefined ? "置きませんでした" : "差し替えませんでした"}`]);
            return;
          }
          if (reloadName !== undefined) {
            appendCommandLog([`読み込みました(${reference.block.entities.length} 個の図形・${(elapsedMs / 1000).toFixed(1)} 秒)`]);
            applyEdit((editSession) => reloadReference(editSession, reloadName, reference, reload?.expected));
            return;
          }
          const existing = sameReferenceIn(current.document.references, reference.fileName, reference.fingerprint);
          const name = existing?.name ?? referenceNameFor(file.name, takenBlockNames(current.document));
          pendingReferenceRef.current = existing ?? { ...reference, name, block: { ...reference.block, name } };
          appendCommandLog([`外部参照「${name}」を読み込みました(${reference.block.entities.length} 個の図形・${(elapsedMs / 1000).toFixed(1)} 秒)`]);
          if (commandSession.active !== null) {
            appendCommandLog(["実行中のコマンドがあるため、XREFPLACE で置いてください"]);
            return;
          }
          applyCommandResultRef.current?.(commandSession.run("XREFPLACE"));
        })
        .catch((error: unknown) => {
          appendCommandLog([`外部参照を読み込めませんでした: ${error instanceof Error ? error.message : String(error)}`]);
        })
        .finally(() => {
          referenceLoadingRef.current = false;
        });
    },
    [appendCommandLog, applyEdit, commandSession],
  );
  useEffect(() => {
    loadReferenceFileRef.current = loadReferenceFile;
  }, [loadReferenceFile]);

  /** 図面差分(Phase 33): 比べる相手のファイルを読み、今の図面と比べる(ワーカー)。file = null なら、前に読んだ相手と比べ直す */
  const runDiff = useCallback(
    (file: File | null) => {
      const session = documentSessionRef.current;
      if (session === null) return;
      if (blockEditRef.current !== null) {
        appendCommandLog([IN_BLOCK_EDITOR_MESSAGE]);
        return;
      }
      if (diffBusyRef.current) return;
      const fileName = file?.name ?? diffView?.fileName ?? "";
      const document = session.document;
      const generation = diffGenerationRef.current;
      diffBusyRef.current = true;
      setDiffBusy(true);
      appendCommandLog([file === null ? "図面差分: 比べ直しています…" : `図面差分: 「${file.name}」を読み込み、比べています…`]);
      compareInWorker(file, document.entities)
        .then(({ diff, kind, loadMs, compareMs }) => {
          if (documentSessionRef.current !== session || blockEditRef.current !== null) {
            appendCommandLog(["比べている間に、別の図面になった(またはブロック編集を始めた)ため、結果は出しません"]);
            return;
          }
          if (diffGenerationRef.current !== generation) {
            // 比べている間に、差分を閉じた(ワーカーは依頼を順に処理するので、閉じたときの依頼で、読んだ相手も捨てる)
            appendCommandLog(["比べている間に、図面差分を閉じたため、結果は出しません"]);
            return;
          }
          if (file !== null) setDiffKinds(new Set(DIFF_KINDS));
          setDiffView({ fileName, fileKind: kind === "project" ? "プロジェクト" : kind === "dwg" ? "DWG" : "DXF", diff, base: document });
          appendCommandLog([`${diffSummary(diff, fileName)}・${((loadMs + compareMs) / 1000).toFixed(1)} 秒`]);
        })
        .catch((error: unknown) => {
          appendCommandLog([`図面差分: 比べられませんでした: ${error instanceof Error ? error.message : String(error)}`]);
        })
        .finally(() => {
          diffBusyRef.current = false;
          setDiffBusy(false);
        });
    },
    [appendCommandLog, diffView],
  );
  useEffect(() => {
    runDiffRef.current = runDiff;
  }, [runDiff]);
  const closeDiff = useCallback(() => {
    setDiffView(null);
    diffGenerationRef.current++;
    clearCompareWorker();
  }, []);

  /** グリップをクリックした: そのグリップを動かすコマンド(GRIPEDIT)を始める */
  const handleGripClick = useCallback(
    (grip: GripMark) => {
      pendingGripRef.current = { id: grip.entityId, index: grip.index, point: grip.point };
      setHotGrip(grip);
      applyCommandResult(commandSession.run("GRIPEDIT"));
    },
    [applyCommandResult, commandSession],
  );

  /** プロパティ欄からの編集(色・線種・線の太さ・線種尺度・値)。結果を、パネルにも、コマンドラインにも見せる */
  const handleSetStyleProperty = useCallback(
    (ids: readonly string[], change: StyleProperty) => runLayerEdit((session, editability) => setStyleProperty(session, editability, ids, change)),
    [runLayerEdit],
  );
  const handleSetGeometryProperty = useCallback(
    (id: string, field: GeometryField, value: number) => runLayerEdit((session, editability) => setGeometryProperty(session, editability, id, field, value)),
    [runLayerEdit],
  );
  // 属性(Phase 20d): 参照の値と、属性定義の設定
  const handleSetAttribute = useCallback(
    (id: string, tag: string, value: string) => runLayerEdit((session, editability) => setAttributeValues(session, editability, id, { [tag]: value })),
    [runLayerEdit],
  );
  // パラメトリックなブロック(Phase 27): 参照の L・W など
  const handleSetParameter = useCallback(
    (id: string, name: string, value: number) => runLayerEdit((session, editability) => setInsertParameters(session, editability, id, { [name]: value })),
    [runLayerEdit],
  );
  /** 駆動寸法の値(Phase 36。プロパティ欄。寸法の表示の単位、角度は度) */
  const drivingInputOf = useCallback(
    (id: string): number | null => {
      if (blockTableDocument === null || blockEditName !== null) return null;
      const constraint = drivingConstraintOf(blockTableDocument, id);
      const at = blockTableDocument.indexById.get(id);
      const dimension = at === undefined ? undefined : blockTableDocument.entities[at];
      if (constraint === null || constraint.value === undefined || dimension?.type !== "DIMENSION") return null;
      return drivingValueToInput(dimension, constraint.value);
    },
    [blockTableDocument, blockEditName],
  );
  const handleSetDrivingValue = useCallback(
    (id: string, value: number) =>
      runLayerEdit((session, editability) => {
        const at = session.document.indexById.get(id);
        const dimension = at === undefined ? undefined : session.document.entities[at];
        if (dimension === undefined || dimension.type !== "DIMENSION") return { ok: false, message: "寸法が見つかりません" };
        return setDrivingValue(session, editability, id, drivingValueFromInput(dimension, value));
      }),
    [runLayerEdit],
  );
  const handleSetAttributeDefinition = useCallback(
    (id: string, change: AttributeDefinitionChange) => runLayerEdit((session, editability) => setAttributeDefinition(session, editability, id, change)),
    [runLayerEdit],
  );

  /** 名前を指定してコマンドを動かす(ツールバーのボタンとショートカット用) */
  const runCommand = useCallback(
    (name: string) => {
      applyCommandResult(commandSession.run(name));
    },
    [applyCommandResult, commandSession],
  );

  /** ブロックの一覧のパネルの「挿入」: INSERT を始めて、ブロック名を答える(挿入点から、ふだんの INSERT と同じ) */
  const handleInsertFromPanel = useCallback(
    (name: string) => {
      setShowBlocks(false);
      applyCommandResult(commandSession.run("INSERT"));
      if (commandSession.active?.name === "INSERT" && commandSession.active.expect === "text") applyCommandResult(commandSession.submitText(name), name);
      commandInputRef.current?.focus();
    },
    [applyCommandResult, commandSession],
  );

  /** ライブラリのパネルの「挿入」: LIBINSERT を始めて、ブロック名を答える(図面に同じ名前があれば、どちらを使うか聞かれる) */
  const handleInsertFromLibrary = useCallback(
    (name: string) => {
      setShowLibrary(false);
      applyCommandResult(commandSession.run("LIBINSERT"));
      if (commandSession.active?.name === "LIBINSERT" && commandSession.active.expect === "text") applyCommandResult(commandSession.submitText(name), name);
      commandInputRef.current?.focus();
    },
    [applyCommandResult, commandSession],
  );

  /** 点の指示を済ませたあとの、入力欄の扱い。続けて入力を待つなら、座標を打てるように入力欄へ。終わったなら、ショートカット(F・M)が効くように外す */
  const focusCommandLineFor = useCallback((result: SessionResult<AppRequest>) => {
    if (result.active) commandInputRef.current?.focus();
    else commandInputRef.current?.blur();
  }, []);

  /**
   * 選択を待っている編集コマンド(MOVE など)で、Enter が押された: いまの選択を、コマンドへ渡す。
   * 選択を待っていなければ、false(何もしない)。続けて入力を待つなら、座標を打てるように入力欄へ。
   */
  const confirmSelectionStep = useCallback((): boolean => {
    if (commandSession.active?.expect !== "selection") return false;
    const result = commandSession.submitSelection([...selectedIdsRef.current]);
    applyCommandResult(result);
    focusCommandLineFor(result);
    return true;
  }, [applyCommandResult, commandSession, focusCommandLineFor]);

  const handleCommandSubmit = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      // 選択を待っている間の、空の Enter は、いまの選択を渡す(文字が入っているときは、コマンドの案内に任せる)
      if (trimmed === "" && confirmSelectionStep()) return;
      // ダイナミック入力: 数値だけ(例: 長さ 1500)を打った、または、Tab で確定した値があるときは、点に直して指示する。
      // 座標(1000,500 など)・キーワード・コマンド名・空のEnter(確定した値が無いとき)は、これまでどおりコマンドへ渡す
      const dynamic = dynamicRef.current;
      if (dynamic.mode === "absolute" || dynamic.mode === "polar") {
        const hasLocked = Object.keys(dynamic.locked).length > 0;
        const isPlainNumber = trimmed !== "" && (() => {
          const parsed = parseCoordinateInput(trimmed, null);
          return parsed.ok && parsed.kind === "distance";
        })();
        if (isPlainNumber || (trimmed === "" && hasLocked)) {
          const values: DynamicValues = { ...dynamic.locked };
          if (isPlainNumber) {
            const parsed = parseFieldText(dynamic.field, trimmed);
            if (!parsed.ok) {
              appendCommandLog([`> ${trimmed}`, parsed.error]);
              return;
            }
            values[dynamic.field] = parsed.value;
          }
          const echo = inputFieldsOf(dynamic.mode)
            .filter((field) => values[field] !== undefined)
            .map((field) => `${FIELD_LABELS[field]} ${formatDynamicValue(field, values[field] as number)}`)
            .join(", ");
          const resolved = resolveDynamicPoint(dynamic.mode, dynamic.base, dynamic.cursor, values);
          if (!resolved.ok) {
            appendCommandLog([`> ${echo}`, resolved.error]);
            return;
          }
          const result = commandSession.submitPoint(resolved.point);
          applyCommandResult(result, echo);
          focusCommandLineFor(result);
          return;
        }
      }
      applyCommandResult(commandSession.submitText(text), trimmed === "" ? undefined : trimmed);
    },
    [applyCommandResult, appendCommandLog, commandSession, focusCommandLineFor, confirmSelectionStep],
  );

  /** コマンドラインでの Tab: ダイナミック入力の、次(Shift+Tab なら前)の項目へ。打っていた値は、その項目の値として確定する */
  const handleCommandTab = useCallback(
    (text: string, backwards: boolean): boolean | "keep" => {
      const dynamic = dynamicRef.current;
      // 項目が1つだけ(数値だけを待つ段階)や、対象でない段階では、何もしない(ブラウザ標準の動き)
      if (dynamic.mode !== "absolute" && dynamic.mode !== "polar") return false;
      const trimmed = text.trim();
      let locked = dynamic.locked;
      if (trimmed !== "") {
        const parsed = parseFieldText(dynamic.field, trimmed);
        if (!parsed.ok) {
          // 読み取れない値は、確定せず、項目も動かさない。打った文字は残す(直せるように)
          appendCommandLog([`> ${trimmed}`, parsed.error]);
          return "keep";
        }
        locked = { ...locked, [dynamic.field]: parsed.value };
      }
      setDynamicState({ revision: dynamic.revision, locked, field: nextField(dynamic.mode, dynamic.field, backwards) });
      setDynamicTick((tick) => tick + 1);
      return true;
    },
    [appendCommandLog],
  );

  /** コマンドラインに打っている文字が変わった。カーソル付近の表示と、ゴム紐に反映する */
  const handleCommandTextChange = useCallback((text: string) => {
    setCommandText(text);
    setDynamicTick((tick) => tick + 1);
  }, []);

  const handleCommandCancel = useCallback(() => {
    applyCommandResult(commandSession.cancel());
  }, [applyCommandResult, commandSession]);

  // ---- レイアウト(Phase 24) ----

  /** モデル・レイアウトのタブを切り替える。実行中のコマンドは、タブをまたいで続けない(モデルと用紙では、点の座標の意味が違う) */
  const handleSwitchLayout = useCallback(
    (name: string | null) => {
      if (name === (activeLayout?.name ?? null)) return;
      layoutCanvasRef.current?.flush();
      if (commandSession.active !== null) applyCommandResult(commandSession.cancel());
      setActiveLayoutName(name);
      setSelectedViewportId(null);
    },
    [activeLayout, applyCommandResult, commandSession],
  );
  /** 表示中のレイアウトの変更(パネルから)。結果はコマンドラインにも出す */
  const layoutEdit = useCallback(
    (run: (session: DocumentSession, layout: string) => EditOutcome): EditOutcome => {
      const locked = layerTableLocked();
      if (locked !== null) return locked;
      const name = activeLayout?.name;
      if (name === undefined) return { ok: false, message: "レイアウトのタブではありません" };
      return runLayerEdit((session) => run(session, name));
    },
    [activeLayout, layerTableLocked, runLayerEdit],
  );
  const handlePageSetup = useCallback((paper: PaperSize, orientation: PaperOrientation) => layoutEdit((session, layout) => setPageSetup(session, layout, paper, orientation)), [layoutEdit]);
  const handleViewportScale = useCallback((id: string, scale: number) => layoutEdit((session, layout) => setViewportScale(session, layout, id, scale)), [layoutEdit]);
  const handleViewportLocked = useCallback((id: string, locked: boolean) => layoutEdit((session, layout) => setViewportLocked(session, layout, id, locked)), [layoutEdit]);
  const handleViewportLayerHidden = useCallback(
    (id: string, layer: string, hidden: boolean) => layoutEdit((session, layout) => setViewportLayerHidden(session, layout, id, layer, hidden)),
    [layoutEdit],
  );
  const handleViewportFit = useCallback((id: string) => layoutEdit((session, layout) => fitViewportToModel(session, layout, id, cadModel?.bounds ?? null)), [layoutEdit, cadModel]);
  const handleViewportDelete = useCallback((id: string) => layoutEdit((session, layout) => deleteViewport(session, layout, id)), [layoutEdit]);
  const handleLayoutPrintStyle = useCallback((name: string) => layoutEdit((session, layout) => setLayoutPrintStyle(session, layout, name)), [layoutEdit]);
  // 図枠・表題欄(Phase 26)
  const handlePlaceTitleBlock = useCallback(
    (choice: TitleBlockChoice): EditOutcome => {
      if (choice.kind !== "library") return layoutEdit((session, layout) => placeTitleBlock(session, layout, choice));
      const entry = findEntry(libraryEntriesRef.current, choice.name);
      if (entry === undefined) return { ok: false, message: `ライブラリにブロック「${choice.name}」がありません` };
      return layoutEdit((session, layout) => placeTitleBlock(session, layout, { kind: "library", entry }));
    },
    [layoutEdit],
  );
  const titleBlockChoices = useMemo(
    () => ({
      blocks: (blockTableDocument?.blocks ?? []).map((block) => block.name).filter((name) => name !== STANDARD_TITLE_BLOCK_NAME),
      library: blockLibrary.entries.map((entry) => entry.name).filter((name) => !(blockTableDocument?.blocks ?? []).some((block) => block.name.toUpperCase() === name.toUpperCase())),
    }),
    [blockTableDocument, blockLibrary.entries],
  );
  const titleBlockManualTags = useMemo((): ManualTag[] => {
    const titleBlock = activeLayout?.titleBlock;
    if (titleBlock === undefined || blockTableDocument === null) return [];
    const block = getBlock(blockTableDocument, titleBlock.block);
    if (block === undefined) return [];
    return attributeDefinitionsOf(block)
      .filter((definition) => !isLinkedTag(definition.tag))
      .map((definition) => ({ tag: definition.tag, prompt: definition.prompt, value: titleBlock.attributes?.[definition.tag] ?? definition.defaultValue }));
  }, [activeLayout, blockTableDocument]);
  // レイアウトの用紙の上に描く表題欄(案件情報を入れた、ブロックの参照)
  const layoutPaperModel = useMemo(() => (activeLayout === null || blockTableDocument === null ? null : paperModelFor(blockTableDocument, activeLayout)), [activeLayout, blockTableDocument]);
  // 設備一覧(Phase 31)の設定の変更(Undo できる)。ブロック編集中は断る(図面の設定のため)
  const handleChangeEquipmentList = useCallback(
    (next: EquipmentListSettings, label: string) => layerTableLocked() ?? runLayerEdit((session) => setEquipmentList(session, next, label)),
    [layerTableLocked, runLayerEdit],
  );
  /** 設備一覧の行のクリック: その参照を選び(選べる参照だけ)、画面に入るように表示する(モデルのタブのとき) */
  const handleShowEquipmentRow = useCallback(
    (ids: readonly string[], panel: DOMRect | null) => {
      const session = documentSessionRef.current;
      const model = cadModel;
      if (session === null || model === null || blockEditRef.current !== null) return;
      const document = session.document;
      const selectable = ids.filter((id) => {
        const index = document.indexById.get(id);
        if (index === undefined) return false;
        const entity = document.entities[index];
        const layer = document.layers[document.layerIndexByName.get(entity.layer) ?? -1];
        return layer !== undefined && layer.visible && layer.locked !== true && !isLockedXref(entity) && !(entity.type === "INSERT" && (entity.xref?.hidden === true || entity.machineHidden === true));
      });
      handleSelectionChange(new Set(selectable));
      if (selectable.length === 0) appendCommandLog(["設備一覧: 非表示・ロックのレイヤーにあるため、選べませんでした"]);
      if (layoutCanvasRef.current !== null) {
        appendCommandLog(["設備一覧: 表示を合わせるには、モデルのタブで行をクリックしてください"]);
        return;
      }
      const wanted = new Set(ids);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < model.entities.length; i++) {
        if (!wanted.has(model.entities[i].id)) continue;
        const o = i * 4;
        const [x0, y0, x1, y1] = [model.entityBounds[o], model.entityBounds[o + 1], model.entityBounds[o + 2], model.entityBounds[o + 3]];
        if (!(Number.isFinite(x0) && Number.isFinite(y0) && Number.isFinite(x1) && Number.isFinite(y1))) continue;
        minX = Math.min(minX, x0);
        minY = Math.min(minY, y0);
        maxX = Math.max(maxX, x1);
        maxY = Math.max(maxY, y1);
      }
      if (!(minX <= maxX && minY <= maxY)) return;
      // まわりも少し見えるように、広げて表示する。パネルで隠れない所に表示する
      const pad = Math.max(maxX - minX, maxY - minY) * 0.5 + 500;
      cadCanvasRef.current?.fitToBounds({ min: { x: minX - pad, y: minY - pad }, max: { x: maxX + pad, y: maxY + pad } }, panel);
    },
    [cadModel, handleSelectionChange, appendCommandLog],
  );
  /** 図面差分の行をクリックした: 今の図面の図形なら選び、その場所(相手の図形も含む)へ寄せる。パネルで隠れない所に表示する */
  const handleShowDiffItem = useCallback(
    (item: DiffItem, panel: DOMRect | null) => {
      const session = documentSessionRef.current;
      const model = cadModel;
      if (session === null || model === null || blockEditRef.current !== null) return;
      let selected: string[] = [];
      if (item.currentId !== null) {
        const document = session.document;
        const index = document.indexById.get(item.currentId);
        const entity = index === undefined ? undefined : document.entities[index];
        const layer = entity === undefined ? undefined : document.layers[document.layerIndexByName.get(entity.layer) ?? -1];
        const selectable =
          entity !== undefined && layer !== undefined && layer.visible && layer.locked !== true && !isLockedXref(entity) && !(entity.type === "INSERT" && (entity.xref?.hidden === true || entity.machineHidden === true));
        if (selectable) selected = [item.currentId];
        else appendCommandLog(["図面差分: 非表示・ロックのレイヤーにある図形のため、選べませんでした"]);
      }
      handleSelectionChange(new Set(selected));
      if (layoutCanvasRef.current !== null) {
        appendCommandLog(["図面差分: 表示を合わせるには、モデルのタブで行をクリックしてください"]);
        return;
      }
      const bounds = diffItemBounds(item, model);
      if (bounds === null) return;
      // まわりも少し見えるように、広げて表示する
      const pad = Math.max(bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y) * 0.5 + 500;
      cadCanvasRef.current?.fitToBounds({ min: { x: bounds.min.x - pad, y: bounds.min.y - pad }, max: { x: bounds.max.x + pad, y: bounds.max.y + pad } }, panel);
    },
    [cadModel, handleSelectionChange, appendCommandLog],
  );
  const handleSaveProjectInfo = useCallback((patch: ProjectInfoPatch) => layerTableLocked() ?? runLayerEdit((session) => setProjectInfo(session, patch)), [layerTableLocked, runLayerEdit]);
  // 改訂(REVISION。Phase 32)の編集。ブロック編集中は断る(図面の表ではないため)
  const handleAddRevision = useCallback((patch: RevisionPatch) => layerTableLocked() ?? runLayerEdit((session) => addRevision(session, todayText(new Date()), patch)), [layerTableLocked, runLayerEdit]);
  const handleUpdateRevision = useCallback((index: number, patch: RevisionPatch) => layerTableLocked() ?? runLayerEdit((session) => updateRevision(session, index, patch)), [layerTableLocked, runLayerEdit]);
  const handleDeleteRevision = useCallback((index: number) => layerTableLocked() ?? runLayerEdit((session) => deleteRevision(session, index)), [layerTableLocked, runLayerEdit]);
  const handleMoveRevision = useCallback((index: number, delta: -1 | 1) => layerTableLocked() ?? runLayerEdit((session) => moveRevision(session, index, delta)), [layerTableLocked, runLayerEdit]);
  // 印刷スタイル(PRINTSTYLE。Phase 25)の編集。ブロック編集中は断る(図面の表ではないため)
  const printStyleEdit = useCallback(
    <T extends EditOutcome>(run: (session: DocumentSession) => T): T | EditOutcome => {
      setPrintStyleNotice(null);
      const locked = layerTableLocked();
      if (locked !== null) return locked;
      let result: T | null = null;
      const outcome = runLayerEdit((session) => (result = run(session)));
      return result ?? outcome;
    },
    [layerTableLocked, runLayerEdit],
  );
  const handleCreatePrintStyle = useCallback((base: string) => printStyleEdit((session) => createPrintStyle(session, base)), [printStyleEdit]);
  const handleRenamePrintStyle = useCallback((from: string, to: string) => printStyleEdit((session) => renamePrintStyle(session, from, to)), [printStyleEdit]);
  const handleDeletePrintStyle = useCallback((name: string) => printStyleEdit((session) => deletePrintStyle(session, name)), [printStyleEdit]);
  const handleUpdatePrintStyle = useCallback((name: string, patch: PrintStylePatch) => printStyleEdit((session) => updatePrintStyle(session, name, patch)), [printStyleEdit]);
  const handlePrintStyleLayerRule = useCallback(
    (name: string, layer: string, patch: { lineWeight?: number | null; plot?: boolean }) => printStyleEdit((session) => setPrintStyleLayerRule(session, name, layer, patch)),
    [printStyleEdit],
  );
  /** ほかのプロジェクトファイルの印刷スタイルを取り込む(ファイルを選ぶ → スタイルだけを読む → 1 つの変更で入れる) */
  const handleImportPrintStyles = useCallback(() => {
    // 取り込みは、ファイルを選び始めたときの図面に入れる(読み終わるまでに図面が変わったら、入れない)
    const startedWith = documentSessionRef.current;
    const input = window.document.createElement("input");
    input.type = "file";
    input.accept = PROJECT_FILE_EXTENSION;
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file === undefined) return;
      if (file.size > MAX_PRINT_STYLE_SOURCE_BYTES) {
        const message = `ファイルが大きすぎます(${Math.round(file.size / 1024 / 1024)}MB。印刷スタイルの取り込みは ${MAX_PRINT_STYLE_SOURCE_BYTES / 1024 / 1024}MB までのファイルから)`;
        appendCommandLog([message]);
        setPrintStyleNotice(message);
        return;
      }
      void file.arrayBuffer().then(
        (buffer) => {
          const session = documentSessionRef.current;
          if (session === null) return;
          if (session !== startedWith) {
            const message = "ファイルを読んでいる間に図面が変わったため、印刷スタイルを取り込みませんでした";
            appendCommandLog([message]);
            setPrintStyleNotice(message);
            return;
          }
          let outcome: EditOutcome;
          try {
            const read = readPrintStylesFromProject(new Uint8Array(buffer), new Set(session.document.layers.map((layer) => layer.name)));
            outcome = printStyleEdit((target) => importPrintStyles(target, read.styles, read.droppedLayerRules));
          } catch (error) {
            outcome = { ok: false, message: `印刷スタイルを取り込めませんでした: ${error instanceof Error ? error.message : String(error)}` };
            appendCommandLog([outcome.message]);
          }
          setPrintStyleNotice(outcome.message);
        },
        (error: unknown) => {
          const message = `ファイルを読めませんでした: ${error instanceof Error ? error.message : String(error)}`;
          appendCommandLog([message]);
          setPrintStyleNotice(message);
        },
      );
    });
    input.click();
  }, [appendCommandLog, printStyleEdit]);
  /** ビューポートの中の操作(ホイール・ドラッグ)を、図面に入れる(操作のひと続きごとに、Undo の1段階) */
  const handleViewportViewChange = useCallback(
    (layoutName: string, base: CadViewport, view: { viewCenter: Point2D; scale: number }) => {
      if (layerTableLocked() !== null) return;
      runLayerEdit((session) => {
        // 操作を始めたときのレイアウトに、同じビューポートがいまもあるときだけ入れる(別の図面・別のレイアウト・変わったビューポートには入れない)
        const layout = getLayout(session.document, layoutName);
        if (layout === undefined || !layout.viewports.includes(base)) return { ok: false, message: `ビューポート ${base.id} の表示の変更は、図面が変わったため入れませんでした` };
        return updateViewport(session, layout.name, base.id, view, `ビューポート ${base.id} の表示を変更`);
      });
    },
    [layerTableLocked, runLayerEdit],
  );
  const handleLayoutMessage = useCallback((message: string) => appendCommandLog([message]), [appendCommandLog]);
  const handleCreateLayoutFromUi = useCallback(() => {
    // 作ったレイアウトのタブに移るので、モデルのコマンドは終わらせる(用紙の点を、モデルの点として受け取らないように)
    if (commandSession.active !== null) applyCommandResult(commandSession.cancel());
    executeRequest({ type: "createLayout" });
  }, [applyCommandResult, commandSession, executeRequest]);
  const handleRenameLayoutFromPanel = useCallback(
    (from: string, to: string): EditOutcome => {
      const locked = layerTableLocked();
      if (locked !== null) return locked;
      let renamed: string | null = null;
      const outcome = runLayerEdit((session) => {
        const index = session.document.layouts.findIndex((layout) => layout.name === from);
        const result = renameLayout(session, from, to);
        if (result.ok && index >= 0) renamed = session.document.layouts[index].name;
        return result;
      });
      if (renamed !== null && activeLayoutName === from) setActiveLayoutName(renamed);
      return outcome;
    },
    [activeLayoutName, layerTableLocked, runLayerEdit],
  );
  const handleCopyLayoutFromPanel = useCallback((name: string) => layerTableLocked() ?? runLayerEdit((session) => copyLayout(session, name)), [layerTableLocked, runLayerEdit]);
  const handleDeleteLayoutFromPanel = useCallback(
    (name: string) => {
      if (name === activeLayoutName) layoutCanvasRef.current?.flush();
      return layerTableLocked() ?? runLayerEdit((session) => deleteLayout(session, name));
    },
    [activeLayoutName, layerTableLocked, runLayerEdit],
  );

  /** 文字の入力パネルで確定した文字を、コマンドへ渡す(空・長すぎるときは、コマンドが理由を出して、同じ段階で待つ) */
  const handleTextEditorSubmit = useCallback(
    (text: string) => {
      const result = commandSession.submitText(text);
      applyCommandResult(result);
      focusCommandLineFor(result);
    },
    [applyCommandResult, commandSession, focusCommandLineFor],
  );

  /** 図面のクリックで点が指示された */
  const handlePointPick = useCallback(
    (worldPoint: Point2D, pickToleranceWorld: number) => {
      pickToleranceRef.current = pickToleranceWorld;
      // 打っている値・確定した値があるときは、ゴム紐に見えているとおりの点を指示する(クリックは、向きなどを決める)
      const d = dynamicRef.current;
      const point = applyTypedValues(d.mode, d.base, worldPoint, d.locked, d.field, d.text) ?? worldPoint;
      const result = commandSession.submitPoint(point);
      applyCommandResult(result);
      focusCommandLineFor(result);
    },
    [applyCommandResult, commandSession, focusCommandLineFor],
  );

  // 書き出し・印刷スタイルの画面を開いているか(図面のショートカットを止める)
  const modalOpen = pdfExport !== null || showPrintStyles || dxfExport !== null || showProjectInfo;

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      // 書き出し・印刷スタイルの画面(モーダル)を開いている間は、図面のショートカットを使わない(Esc などは画面が受け取る)
      if (modalOpen) return;
      // F3・F7・F9(Snap の切り替え)は、文字ではないので、コマンドラインに打っている最中でも効く。実行中のコマンドは終わらせない
      const snapSetting = SNAP_FUNCTION_KEYS[event.key];
      if (snapSetting !== undefined && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        // 押し続けたときのキーの繰り返しでは、切り替えない(繰り返しの回数で、最終的な状態が変わらないように)
        if (isDocumentOpen && !event.repeat) handleToggleSnap(snapSetting);
        return;
      }
      const trackingSetting = TRACKING_FUNCTION_KEYS[event.key];
      if (trackingSetting !== undefined && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        if (isDocumentOpen && !event.repeat) handleToggleTracking(trackingSetting);
        return;
      }
      // Ctrl+S = 上書き保存、Ctrl+Shift+S = 名前を付けて保存(Phase 21)。ブラウザの「ページを保存」は出さない。実行中のコマンドは終わらせない
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (isDocumentOpen && !event.repeat) executeRequest({ type: "saveProject", saveAs: event.shiftKey });
        return;
      }
      // Ctrl+P = PDF に書き出す(PLOT。Phase 25)。ブラウザの印刷の画面は出さない
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "p") {
        event.preventDefault();
        if (isDocumentOpen && !event.repeat && commandSession.active === null) runCommand("PLOT");
        return;
      }
      // 入力欄に文字を打っているときは、ショートカットとして扱わない(コマンドラインへの「f」で全体表示しないように)
      if (isTypingTarget(event.target)) return;
      // コマンドが数値を待っているときの、数字・小数点・マイナスのキーは、コマンドラインへ移して打ち始める
      // (カーソル付近の表示に、打っている値が映る)。フォーカスだけを移し、キーの入力は入力欄に入る
      if (
        /^[0-9.-]$/.test(event.key) &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        dynamicModeOf(commandSession.active) !== null
      ) {
        commandInputRef.current?.focus();
        return;
      }
      // Ctrl+Shift+A: グループ単位の選択の、オン・オフ(PICKSTYLE。Phase 19)。実行中のコマンドは、終わらせない
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toUpperCase() === "A") {
        if (!isDocumentOpen) return;
        event.preventDefault();
        handleTogglePickStyle();
        return;
      }
      // クリップボードのキー(Phase 20c)。コマンドの実行中は、何もしない(入力欄に文字を打っているときは、ここへ来ないので、文字のコピーは妨げない)
      const clipboardCommand = clipboardShortcutOf(event);
      if (clipboardCommand !== null) {
        if (!isDocumentOpen || commandSession.active !== null) return;
        event.preventDefault();
        runCommand(clipboardCommand);
        return;
      }
      const historyShortcut = historyShortcutOf(event);
      if (historyShortcut !== null) {
        if (!isDocumentOpen) return;
        event.preventDefault();
        // コマンドが入力を待っている間は、図面を戻さない。ただし作図中のCtrl+Zは、「1点戻す(U)」として働く
        const active = commandSession.active;
        if (active !== null) {
          if (historyShortcut === "undo" && active.keywords.includes("U")) {
            applyCommandResult(commandSession.submitKeyword("U"));
          }
          return;
        }
        runCommand(historyShortcut === "undo" ? "UNDO" : "REDO");
        return;
      }
      if (event.key === "Escape") {
        // 食い違う拘束の強調も消す(Phase 37)
        setConstraintConflict(null);
        // コマンドの実行中は、コマンドの取り消しだけを行う(測定の終了・選択の解除は、次のEscで)
        if (commandSession.active) {
          applyCommandResult(commandSession.cancel());
          return;
        }
        if (isMeasurementMode) setIsMeasurementMode(false);
        setSelectedEntityIds(new Set());
        setSelectedMeasurementId(null);
      } else if ((event.key === "Delete" || event.key === "Backspace") && selectedMeasurementId) {
        event.preventDefault();
        handleDeleteMeasurement(selectedMeasurementId);
      } else if (
        event.key === "Delete" &&
        isDocumentOpen &&
        !commandSession.active &&
        selectedIdsRef.current.size > 0 &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        // 選択中の図形を削除する(DELETE コマンドと同じ。Undo で戻せる)。入力欄に文字を打っているときは、ここへ来ない
        event.preventDefault();
        runCommand("DELETE");
      } else if (event.key === "o" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        if (isDocumentOpen) runCommand("OPEN");
      } else if (event.key === "f" && isDocumentOpen) {
        runCommand("FIT");
      } else if (event.key === "m" && isDocumentOpen) {
        runCommand("MEASURE");
      } else if (
        event.key === "Enter" &&
        isDocumentOpen &&
        event.target === document.body &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault();
        if (commandSession.active?.expect === "selection") {
          // 選択を待っている編集コマンドのEnterは、いまの選択の確定
          confirmSelectionStep();
        } else if (commandSession.active?.acceptsEnter) {
          // 作図中(点の指示を待っていて、Enterで終われる)のEnterは、作図の終了
          applyCommandResult(commandSession.submitText(""));
        } else {
          // Enterキーで、コマンドラインの入力欄へ移る
          commandInputRef.current?.focus();
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    modalOpen,
    isDocumentOpen,
    isMeasurementMode,
    selectedMeasurementId,
    commandSession,
    applyCommandResult,
    runCommand,
    handleDeleteMeasurement,
    handleToggleSnap,
    handleToggleTracking,
    confirmSelectionStep,
    handleTogglePickStyle,
    executeRequest,
  ]);

  /** コマンドラインの入力欄でのCtrl+Z。作図中なら「1点戻す(U)」として受け取る。受け取れないときは false(入力欄の文字の取り消し) */
  const handleCommandLineUndoShortcut = useCallback((): boolean => {
    const active = commandSession.active;
    if (active === null || !active.keywords.includes("U")) return false;
    applyCommandResult(commandSession.submitKeyword("U"));
    return true;
  }, [applyCommandResult, commandSession]);

  /**
   * 作図中のゴム紐(カーソル位置に応じた仮の図形)。図面のデータは変えない。
   * ダイナミック入力で値を打っている(または確定した)ときは、その値を反映した点を使う(例: 長さを打つと、その長さの線が見える)
   */
  const getPreview = useCallback(
    (worldPoint: Point2D) => {
      const d = dynamicRef.current;
      const point = applyTypedValues(d.mode, d.base, worldPoint, d.locked, d.field, d.text) ?? worldPoint;
      return commandSession.previewAt(point);
    },
    [commandSession],
  );

  // カーソル付近の表示が、はみ出さずに収まる範囲(図面の表示領域の大きさ)
  useEffect(() => {
    const element = canvasAreaRef.current;
    if (!element) return;
    const update = () => setCanvasAreaSize({ width: element.clientWidth, height: element.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [isDocumentOpen]);

  // 未保存の変更があるまま(または、描きかけの図形があるまま)、ページを閉じる・再読み込みしようとしたときに、ブラウザの確認を出す
  const hasUnsavedWork = sessionState.isDirty || (activeCommand?.hasPendingChanges ?? false);
  useEffect(() => {
    if (!hasUnsavedWork) return;
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedWork]);

  // Windows アプリ(Phase 30b)では、ウィンドウを閉じるときに beforeunload の確認が出ない。
  // 閉じる操作を受け取り、未保存の変更(または描きかけの図形)があれば、確かめてから閉じる。Web 版では何もしない
  const hasUnsavedWorkRef = useRef(hasUnsavedWork);
  useEffect(() => {
    hasUnsavedWorkRef.current = hasUnsavedWork;
  }, [hasUnsavedWork]);
  // 見張りは、アプリの間ずっと 1 つ(backupSnapshot は変わらない関数なので、登録し直しの隙間は出ない)
  useEffect(
    () =>
      watchDesktopWindowClose(
        () => {
          // いまの状態を、ドキュメントから直接も読む(画面の状態は、同じ処理の中で変えた直後は、まだ古いことがある)
          if (!hasUnsavedWorkRef.current && !(backupSnapshot()?.isDirty ?? false)) return true;
          return window.confirm("未保存の変更があります。アプリを閉じると、変更は失われます(保存するには、キャンセルして Ctrl+S)。閉じますか?");
        },
        // 確認を用意できなかったときは、確認なしに閉じてしまうことを知らせる(自動バックアップは働く)
        () => appendCommandLog(["注意: ウィンドウを閉じる前の確認を用意できませんでした。閉じる前に、必ず保存してください(自動バックアップは働いています)"]),
      ),
    [backupSnapshot, appendCommandLog],
  );

  // 起動したとき、前回、未保存の変更を残したまま終わった作業があれば、復元するか尋ねる(Phase 21。要件 #95)
  useEffect(() => {
    let cancelled = false;
    findRecoverableSessions()
      .then((sessions) => {
        if (!cancelled && sessions.length > 0) setRecovery((previous) => previous ?? { mode: "startup", sessions });
      })
      .catch((error: unknown) => console.warn("[App] failed to look for backups", error));
    return () => {
      cancelled = true;
    };
  }, []);

  // 未保存の変更があれば、5 分ごとに自動バックアップする(30 秒ごとに確かめる)。ページを閉じるときは、正しく閉じた印を付ける
  useEffect(() => {
    const timer = window.setInterval(() => backup.tick(), 30_000);
    const handlePageHide = () => backup.pageHide(backupSnapshot()?.isDirty ?? false);
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, [backup, backupSnapshot]);

  const dxfExportDialog = dxfExport && (
    <DxfExportDialog
      initialVersion={dxfExport.initialVersion}
      precheck={dxfExport.precheck}
      references={dxfExport.references}
      xrefWarnings={dxfExport.xrefWarnings}
      layoutCount={dxfExport.layoutCount}
      onExport={(version, mode, xrefModes) => void runDxfExport(version, mode, xrefModes)}
      onCancel={() => setDxfExport(null)}
    />
  );

  const pdfExportDialog = pdfExport && (
    <PdfExportDialog
      layouts={pdfExport.layouts}
      activeLayout={pdfExport.activeLayout}
      printStyleNames={pdfExport.printStyleNames}
      initialModel={modelPlot}
      initialFrames={pdfFrames}
      onExport={(selection) => void runPdfExport(selection)}
      onCancel={() => setPdfExport(null)}
      onOpenPrintStyles={() => {
        setPdfExport(null);
        setPrintStyleNotice(null);
        setShowPrintStyles(true);
      }}
    />
  );

  const printStylePanel = showPrintStyles && (
    <PrintStylePanel
      styles={printStyles}
      layers={layers.map((layer) => layer.name)}
      editable={isDocumentEditable && loadingProgress === null && blockEditName === null}
      onCreate={handleCreatePrintStyle}
      onRename={handleRenamePrintStyle}
      onDelete={handleDeletePrintStyle}
      onUpdate={handleUpdatePrintStyle}
      onLayerRule={handlePrintStyleLayerRule}
      onImport={handleImportPrintStyles}
      onClose={() => setShowPrintStyles(false)}
      externalMessage={printStyleNotice}
    />
  );

  const projectInfoDialog = showProjectInfo && blockTableDocument !== null && (
    <ProjectInfoDialog
      info={blockTableDocument.projectInfo}
      editable={isDocumentEditable && loadingProgress === null && blockEditName === null}
      sampleLayout={activeLayout}
      onSave={handleSaveProjectInfo}
      onClose={() => setShowProjectInfo(false)}
    />
  );

  const revisionDialog = showRevisions && blockTableDocument !== null && (
    <RevisionDialog
      revisions={blockTableDocument.revisions}
      infoRevision={blockTableDocument.projectInfo.revision}
      editable={isDocumentEditable && loadingProgress === null && blockEditName === null}
      defaults={revisionDefaults(blockTableDocument, todayText(new Date()))}
      onAdd={handleAddRevision}
      onUpdate={handleUpdateRevision}
      onDelete={handleDeleteRevision}
      onMove={handleMoveRevision}
      onClose={() => setShowRevisions(false)}
    />
  );

  const recoveryDialog = recovery && (
    <RecoveryDialog mode={recovery.mode} sessions={recovery.sessions} onRestore={restoreBackup} onDiscard={discardBackupSession} onClose={() => setRecovery(null)} />
  );

  // 開発サーバーのときだけ、E2Eテスト用の入口(window.__cadDev)を用意する。本番ビルドには含まれない
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    let cancelled = false;
    let dispose: (() => void) | null = null;
    import("./devHooks").then((module) => {
      if (cancelled) return;
      dispose = module.installDevHooks({ getSession: () => documentSessionRef.current, backupNow: () => backup.backup("interval"), getDiff: () => devDiffRef.current, getConstraintConflict: () => (constraintConflictRef.current === null ? null : [...constraintConflictRef.current]) });
    });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [backup]);

  useEffect(() => {
    return () => terminateWorker();
  }, [terminateWorker]);

  // テンプレートのパネル(Phase 28c)。スタート画面と、図面を開いているときの両方で出す
  const templatePanel = showTemplates ? (
    <TemplatePanel
      userTemplates={templates.records.map((record) => ({ name: record.name, savedAt: record.savedAt }))}
      storageAvailable={templates.status !== "memory"}
      loading={templates.status === "loading"}
      onCreateBuiltin={handleCreateBuiltinTemplate}
      onCreateUser={handleCreateUserTemplate}
      onCreateFromFile={handleCreateTemplateFromFile}
      onRename={(from, to) => templates.rename(from, to)}
      onDelete={(name) => templates.remove(name)}
      onExport={handleExportTemplate}
      onImport={handleImportTemplate}
      onClose={() => setShowTemplates(false)}
    />
  ) : null;

  if (!isDocumentOpen) {
    return (
      <>
        <StartScreen
          recentFiles={recentFiles}
          errorMessage={errorMessage}
          onFileSelected={(file) => void handleFileSelected(file)}
          onBrowse={canWriteFiles() ? handleOpenFileRequest : undefined}
          onNew={createNewDrawing}
          onTemplates={() => setShowTemplates(true)}
        />
        {templatePanel}
        {recoveryDialog}
        {dxfExportDialog}
        {loadingProgress && loadStartedAt !== null && (
          <LoadingOverlay
            stage={loadingProgress.stage}
            entityCount={loadingProgress.entityCount}
            startedAt={loadStartedAt}
          />
        )}
      </>
    );
  }

  return (
    <div className="app-cad-layout">
      <input
        ref={openFileInputRef}
        type="file"
        accept=".dxf,.dwg,.cadproj"
        style={{ display: "none" }}
        onChange={handleOpenFileInputChange}
      />
      {templatePanel}
      {recoveryDialog}
      {dxfExportDialog}
      {pdfExportDialog}
      {printStylePanel}
      {projectInfoDialog}
      {revisionDialog}
      <Toolbar
        isDocumentOpen={isDocumentOpen}
        isMeasurementMode={isMeasurementMode}
        isEditable={isDocumentEditable}
        canUndo={sessionState.canUndo}
        canRedo={sessionState.canRedo}
        activeCommandName={activeCommand?.name ?? null}
        onDraw={runCommand}
        onUndo={() => runCommand("UNDO")}
        onRedo={() => runCommand("REDO")}
        onOpenFile={() => runCommand("OPEN")}
        onCloseDocument={() => runCommand("CLOSE")}
        onToggleMeasurementMode={() => runCommand("MEASURE")}
        onFitDrawing={() => runCommand("FIT")}
        onToggleFullscreen={() => runCommand("FULLSCREEN")}
      />
      <div className="app-cad-layout__body">
        <ResizablePanel
          side="left"
          width={leftWidth}
          collapsed={leftCollapsed}
          onWidthChange={setLeftWidth}
          onCollapsedChange={setLeftCollapsed}
        >
          <LayerPanel
            layers={layers}
            currentLayerName={activeLayerName}
            onToggleVisibility={handleToggleLayerVisibility}
            onSelectCurrent={setCurrentLayerName}
            onManage={isDocumentEditable ? () => setLayerPanelTab("layers") : undefined}
            onToggleLock={isDocumentEditable ? handleToggleLayerLock : undefined}
          />
        </ResizablePanel>

        <div className="app-cad-layout__canvas-area" ref={canvasAreaRef}>
          <CadCanvas
            ref={cadCanvasRef}
            model={cadModel}
            drawingKey={drawingKey}
            layers={layers}
            selectedEntityIds={selectedEntityIds}
            selectionEnabled={!isMeasurementMode}
            measurementModeEnabled={isMeasurementMode}
            pointPickEnabled={activeCommand?.expect === "point"}
            pointPickRaw={activeCommand?.rawPoints === true}
            measurements={measurements}
            selectedMeasurementId={selectedMeasurementId}
            onSelectionChange={handleSelectionChange}
            onMeasurementComplete={handleMeasurementComplete}
            onMeasurementSelect={handleMeasurementSelect}
            onPointPick={handlePointPick}
            getPreview={getPreview}
            previewRevision={commandRevision + dynamicTick}
            overlayLines={machineGuideLines}
            diffMarks={diffMarks}
            constraintMarks={constraintMarks}
            snapSettings={snapSettings}
            snapFromPoint={activeCommand?.basePoint ?? null}
            trackingSettings={trackingSettings}
            trackingResetKey={commandRevision}
            onCursorMove={handleCursorMove}
            grips={gripMarks}
            hotGrip={activeCommand?.name === "GRIPEDIT" ? hotGrip : null}
            onGripClick={handleGripClick}
          />
          {activeLayout !== null && (
            <LayoutCanvas
              ref={layoutCanvasRef}
              layout={activeLayout}
              model={cadModel}
              paper={layoutPaperModel}
              layers={layers}
              selectedViewportId={shownViewportId}
              onSelectViewport={setSelectedViewportId}
              onViewportViewChange={handleViewportViewChange}
              onMessage={handleLayoutMessage}
              pointPickEnabled={activeCommand?.expect === "point"}
              onPointPick={handlePointPick}
              getPreview={getPreview}
              previewRevision={commandRevision + dynamicTick}
              onCursorMove={handleCursorMove}
            />
          )}
          {dynamicMode !== null && (
            <DynamicInput
              mode={dynamicMode}
              // 打っている値・確定した値を当てはめた点(ゴム紐・クリックでの指示と同じ点)。表示専用の項目も、これに合わせる
              cursor={applyTypedValues(dynamicMode, activeCommand?.basePoint ?? null, cursorWorld, dynamicLocked, dynamicField, commandText)}
              screen={cursorScreen}
              base={activeCommand?.basePoint ?? null}
              locked={dynamicLocked}
              field={dynamicField}
              typedText={commandText}
              showCursorValues={activeCommand?.expect === "point"}
              area={canvasAreaSize}
            />
          )}
          {activeCommand?.textEditor != null && (
            <TextInputPanel
              key={commandRevision}
              title={activeCommand.prompt}
              multiline={activeCommand.textEditor.multiline}
              initial={activeCommand.textEditor.initial}
              onSubmit={handleTextEditorSubmit}
              onCancel={handleCommandCancel}
            />
          )}
          {layerPanelTab !== null && (
            <LayerManagerPanel
              layers={layers}
              lineTypes={lineStyle.lineTypes}
              ltScale={lineStyle.ltScale}
              currentLayerName={activeLayerName}
              selectedCount={selectedEntityIds.size}
              tab={layerPanelTab}
              onTabChange={setLayerPanelTab}
              onCreate={handleCreateLayer}
              onEdit={handleEditLayer}
              onRename={handleRenameLayer}
              onDelete={handleDeleteLayer}
              onMoveSelected={handleMoveSelectedToLayer}
              onSetLtScale={handleSetLtScale}
              onSetLocked={handleSetLayerLocked}
              onClose={() => setLayerPanelTab(null)}
            />
          )}
          {showGroups && (
            <GroupPanel
              groups={groups}
              pickStyle={pickStyle}
              onSelect={handleSelectGroup}
              onRename={handleRenameGroup}
              onUngroup={handleUngroupFromPanel}
              onTogglePickStyle={handleTogglePickStyle}
              onClose={() => setShowGroups(false)}
            />
          )}
          {showMachines && (
            <MachinePanel
              machines={machineRows}
              guides={machineGuides}
              onSetShown={handleSetMachineShown}
              onAlign={handleAlignMachine}
              onSelect={handleSelectMachine}
              onToggleGuides={() => setMachineGuides((previous) => !previous)}
              onClose={() => setShowMachines(false)}
            />
          )}
          {showBlocks && (
            <BlockPanel
              rows={blockRows}
              libraryKeys={libraryKeys}
              onRegister={handleRegisterBlock}
              onRenameBasePoint={handleRenameBasePoint}
              onDeleteBasePoint={handleDeleteBasePoint}
              editing={blockEditName}
              onInsert={handleInsertFromPanel}
              onEdit={(name) => executeRequest({ type: "openBlockEditor", name })}
              onRename={handleRenameBlock}
              onSetCategory={handleSetBlockCategory}
              onDelete={handleDeleteBlock}
              onClose={() => setShowBlocks(false)}
            />
          )}
          {showReferences && (
            <ReferencePanel
              rows={referenceRowsShown}
              onSetHidden={(id, hidden) => handleSetXrefState(id, { hidden })}
              onSetLocked={(id, locked) => handleSetXrefState(id, { locked })}
              onSelect={handleSelectReference}
              onDetach={handleDetachReference}
              onAttach={() => executeRequest({ type: "attachReference" })}
              onReload={(name) => executeRequest({ type: "reloadReference", name })}
              onBind={handleBindReference}
              onClose={() => setShowReferences(false)}
            />
          )}
          {showLayoutPanel && (
            <LayoutPanel
              layouts={layouts}
              active={activeLayout?.name ?? null}
              editable={isDocumentEditable && loadingProgress === null && blockEditName === null}
              onOpen={(name) => {
                handleSwitchLayout(name);
                setShowLayoutPanel(false);
              }}
              onCreate={handleCreateLayoutFromUi}
              onRename={handleRenameLayoutFromPanel}
              onCopy={handleCopyLayoutFromPanel}
              onDelete={handleDeleteLayoutFromPanel}
              onClose={() => setShowLayoutPanel(false)}
            />
          )}
          {showLibrary && (
            <BlockLibraryPanel
              entries={blockLibrary.entries}
              status={blockLibrary.status}
              note={blockLibrary.loadNote}
              drawingBlockKeys={drawingBlockKeys}
              canInsert={isDocumentEditable && loadingProgress === null}
              onInsert={handleInsertFromLibrary}
              onRetitle={(name, nextName, nextCategory) => logLibrary(() => blockLibrary.retitle(name, nextName, nextCategory))}
              onRemove={(name) => logLibrary(() => blockLibrary.remove(name))}
              onReadFile={handleReadLibraryFile}
              onImport={(entries, overwrite) => logLibrary(() => blockLibrary.importEntries(entries, overwrite))}
              onExport={handleExportLibrary}
              onClose={() => setShowLibrary(false)}
            />
          )}
          {showAttributeExport && blockTableDocument !== null && (
            <AttributeExportPanel
              document={blockTableDocument}
              selectedIds={selectedEntityIds}
              editable={isDocumentEditable && loadingProgress === null && blockEditName === null}
              onChangeSettings={handleChangeEquipmentList}
              onExport={handleExportEquipmentList}
              onShowRow={blockEditName === null && loadingProgress === null ? handleShowEquipmentRow : null}
              onClose={() => setShowAttributeExport(false)}
            />
          )}
          {diffView !== null && (
            <DiffPanel
              fileName={diffView.fileName}
              fileKind={diffView.fileKind}
              diff={diffView.diff}
              kinds={diffKinds}
              onChangeKinds={setDiffKinds}
              stale={diffStale}
              busy={diffBusy}
              onRecompare={() => runDiff(null)}
              onShowItem={blockEditName === null && loadingProgress === null ? handleShowDiffItem : null}
              onClose={closeDiff}
            />
          )}
          {blockEditName !== null && (
            <div className="block-editor-banner" role="status" data-testid="block-editor-banner">
              <span>ブロック編集中: {blockEditName}</span>
              <button type="button" data-testid="block-editor-save" onClick={() => executeRequest({ type: "closeBlockEditor", save: true })}>
                保存して閉じる
              </button>
              <button type="button" data-testid="block-editor-discard" onClick={() => executeRequest({ type: "closeBlockEditor", save: false })}>
                破棄して閉じる
              </button>
            </div>
          )}
          {showTextStyles && <TextStylePanel table={textStyles} onChange={handleTextStylesChange} onClose={() => setShowTextStyles(false)} />}
          {showDimensionStyles && (
            <DimensionStylePanel table={dimensionStyles} layerNames={layers.map((layer) => layer.name)} onChange={handleDimensionStylesChange} onClose={() => setShowDimensionStyles(false)} />
          )}
          {import.meta.env.DEV && (
            <PerformanceOverlay
              cadCanvasRef={cadCanvasRef}
              parseTimeMs={parseTimeMs}
              sourceSummary={sourceSummary}
              entityCount={
                cadModel
                  ? { total: cadModel.stats.totalEntityCount, supported: cadModel.stats.supportedEntityCount }
                  : null
              }
            />
          )}
        </div>

        <ResizablePanel
          side="right"
          width={rightWidth}
          collapsed={rightCollapsed}
          onWidthChange={setRightWidth}
          onCollapsedChange={setRightCollapsed}
        >
          <div className="app-cad-layout__right-content">
            {activeLayout !== null ? (
              <ViewportPanel
                layout={activeLayout}
                layers={layers}
                selectedViewportId={shownViewportId}
                editable={isDocumentEditable && loadingProgress === null && blockEditName === null}
                onSelectViewport={setSelectedViewportId}
                onPageSetup={handlePageSetup}
                onSetScale={handleViewportScale}
                onSetLocked={handleViewportLocked}
                onSetLayerHidden={handleViewportLayerHidden}
                onFit={handleViewportFit}
                onDelete={handleViewportDelete}
                onAdd={() => runCommand("MVIEW")}
                printStyleNames={allPrintStyles(printStyles).map((style) => style.name)}
                onSetPrintStyle={handleLayoutPrintStyle}
                onOpenPrintStyles={() => runCommand("PRINTSTYLE")}
                paperSection={(onResult) =>
                  blockTableDocument === null ? null : (
                    <>
                    <TitleBlockSection
                      layout={activeLayout}
                      info={blockTableDocument.projectInfo}
                      editable={isDocumentEditable && loadingProgress === null && blockEditName === null}
                      blockNames={titleBlockChoices.blocks}
                      libraryNames={titleBlockChoices.library}
                      manualTags={titleBlockManualTags}
                      onSetFrame={(frame) => layoutEdit((session, layout) => setLayoutFrame(session, layout, frame))}
                      onPlace={handlePlaceTitleBlock}
                      onRemove={() => layoutEdit((session, layout) => removeTitleBlock(session, layout))}
                      onMove={(position) => layoutEdit((session, layout) => moveTitleBlock(session, layout, position))}
                      onSetScale={(scale) => layoutEdit((session, layout) => setTitleBlockScale(session, layout, scale))}
                      onSetValue={(tag, value) => layoutEdit((session, layout) => setTitleBlockValue(session, layout, tag, value))}
                      onSetSheetInfo={(field, value) => layoutEdit((session, layout) => setSheetInfo(session, layout, field, value))}
                      onOpenProjectInfo={() => runCommand("PROJINFO")}
                      onResult={onResult}
                    />
                    <RevisionTableSection
                      layout={activeLayout}
                      revisions={blockTableDocument.revisions}
                      editable={isDocumentEditable && loadingProgress === null && blockEditName === null}
                      onPlace={() => layoutEdit((session, layout) => placeRevisionTable(session, layout))}
                      onRemove={() => layoutEdit((session, layout) => removeRevisionTable(session, layout))}
                      onMove={(position) => layoutEdit((session, layout) => moveRevisionTable(session, layout, position))}
                      onSetScale={(scale) => layoutEdit((session, layout) => setRevisionTableScale(session, layout, scale))}
                      onOpenRevisions={() => runCommand("REVISION")}
                      onResult={onResult}
                    />
                    </>
                  )
                }
              />
            ) : (
              <PropertyPanel
                entities={selectedEntities}
                referenceFileOf={(name) => blockTableDocument?.references.find((reference) => reference.name === name)?.fileName}
                constraintTextOf={(id) => (blockTableDocument === null || blockEditName !== null ? null : constraintSummary(blockTableDocument, id))}
                editor={
                  isDocumentEditable && loadingProgress === null
                    ? {
                        editable: selectedEntities.filter((entity) => editabilityState.isEditable(entity.id) && !lockedLayerNames.has(entity.layer)),
                        layers,
                        lineTypes: lineStyle.lineTypes,
                        onSetStyle: handleSetStyleProperty,
                        onSetGeometry: handleSetGeometryProperty,
                        onSetAttribute: handleSetAttribute,
                        onSetAttributeDefinition: handleSetAttributeDefinition,
                        onSetParameter: handleSetParameter,
                        drivingValueOf: drivingInputOf,
                        onSetDrivingValue: handleSetDrivingValue,
                        onMoveToLayer: handleMoveSelectedToLayer,
                      }
                    : undefined
                }
              />
            )}
            <MeasurementPanel
              measurements={measurements}
              selectedMeasurementId={selectedMeasurementId}
              onSelectMeasurement={handleMeasurementSelect}
              onDeleteMeasurement={handleDeleteMeasurement}
              onDeleteAllMeasurements={handleDeleteAllMeasurements}
            />
          </div>
        </ResizablePanel>
      </div>
      <CommandLine
        log={commandLog}
        active={activeCommand}
        inputRef={commandInputRef}
        onSubmit={handleCommandSubmit}
        onCancel={handleCommandCancel}
        onTab={handleCommandTab}
        onTextChange={handleCommandTextChange}
        onUndoShortcut={handleCommandLineUndoShortcut}
        resetKey={commandRevision}
      />
      <StatusBar
        fileInfo={fileInfo}
        cursorWorld={cursorWorld}
        stats={cadModel?.stats ?? null}
        isDirty={sessionState.isDirty}
        currentLayerName={activeLayerName}
        snapSettings={snapSettings}
        onToggleSnap={handleToggleSnap}
        onChangeSnapSettings={setSnapSettings}
        trackingSettings={trackingSettings}
        onToggleTracking={handleToggleTracking}
        onChangeTrackingSettings={setTrackingSettings}
        leading={
          <LayoutTabs
            names={isDocumentOpen && blockEditName === null ? layouts.map((layout) => layout.name) : []}
            active={isDocumentOpen && blockEditName === null ? (activeLayout?.name ?? null) : null}
            canCreate={isDocumentEditable && loadingProgress === null}
            disabled={!isDocumentOpen || blockEditName !== null}
            onSelect={handleSwitchLayout}
            onCreate={handleCreateLayoutFromUi}
            onManage={() => setShowLayoutPanel(true)}
          />
        }
      />
      {loadingProgress && loadStartedAt !== null && (
        <LoadingOverlay stage={loadingProgress.stage} entityCount={loadingProgress.entityCount} startedAt={loadStartedAt} />
      )}
    </div>
  );
}
