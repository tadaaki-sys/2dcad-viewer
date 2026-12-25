// アプリのコマンドの型(コマンドの定義と、依頼を実行する画面の側とで共有する)。React にも画面にも依存しない。
import type { CommandDefinition, CommandSession, PreviewShape } from "../../core/commands";
import type { EntityId } from "../../core/model";
import type { StretchWindow } from "../../core/geometry/stretch";
import type { Affine2D, CadBlockParameter, CadBlockPoint, CadConstraintKind, CadConstraintPoint, CadDimension, CadEntity, CadLayout, CadParametricPartRule, CadParametricRule, LineDash, PaperOrientation, PaperSize, Point2D } from "../../types/cad";
import { createStandardConveyor } from "../../core/block/standardConveyor";
import type { NewParameter } from "../document/parametric";
import type { LibraryConflictMode } from "../../core/block/blockLibrary";
import type { FoundAnchor } from "../../core/dimension/dimensionRefs";
import type { TextStyle } from "../../core/text/textStyle";
import type { DimensionStyle } from "../../core/dimension/dimensionStyle";
import type { DrawOrderPlacement } from "../../core/history";

/** コマンドが、アプリに頼むこと */
export type AppRequest =
  | { type: "openFile" }
  | { type: "closeDocument" }
  /** 白紙の図面を作る(NEW。Phase 21) */
  | { type: "newDocument" }
  /** プロジェクトファイルに保存する(QSAVE = 上書き保存、SAVEAS = 名前を付けて保存。Phase 21) */
  | { type: "saveProject"; saveAs: boolean }
  /** DXF に書き出す(DXFOUT。Phase 22)。版を選ぶ画面を開く */
  | { type: "exportDxf" }
  /** PDF に書き出す(PLOT・PDFOUT。Phase 25)。書き出す用紙を選ぶ画面を開く */
  | { type: "plotPdf" }
  /** 印刷スタイルの画面を開く(PRINTSTYLE。Phase 25) */
  | { type: "openPrintStyles" }
  /** 自動バックアップの一覧から、復元する(RECOVER。Phase 21) */
  | { type: "recoverBackup" }
  | { type: "fitDrawing" }
  | { type: "toggleMeasurement" }
  | { type: "toggleFullscreen" }
  | { type: "undo" }
  | { type: "redo" }
  /** 図形を、描画順の末尾(最前面)へ追加する。1つの依頼が、Undoの1段階になる */
  | { type: "addEntities"; entities: readonly CadEntity[]; label: string }
  /** 選択中の図形(新しく描いたもの)の描画順を変える */
  | { type: "reorder"; direction: "front" | "back" }
  /** Snap の設定のオン・オフ(OSNAP=図形への吸着、SNAP=格子点への吸着、GRID=格子点の表示) */
  | { type: "toggleSnapSetting"; setting: SnapToggleSetting }
  /** トラッキングのオン・オフ(ORTHO=直交、POLAR=極トラッキング、OTRACK=オブジェクトスナップトラッキング)。ORTHO と POLAR は同時にオンにならない */
  | { type: "toggleTrackingSetting"; setting: TrackingToggleSetting }
  /** 図形を、移動・回転(matrix)で動かす。1つの依頼が、Undoの1段階。noun は操作の名前(「移動」「回転」) */
  | { type: "transformEntities"; ids: readonly EntityId[]; matrix: Affine2D; label: string; noun: string }
  /** 図形を複写する。matrices の1つごとに、全図形の複写を作る。1つの依頼が、Undoの1段階 */
  | { type: "copyEntities"; ids: readonly EntityId[]; matrices: readonly Affine2D[]; label: string }
  /** 図形を削除する。1つの依頼が、Undoの1段階 */
  | { type: "deleteEntities"; ids: readonly EntityId[]; label: string }
  /** 交差窓の中の頂点・端点を動かして、図形の形を変える(STRETCH)。ids は、窓にかかる図形の候補。1つの依頼が、Undoの1段階 */
  | { type: "stretchEntities"; ids: readonly EntityId[]; window: StretchWindow; dx: number; dy: number; label: string }
  /** クリックした位置で、トリム(切り取り)・延長する。edgeIds は境界にする図形(null なら、表示中のすべての図形)。1回のクリックが、Undoの1段階 */
  | { type: "trimAt"; mode: "trim" | "extend"; point: Point2D; edgeIds: readonly EntityId[] | null }
  /** 図形を、距離だけ、点のある側へ写す(OFFSET)。distance が null なら、点を通るように写す(通過点)。元の図形は変えず、新しい図形を追加する。1つの依頼が、Undoの1段階 */
  | { type: "offsetEntity"; id: EntityId; distance: number | null; point: Point2D }
  /** 図形を、2点の間で切断する(BREAK)。1つの依頼が、Undoの1段階 */
  | { type: "breakEntity"; id: EntityId; first: Point2D; second: Point2D }
  /** 2つの図形の角を、半径の円弧で丸める(FILLET)。1つの依頼が、Undoの1段階 */
  | { type: "filletEntities"; first: CornerPick; second: CornerPick; radius: number }
  /** 2つの図形の角を、斜めの線で面取りする(CHAMFER)。distance1 は1つ目、distance2 は2つ目の図形の上の距離。1つの依頼が、Undoの1段階 */
  | { type: "chamferEntities"; first: CornerPick; second: CornerPick; distance1: number; distance2: number }
  /** 文字(TEXT・MTEXT)の内容を、新しい文字に書き換える(TEXTEDIT)。位置・スタイルは変えない。1つの依頼が、Undoの1段階 */
  | { type: "editText"; id: EntityId; text: string }
  /** 文字スタイルの管理パネルを開く(TEXTSTYLE) */
  | { type: "openTextStyles" }
  /** 寸法スタイルの管理パネルを開く(DIMSTYLE) */
  | { type: "openDimensionStyles" }
  /** 寸法を、関連付けし直した寸法に置き換える(DIMREASSOC)。測る点・参照が変わる。1つの依頼が、Undoの1段階 */
  | { type: "reassociateDimension"; id: EntityId; dimension: CadDimension }
  /** レイヤー・線種・線の太さの管理パネルを開く(LAYER・LINETYPE・LINEWEIGHT)。tab は、最初に見せる部分 */
  | { type: "openLayers"; tab: LayerPanelTab }
  /** 全体の線種尺度を変える(LTSCALE)。破線の長さが変わる。1つの依頼が、Undoの1段階 */
  | { type: "setLineTypeScale"; value: number }
  /** 図形を、別のレイヤーへ移す(LAYMOVE)。ByLayer の属性は、移した先に従う。1つの依頼が、Undoの1段階 */
  | { type: "moveToLayer"; ids: readonly EntityId[]; layer: string }
  /** グリップ(図形の中の番号 index)を、point へ動かす(GRIPEDIT)。1つの依頼が、Undoの1段階 */
  | { type: "moveGrip"; id: EntityId; index: number; point: Point2D }
  /** パラメータのグリップ(ブロックの参照の寸法。番号 index)に、値そのものを入れる(GRIPEDIT の数値入力)。範囲の外は断る。1つの依頼が、Undoの1段階 */
  | { type: "setGripParameter"; id: EntityId; index: number; value: number }
  /** 折れ線の、point に最も近い線分に、頂点を足す(VERTEXADD)。1つの依頼が、Undoの1段階 */
  | { type: "addVertex"; id: EntityId; point: Point2D }
  /** 折れ線の、point の近くの頂点を削除する(VERTEXDEL)。1つの依頼が、Undoの1段階 */
  | { type: "deleteVertex"; id: EntityId; point: Point2D }
  /** 折れ線を、閉じる・開く(PCLOSE・POPEN)。1つの依頼が、Undoの1段階 */
  | { type: "setPolylinesClosed"; ids: readonly EntityId[]; closed: boolean }
  /** 図形の描画順を変える(DRAWORDER。Phase 19): 最前面・最背面・基準の図形の上・下。1つの依頼が、Undoの1段階 */
  | { type: "drawOrder"; ids: readonly EntityId[]; placement: DrawOrderPlacement }
  /** 文字・寸法を、まとめて最前面へ(TEXTTOFRONT)。1つの依頼が、Undoの1段階 */
  | { type: "textToFront" }
  /** 図形で、グループを作る(GROUP)。name が null なら、名前なし。1つの依頼が、Undoの1段階 */
  | { type: "createGroup"; ids: readonly EntityId[]; name: string | null }
  /** 図形が入っているグループを、解除する(UNGROUP)。1つの依頼が、Undoの1段階 */
  | { type: "ungroup"; ids: readonly EntityId[] }
  /** グループに図形を足す・外す(GROUPEDIT)。1つの依頼が、Undoの1段階 */
  | { type: "editGroup"; name: string; ids: readonly EntityId[]; mode: "add" | "remove" }
  /** グループの一覧のパネルを開く(GROUPS) */
  | { type: "openGroups" }
  /** グループ単位の選択の、オン・オフ(PICKSTYLE・Ctrl+Shift+A) */
  | { type: "togglePickStyle" }
  /** 選んだ図形で、ブロックを作る(Phase 20)。redefine なら、同じ名前の定義を置き換える */
  | { type: "createBlock"; ids: readonly EntityId[]; name: string; category: string | null; basePoint: Point2D; redefine: boolean }
  /**
   * ブロックの参照を置く(現在のレイヤー)。position は、参照の挿入点(基準点が来る位置)。
   * library があれば、name はブロックライブラリの件の名前で、取り込んでから置く(Phase 20b。mode = 図面に同じ名前があるときの扱い)
   */
  /** attributes = 属性の値(Phase 20d。タグ → 値。無いタグは既定値) */
  /** 標準コンベヤを置く(Phase 27。CONVEYOR)。rotation はラジアン */
  | { type: "placeConveyor"; position: Point2D; rotation: number; length: number; width: number }
  /** コンベヤの機械(平面・正面・側面の 3 つの図)を置く(Phase 28。MACHINE)。position は、正面図の基点(尾端の床の位置) */
  | { type: "placeMachine"; position: Point2D; length: number; width: number; gap: number }
  /** 機械の図を、表示・非表示にする(Phase 28b。MVIEW)。visibility = 図の種類 → 表示するか */
  | { type: "setMachineViews"; name: string; visibility: Readonly<Partial<Record<"top" | "front" | "side", boolean>>> }
  /** 機械の図を整列する(Phase 28b。MALIGN)。rule = 規則の位置へ、projection = 投影基準線だけそろえる */
  | { type: "alignMachine"; name: string; mode: "rule" | "projection" }
  /** 機械の一覧のパネルを開く(Phase 28b。MACHINES) */
  | { type: "openMachines" }
  /** 投影基準線(表示専用の補助線)の、オン・オフ(Phase 28b。MGUIDE) */
  | { type: "toggleMachineGuides" }
  /** テンプレートのパネルを開く(Phase 28c。TEMPLATE・TEMPLATES) */
  | { type: "openTemplates" }
  /** いまの図面を、ユーザーテンプレートに登録する(Phase 28c。TEMPLATESAVE)。図形・案件情報は入れない */
  | { type: "saveTemplate"; name: string }
  // ---- パラメトリックなブロックの定義(Phase 27b) ----
  /** ブロックに、パラメータを追加する(BPARAMETER。id = 置いた参照) */
  | { type: "addBlockParameter"; id: EntityId; spec: NewParameter }
  /** パラメータの範囲(最小・最大)を変える(BPARAMETER) */
  | { type: "setParameterRange"; id: EntityId; name: string; min: number; max: number }
  /** パラメータを削除する(BPARAMETER) */
  | { type: "removeBlockParameter"; id: EntityId; name: string }
  /** ブロック編集中の部品(ids)の、伸び縮みのきまりを決める(BRULE)。x・y を省いた軸は、変えない。"auto" で、例外を解除する */
  | { type: "setPartRules"; ids: readonly EntityId[]; x?: CadParametricRule; y?: CadParametricRule }
  | { type: "insertBlock"; name: string; position: Point2D; scale: number; rotation: number; library?: { mode: LibraryConflictMode }; attributes?: Readonly<Record<string, string>> }
  /** ブロックの参照を、中身の図形に分解する */
  | { type: "explodeInserts"; ids: readonly EntityId[] }
  /** ブロックの参照を、元の定義から独立させる(定義の写しを作って、そちらへ向ける) */
  | { type: "makeIndependent"; ids: readonly EntityId[] }
  /** ブロック編集(BEDIT)を始める */
  | { type: "openBlockEditor"; name: string }
  /** ブロック編集を終える(save なら、定義を保存して、参照に反映する) */
  | { type: "closeBlockEditor"; save: boolean }
  /** ブロックの一覧のパネルを開く */
  | { type: "openBlocks" }
  /** ブロックライブラリのパネルを開く(Phase 20b) */
  | { type: "openBlockLibrary" }
  /** 名前付きの基準点を、置いた参照の上の点に付ける(Phase 20b。replace なら、同じ名前の点を置き換える) */
  | { type: "addBasePoint"; id: EntityId; name: string; point: Point2D; replace: boolean }
  // ---- クリップボード(Phase 20c) ----
  /** 選んだ図形をクリップボードに写す。base = 基点(null なら範囲の左下)。cut なら、写した図形を消す(Undo は1段階) */
  | { type: "copyToClipboard"; ids: readonly EntityId[]; base: Point2D | null; cut: boolean }
  /** クリップボードの中身を貼り付ける。offset = 写したときの位置からの移動量。asBlock なら、新しいブロックの参照1つとして置く */
  | { type: "pasteClipboard"; offset: Point2D; asBlock: boolean }
  // ---- ブロックの属性(Phase 20d) ----
  /** 参照の属性の値を変える(タグ → 新しい値)。1つの依頼が、Undoの1段階 */
  | { type: "setAttributes"; id: EntityId; values: Readonly<Record<string, string>> }
  /** 設備一覧のパネルを開く(EQUIPLIST・ATTEXT。Phase 20d・31) */
  | { type: "openAttributeExport" }
  // ---- 外部参照(Phase 23) ----
  /** 外部参照にするファイル(DXF・DWG)を選んで読み込み、置く(XATTACH)。読み込んだら、置く位置を聞くコマンド(XREFPLACE)を始める */
  | { type: "attachReference" }
  /** 読み込んだ外部参照を置く(現在のレイヤー)。position は挿入点(参照したファイルの原点が来る位置)。1つの依頼が、Undoの1段階 */
  | { type: "placeReference"; position: Point2D; scale: number; rotation: number }
  /** 読み込んだ外部参照を置かずに終える */
  | { type: "cancelReference" }
  /** 外部参照の一覧のパネルを開く(XREF) */
  | { type: "openReferences" }
  /** 外部参照を外す(置いた参照をすべて取り除く。XDETACH)。1つの依頼が、Undoの1段階 */
  | { type: "detachReference"; name: string }
  /** 外部参照を再読み込みする(XRELOAD。Phase 23b): ファイルを選び直して読み込み、中身だけを差し替える。1つの依頼が、Undoの1段階 */
  | { type: "reloadReference"; name: string }
  /** 外部参照の全体を、ブロックとして取り込む(XBIND の全体。Phase 23b)。1つの依頼が、Undoの1段階 */
  | { type: "bindReference"; name: string }
  /** 置いた外部参照(id)の中身のうち、範囲の図形を、ふつうの図形として写す(XBIND の一部。Phase 23b)。window = 中に全部入る図形、crossing = 掛かる図形 */
  | { type: "bindReferencePart"; id: EntityId; box: { min: Point2D; max: Point2D }; mode: "window" | "crossing" }
  // ---- レイアウト(Phase 24) ----
  /** レイアウトを作り(A3 横・モデル全体が入るビューポートを1つ)、そのタブに切り替える。name を省くと「レイアウトN」 */
  | { type: "createLayout"; name?: string }
  | { type: "renameLayout"; from: string; to: string }
  /** レイアウトを複写し、そのタブに切り替える */
  | { type: "copyLayout"; from: string }
  | { type: "deleteLayout"; name: string }
  /** レイアウトのパネルを開く */
  | { type: "openLayoutPanel" }
  | { type: "setPageSetup"; layout: string; paper: PaperSize; orientation: PaperOrientation }
  /** 用紙の2点を対角として、ビューポートを置く(MVIEW) */
  | { type: "addViewport"; layout: string; a: Point2D; b: Point2D }
  | { type: "setViewportScale"; layout: string; id: string; scale: number }
  | { type: "setViewportLocked"; layout: string; id: string; locked: boolean }
  // ---- 案件情報・図枠・表題欄(Phase 26) ----
  /** 案件情報の画面を開く(PROJINFO) */
  | { type: "openProjectInfo" }
  /** 改訂の画面を開く(REVISION。Phase 32) */
  | { type: "openRevisions" }
  // ---- 図面差分(Phase 33) ----
  /** 比べる相手のファイルを選び、今の図面と比べて、差分のパネルを開く(DIFF) */
  | { type: "openDiff" }
  // ---- 拘束(Phase 34) ----
  /** 拘束を付ける(ids = 線。水平・垂直は 1 本、平行・直交は 2 本で、2 本目を合わせる) */
  | { type: "addConstraint"; kind: CadConstraintKind; ids: readonly string[]; points?: readonly CadConstraintPoint[] }
  /** 駆動寸法にする・値を変える(Phase 36)。value は、寸法の表示の単位(角度は度)。無ければ、いまの値のまま駆動寸法にする */
  | { type: "drivingDimension"; id: string; value?: number }
  /** 選んだ線に付いた拘束を、すべて外す(DELCONSTRAINT) */
  | { type: "deleteConstraints"; ids: readonly string[] }
  /** 番号で拘束を 1 つ外す(DELCONSTRAINT で K 番号を入力。Phase 37) */
  | { type: "deleteConstraintById"; constraintId: string }
  /** 図面の上の拘束の記号を、出す・隠す(CONSTRAINTBAR) */
  | { type: "toggleConstraintMarks" }
  /** 図枠を描く(binding = 左のとじしろ 20mm)・描かない(null) */
  | { type: "setLayoutFrame"; layout: string; frame: { binding: boolean } | null }
  /** 表題欄を置く・差し替える(標準・図面のブロック・ライブラリの件) */
  | { type: "placeTitleBlock"; layout: string; source: { kind: "standard" } | { kind: "block"; name: string } | { kind: "library"; name: string } }
  /** 表題欄を動かす(position = null で図枠の右下へ) */
  | { type: "moveTitleBlock"; layout: string; position: Point2D | null }
  | { type: "removeTitleBlock"; layout: string };

/** 機械(Phase 28)の概要(MVIEW・MALIGN・機械のパネル用)。views = 図の種類 → 表示しているか(図が無い種類は、書かない) */
export type MachineInfo = {
  name: string;
  /** L・W(どの図にも値が無いとき null) */
  length: number | null;
  width: number | null;
  gap: number;
  views: Readonly<Partial<Record<"top" | "front" | "side", { id: string; shown: boolean }>>>;
};

/** 参照が指すブロックの、パラメータの概要(BPARAMETER 用) */
export type ParametricInfo = {
  blockName: string;
  parameters: readonly CadBlockParameter[];
  /** 図面の中の、そのブロックの参照の数 */
  inserts: number;
  /** パラメータごとの、作図した長さと違う値を持つ参照の数 */
  customized: Readonly<Record<string, number>>;
  /** 指した参照が、寸法を変えてあるか */
  hasCustomValues: boolean;
};

/** ブロック編集中の、部品のきまり(BRULE 用)。axes = ブロックのパラメータの方向。rules = 図形の ID → きまり(作業中のもの) */
export type PartRulesInfo = { axes: readonly ("x" | "y")[]; rules: Readonly<Record<string, CadParametricPartRule>> };

/** グリップを指したクリック(どの図形の、何番のグリップか。point は、そのグリップの位置) */
export type GripTarget = { id: EntityId; index: number; point: Point2D }

/** レイヤー管理パネルの、見せる部分 */
export type LayerPanelTab = "layers" | "linetypes" | "lineweights";

/** 角を処理する図形を指したクリック(図形のIDと、クリックした位置) */
export type CornerPick = { id: EntityId; point: Point2D };

/** オン・オフを切り替えられるトラッキングの設定 */
export type TrackingToggleSetting = "ortho" | "polar" | "objectTracking";

/** オン・オフを切り替えられる Snap の設定 */
export type SnapToggleSetting = "objectSnap" | "gridSnap" | "gridDisplay";

/**
 * 新しい図形を描く先(現在のレイヤー)。描けないときは、理由を持つ。
 * color・lineDash・lineWeight は、レイヤーの設定を解決した値で、byLayer は、それに従う印(新しい図形は、ByLayer)。
 */
export type DrawTarget = { ok: true; layer: string; color: string; lineDash?: LineDash; lineWeight?: number; byLayer?: number } | { ok: false; reason: string };

/** 選択から、編集できる図形だけを取り出した結果 */
export type EditTargetsInfo = { editable: readonly EntityId[]; skipped: number; reason: string | null };

/** クリックした位置の図形を探した結果(OFFSET・BREAK・FILLET・CHAMFER 用) */
export type PickResult = { ok: true; id: EntityId } | { ok: false; message: string };

/**
 * 図形を探すときの、対象の種類: curve = 線・円弧・円・折れ線(既定)、chain = 線・折れ線(FILLET・CHAMFER)、text = 文字(TEXTEDIT)、
 * circular = 円・円弧(半径・直径の寸法)、line = 線(角度の寸法)、dimension = 寸法(DIMREASSOC)
 */
/** reference = どの種類でもよく、編集できない図形(ロック・読み取り専用)でもよい(描画順の基準など、図形を変えない指定) */
/** insert = ブロックの参照(BPOINT。Phase 20b。ATTEDIT。Phase 20d) */
/** xref = 外部参照(XBIND の一部。Phase 23b)。ロックされた参照・レイヤーでも指せる(参照を変えないため) */
export type PickKind = "curve" | "chain" | "text" | "circular" | "line" | "dimension" | "any" | "reference" | "insert" | "xref";

/** 挿入するブロックの出どころ。drawing = 図面のブロック表、library = ブロックライブラリ(Phase 20b) */
/** reference = 読み込んで、まだ置いていない外部参照(Phase 23。XREFPLACE の仮表示) */
export type BlockSource = "drawing" | "library" | "reference";

/** ブロックの基準点と、名前付きの基準点(定義の座標) */
export type BlockAnchors = { basePoint: Point2D; points: readonly CadBlockPoint[] };
/** ブロックの属性定義の概要(Phase 20d。定義の順) */
export type BlockAttributeInfo = { tag: string; prompt: string; defaultValue: string };
/** 参照の属性(Phase 20d。定義の順)。value = いまの値 */
export type InsertAttributeInfo = { tag: string; prompt: string; value: string };
/** クリップボードの中身の概要(Phase 20c)。anchors = 貼り付けで選べる、参照の名前付きの基準点(呼び名と、写したときの位置) */
export type ClipboardInfo = { count: number; basePoint: Point2D; anchors: readonly { label: string; point: Point2D }[] };

/** 編集コマンド(MOVE・COPY・ROTATE・DELETE・MIRROR・SCALE・STRETCH・OFFSET・BREAK・FILLET・CHAMFER)が使う、図面の編集に関する情報。画面の側が、いまの図面と選択から作る */
export type AppEditing = {
  /** 図面の準備ができていて(読み込み中でなく)、編集できるか */
  ready: boolean;
  /** いまの選択(図形のID) */
  getSelection: () => readonly EntityId[];
  /** IDの一覧から、編集できる図形だけを取り出す(ブロックの中身・寸法などは、除く) */
  resolveTargets: (ids: readonly EntityId[]) => EditTargetsInfo;
  /** 選んだ図形の仮表示を作る関数を返す(変換の一覧を渡すと、動かした形を返す) */
  createPreview: (ids: readonly EntityId[]) => (matrices: readonly Affine2D[]) => readonly PreviewShape[];
  /** 窓(交差窓)にかかる、編集できる図形の候補(ID)。除いた数と理由も返す(STRETCH 用) */
  findInWindow: (window: StretchWindow) => EditTargetsInfo;
  /** ストレッチの仮表示を作る関数を返す(移動量を渡すと、窓の中の頂点を動かした形を返す) */
  createStretchPreview: (ids: readonly EntityId[], window: StretchWindow) => (dx: number, dy: number) => readonly PreviewShape[];
  /**
   * 最後に図面をクリックした位置(許容距離は、そのときの拡大率から決まる)にある、編集できる線・円弧・円・折れ線を探す。
   * name は操作の名前(「オフセット」など)で、断りの文に使う。kind は対象の種類(省略すると curve)。クリックの直後(コマンドの onInput の中)で呼ぶこと
   */
  pickEntity: (point: Point2D, name: string, kind?: PickKind) => PickResult;
  /** 文字(TEXT・MTEXT)の、いまの内容と、複数行文字か。文字でない・見つからないときは null(TEXTEDIT の入力パネルの、最初の文字に使う) */
  textOf: (id: EntityId) => { text: string; isMText: boolean } | null;
  /** 図形(いまの図面にあるもの)。見つからないときは null(寸法の、円・線の形を読むのに使う) */
  entityOf: (id: EntityId) => CadEntity | null;
  /** 駆動寸法(Phase 36)の、いまの値(mm・ラジアン)。駆動寸法でなければ null */
  drivingValueOf?: (id: EntityId) => number | null;
  /**
   * 点ごとに、その点に一致する、図形の位置(線・円弧の端点・中点、円・円弧の中心、折れ線の頂点)を探す。
   * 連動寸法が、測る点を図形に付けるのに使う(Snap で吸着した点は、図形の座標そのものなので、一致する)。見つからない点は null。
   * 同じ点に複数の図形が一致するとき(共有する角)は、描画順で最前面の図形
   */
  anchorsAt: (points: readonly Point2D[]) => Array<FoundAnchor | null>;
  /** 図形が入っているグループの名前(Phase 19)。入っていなければ null */
  groupNameOf: (id: EntityId) => string | null;
  /** グリップのクリックで始まった GRIPEDIT が、動かすグリップ。1回だけ取り出せる(取り出すと空になる)。無ければ null */
  takePendingGrip: () => GripTarget | null;
  /** グリップを動かしたあとの形の仮表示を作る関数を返す(カーソルの位置を渡すと、動かした形を返す。動かせない位置では空) */
  createGripPreview: (id: EntityId, index: number) => (cursor: Point2D) => readonly PreviewShape[];
  /** パラメータのグリップ(ブロックの参照の寸法)なら、そのパラメータの名前・いまの値・範囲。ほかのグリップなら null */
  parameterGripInfo: (id: EntityId, index: number) => { name: string; value: number; min: number; max: number } | null;
  /** OFFSET の仮表示を作る関数を返す(距離[null = 通過点]とカーソルの位置を渡すと、写した形を返す) */
  createOffsetPreview: (id: EntityId) => (distance: number | null, cursor: Point2D) => readonly PreviewShape[];
  /** BREAK の仮表示を作る関数を返す(第2点を渡すと、切断したあとに残る形を返す) */
  createBreakPreview: (id: EntityId, first: Point2D) => (cursor: Point2D) => readonly PreviewShape[];
  /** 図面のブロックの名前(Phase 20。ブロック表の順) */
  blockNames: () => readonly string[];
  /** 図形がブロックの参照なら、そのブロック名。参照でない・見つからない・外部参照(Phase 23)のときは null */
  blockNameOf: (id: EntityId) => string | null;
  /** ブロックを置いた形の仮表示を作る関数を返す(挿入点・倍率・回転[ラジアン]を渡すと、置いた形を返す)。ブロックが無ければ、空を返す関数。source を省くと図面のブロック */
  createBlockPreview: (name: string, source?: BlockSource) => (position: Point2D, scale: number, rotation: number) => readonly PreviewShape[];
  /** 標準コンベヤ(Phase 27)を置いた形の仮表示を作る関数を返す(長さ・幅を決めてから、位置・回転[ラジアン]を渡す)。値が範囲の外なら、空を返す関数 */
  createConveyorPreview: (length: number, width: number) => (position: Point2D, rotation: number) => readonly PreviewShape[];
  /** CONVEYOR の長さ L・幅 W の範囲(図面の「コンベヤ_標準」の定義。無い・L・W が無ければ内蔵の定義。Phase 27b) */
  conveyorParameters: () => { length: CadBlockParameter; width: CadBlockParameter };
  /** 図面の機械の一覧(Phase 28) */
  machines: () => readonly MachineInfo[];
  /** 参照が指すブロックのパラメータの概要(BPARAMETER。Phase 27b)。ブロックの参照でない・見つからないときは null */
  parametricInfoOf: (id: EntityId) => ParametricInfo | null;
  /** ブロック編集中のブロックの、部品のきまり(BRULE。Phase 27b)。ブロック編集中でない・パラメータが無いときは null */
  partRulesInEditor: () => PartRulesInfo | null;
  /** ブロックライブラリの件の名前(Phase 20b) */
  libraryNames: () => readonly string[];
  /** ブロックの基準点と、名前付きの基準点。ブロックが無ければ null。source を省くと図面のブロック */
  blockAnchors: (name: string, source?: BlockSource) => BlockAnchors | null;
  /** ブロックの属性定義(Phase 20d)。ブロックが無ければ空。source を省くと図面のブロック */
  blockAttributes: (name: string, source?: BlockSource) => readonly BlockAttributeInfo[];
  /** 参照の属性(Phase 20d)。参照でない・見つからないときは null */
  attributesOf: (id: EntityId) => readonly InsertAttributeInfo[] | null;
  /** クリップボードの中身の概要(空なら null)(Phase 20c) */
  clipboardInfo: () => ClipboardInfo | null;
  /** クリップボードの中身を、移動量 offset だけ動かした仮表示(Phase 20c) */
  createClipboardPreview: () => (offset: Point2D) => readonly PreviewShape[];
  /** 図面の外部参照の名前(Phase 23。外部参照の表の順) */
  referenceNames: () => readonly string[];
  /** 読み込んで、まだ置いていない外部参照の名前(Phase 23)。無ければ null */
  pendingReferenceName: () => string | null;
  /** 図形 id が、置いた外部参照なら、その外部参照の名前(Phase 23b)。そうでなければ null */
  referenceNameOf: (id: EntityId) => string | null;
};

/** 内蔵の標準コンベヤの、長さ L・幅 W のパラメータ(図面に定義が無いときの範囲) */
export const BUILTIN_CONVEYOR_PARAMETERS = ((): { length: CadBlockParameter; width: CadBlockParameter } => {
  const parameters = createStandardConveyor().parametric!.parameters;
  return { length: parameters.find((parameter) => parameter.name === "L")!, width: parameters.find((parameter) => parameter.name === "W")! };
})();

/** 編集できない状態(図面が無い・準備中)。初期値と、テストで使う */
export const NO_EDITING: AppEditing = {
  ready: false,
  getSelection: () => [],
  resolveTargets: () => ({ editable: [], skipped: 0, reason: null }),
  createPreview: () => () => [],
  findInWindow: () => ({ editable: [], skipped: 0, reason: null }),
  createStretchPreview: () => () => [],
  pickEntity: () => ({ ok: false, message: "図面の準備中です" }),
  createOffsetPreview: () => () => [],
  createBreakPreview: () => () => [],
  textOf: () => null,
  entityOf: () => null,
  drivingValueOf: () => null,
  anchorsAt: (points) => points.map(() => null),
  takePendingGrip: () => null,
  createGripPreview: () => () => [],
  parameterGripInfo: () => null,
  groupNameOf: () => null,
  blockNames: () => [],
  blockNameOf: () => null,
  createBlockPreview: () => () => [],
  createConveyorPreview: () => () => [],
  conveyorParameters: () => ({ length: BUILTIN_CONVEYOR_PARAMETERS.length, width: BUILTIN_CONVEYOR_PARAMETERS.width }),
  machines: () => [],
  parametricInfoOf: () => null,
  partRulesInEditor: () => null,
  libraryNames: () => [],
  blockAnchors: () => null,
  blockAttributes: () => [],
  attributesOf: () => null,
  clipboardInfo: () => null,
  createClipboardPreview: () => () => [],
  referenceNames: () => [],
  pendingReferenceName: () => null,
  referenceNameOf: () => null,
};

/** コマンドを始める時点のアプリの状態 */
export type AppCommandContext = {
  isDocumentOpen: boolean;
  drawTarget: DrawTarget;
  /** 図面の編集に関する情報(編集コマンド用) */
  editing: AppEditing;
  /** 新しい図形のIDを払い出す。図面の準備ができていないときは、drawTarget が「描けない」になっていて、呼ばれない */
  allocateEntityId: () => EntityId;
  /** 現在の文字スタイル(TEXT・MTEXT で描く文字の見た目) */
  textStyle: TextStyle;
  /** 現在の寸法スタイル(寸法を描くときの見た目) */
  dimensionStyle: DimensionStyle;
  /** 名前を指定したレイヤーに描けるか(寸法スタイルがレイヤーを指定しているとき)。描けるなら、そのレイヤーと色 */
  layerTarget: (name: string) => DrawTarget;
  /** 全体の線種尺度(LTSCALE の案内に使う) */
  ltScale: number;
  /** ブロック編集(BEDIT。Phase 20)の最中なら、編集しているブロック名。そうでなければ null(省略も null) */
  blockEditing?: string | null;
  /**
   * 表示中のレイアウトのタブ(Phase 24)。モデルのタブなら null(省略も null)。
   * レイアウトのタブでは、点の指示は用紙の座標(mm)。モデルの作図・編集のコマンドは断る
   */
  layout?: LayoutContext | null;
  /** 図面の名前のついたレイアウト(タブの順)。省略すると無し */
  layoutNames?: readonly string[];
};

/** 表示中のレイアウトの情報(Phase 24)。selectedViewportId = パネルや図面で選んでいるビューポート(無ければ null) */
export type LayoutContext = { layout: CadLayout; selectedViewportId: string | null };

export type AppCommandDefinition = CommandDefinition<AppRequest, AppCommandContext>;
export type AppCommandSession = CommandSession<AppRequest, AppCommandContext>;

export const NO_DOCUMENT_MESSAGE = "図面が開かれていません";
