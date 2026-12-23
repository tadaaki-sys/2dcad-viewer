export type Point2D = {
  x: number;
  y: number;
};

export type DocumentInfo = {
  fileName: string;
  fileSizeBytes: number;
};

export type CadLayer = {
  name: string;
  color: string;
  visible: boolean;
  /** レイヤーの線種名(線種表にある名前)。無ければ実線(CONTINUOUS)。Phase 17 */
  lineType?: string;
  /** レイヤーの線の太さ(1/100mm)。無ければ既定(細線)。Phase 17 */
  lineWeight?: number;
  /** true なら、ロックされたレイヤー(図形を選べず、編集できない。薄く表示し、スナップはできる)。無ければロックされていない。Phase 19 */
  locked?: boolean;
};

/**
 * 名前付きのグループ(Phase 19)。ids は、グループに入っている図形の ID(描画順とは関係のない、入れた順)。
 * 1つの図形は、1つのグループにだけ入る。名前が "*" で始まるものは、名前を付けずに作ったグループ(複写したグループなど)。
 */
export type CadGroup = {
  name: string;
  ids: readonly string[];
};

/** 機械(コンベヤ)の図の種類(Phase 28): 平面図・正面図・側面図 */
export type CadMachineViewKind = "top" | "front" | "side";

/**
 * 機械(Phase 28。要件 43・44): 1台のコンベヤを、平面・正面・側面の 3 つの図(ブロックの参照)として管理する。
 * views は、各図の参照(INSERT)の ID。無い図は、キーが無い(削除した・表示しない)。1つの参照は、1つの機械の1つの図にだけなる。
 * L・W の値は、各図の参照が持つ(同じ名前のパラメータは、どの図で変えても、ほかの図が連動する)。gap は、配置のときの図の間の隙間(mm)。
 */
export type CadMachine = {
  /** 機械の名前(大文字小文字を区別せずに重ならない) */
  name: string;
  /** 図の間の隙間(mm。配置の規則に使う) */
  gap: number;
  views: Readonly<Partial<Record<CadMachineViewKind, string>>>;
};

/** 設備一覧(Phase 31)の 1 つの列の設定。key は列の識別子(core/equipment/equipmentList.ts)。label が無ければ既定の見出し */
export type EquipmentColumnSetting = {
  readonly key: string;
  readonly visible: boolean;
  readonly label?: string;
};

/**
 * 設備一覧(Phase 31。要件 47・86)の設定。図面に保存する(一覧そのものは、図面からそのたびに作る)。
 * columns の並びが列の順。grouped = 同じ内容の参照を 1 行にまとめて数量を出す。sort = 並べ替えの列と向き(null は図面の順)
 */
export type EquipmentListSettings = {
  readonly columns: readonly EquipmentColumnSetting[];
  readonly grouped: boolean;
  readonly includeWithoutAttributes: boolean;
  readonly sort: { readonly key: string; readonly descending: boolean } | null;
};

/**
 * 改訂(Phase 32。要件 83): 改訂の記号(A・B・1・2 など。図面の中で重ならない)・日付・内容・設計者。
 * 図面に 1 つの表を持ち、並びは古い順(最後が最新)。最新の記号は、案件情報の「改訂」に入る(改訂を足したとき)
 */
export type CadRevision = {
  readonly number: string;
  readonly date: string;
  readonly description: string;
  readonly designer: string;
};

/**
 * 拘束(要件 35)。id は、図面の中で重ならない(「K1」「K2」…)。2 つの図形を指す拘束の 2 つ目は、付けたときに合わせた図形。
 * - 第 1 段(Phase 34): 線(LINE)の向き。horizontal・vertical は 1 本、parallel・perpendicular は 2 本
 * - 第 2 段(Phase 35): concentric = 円・円弧どうしの中心。tangent = 線と円(円弧)・円(円弧)どうしが接する。
 *   coincident = 2 つの点が重なる(点は points: 線は始点・終点、円弧は始点・終点・中心、円は中心)
 * - 第 3 段(Phase 36): dimension = 駆動寸法。図形に関連付いた寸法(refs のある DIMENSION)の測る値を value に保つ。
 *   entities = [寸法の ID, 寸法が関連付いた図形の ID(水平・垂直・平行 = p1・p2 の図形、半径・直径 = 円・円弧、角度 = 2 本の線。重なりは 1 つ)]
 */
export type CadConstraintKind = "horizontal" | "vertical" | "parallel" | "perpendicular" | "concentric" | "tangent" | "coincident" | "dimension";
/** 拘束が指す点(coincident) */
export type CadConstraintPoint = "start" | "end" | "center";
export type CadConstraint = {
  readonly id: string;
  readonly kind: CadConstraintKind;
  readonly entities: readonly string[];
  /** coincident だけ: entities のそれぞれの点 */
  readonly points?: readonly CadConstraintPoint[];
  /**
   * tangent だけ: 接し方(付けたときに決め、変えない)。線と円 = 円の中心が線のどちら側か(線の向きの左 = 1、右 = -1)。
   * 円どうし = 1 なら外側で接する(中心の距離 = 半径の和)、-1 なら内側で接する(中心の距離 = 半径の差)。
   * dimension の角度だけ: 寸法の弧の回る向き(1 本目の線から 2 本目の線へ、反時計回り = 1、時計回り = -1。付けたときに決め、変えない)
   */
  readonly side?: 1 | -1;
  /** dimension だけ: 保つ値(長さ = mm。直径は直径の値。角度 = ラジアン、0 より大きく π より小さい) */
  readonly value?: number;
};

/** 用紙の上の改訂表(Phase 32)。position = 表の右下の点(用紙の mm)。行は、図面の改訂の表から、そのたびに作る */
export type CadRevisionTable = {
  position: Point2D;
  scale: number;
};

/** 線種の定義。elements は DXF の LTYPE と同じ要素列(正=線、負=空き、0=点)。長さは図面の単位(mm)で、全体の線種尺度(ltScale)を掛ける前の値 */
export type CadLineType = {
  name: string;
  elements: readonly number[];
};

/**
 * 線種の破線パターン。patternは[線,空き,線,空き,...]の偶数個で、長さはワールド座標系
 * ($LTSCALEと図形ごとの線種尺度を反映済み)。長さ0の「線」は点を表す。無ければ実線。
 * 同じ線種・尺度の図形は同じオブジェクトを共有する(keyが同じ)。
 */
export type LineDash = {
  key: string;
  name: string;
  pattern: number[];
};

export type CadLine = {
  id: string;
  type: "LINE";
  layer: string;
  color: string;
  lineDash?: LineDash;
  /** 線の太さ(1/100mm)。0.27mmを超える太線の場合だけ保持し、省略時は細線(1px)として描く */
  lineWeight?: number;
  start: Point2D;
  end: Point2D;
};

export type CadPolyline = {
  id: string;
  type: "LWPOLYLINE" | "POLYLINE";
  layer: string;
  color: string;
  lineDash?: LineDash;
  /** 線の太さ(1/100mm)。0.27mmを超える太線の場合だけ保持し、省略時は細線(1px)として描く */
  lineWeight?: number;
  vertices: Point2D[];
  closed: boolean;
};

export type CadCircle = {
  id: string;
  type: "CIRCLE";
  layer: string;
  color: string;
  lineDash?: LineDash;
  /** 線の太さ(1/100mm)。0.27mmを超える太線の場合だけ保持し、省略時は細線(1px)として描く */
  lineWeight?: number;
  center: Point2D;
  radius: number;
};

/** startAngle/endAngleはラジアン、+X軸からCCW方向(DXFの角度系と同じ数学的な向き) */
export type CadArc = {
  id: string;
  type: "ARC";
  layer: string;
  color: string;
  lineDash?: LineDash;
  /** 線の太さ(1/100mm)。0.27mmを超える太線の場合だけ保持し、省略時は細線(1px)として描く */
  lineWeight?: number;
  center: Point2D;
  radius: number;
  startAngle: number;
  endAngle: number;
};

export type CadHorizontalAlign = "left" | "center" | "right";
export type CadVerticalAlign = "top" | "middle" | "bottom" | "baseline";

/**
 * rotationはラジアン、+X軸からCCW方向(DXFの角度系と同じ数学的な向き)。textは複数行の場合\nを含む。
 * widthFactorは文字の横幅の倍率(DXFのTEXT幅係数)。CADは枠に収めるために0.4〜1.7などへ変えるので無視できない。省略時は1。
 *
 * 次の属性は、すべて任意(取り込んだ文字には付かない)。新しく描いた文字が、描いたときの文字スタイルの値をコピーして持つ:
 * fontFamilyはCSSのフォント名(省略時はsans-serif)、italicは斜体、styleNameは描いたときのスタイル名(記録だけ)。
 * MTEXT(複数行文字)は、isMText が true で、boxWidth(枠の幅[mm])で折り返す。枠の幅を持たない文字は、改行(\n)だけで分ける。
 * 基準点(position)は、水平・垂直の配置に応じた、枠(または文字の外形)の位置。
 */
export type CadText = {
  id: string;
  type: "TEXT";
  layer: string;
  color: string;
  position: Point2D;
  text: string;
  height: number;
  widthFactor?: number;
  rotation: number;
  horizontalAlign: CadHorizontalAlign;
  verticalAlign: CadVerticalAlign;
  fontFamily?: string;
  italic?: boolean;
  boxWidth?: number;
  isMText?: boolean;
  styleName?: string;
  /**
   * 属性定義(Phase 20d。AutoCAD の ATTDEF)の印。あれば、この文字は属性定義で、text がタグ(大文字)。
   * ブロックの外では、タグをそのまま表示する。ブロックの定義の中では、参照ごとの値(無ければ既定値)に置き換えて描く。
   */
  attribute?: CadAttributeDefinition;
};

/** 属性定義の、タグ以外の設定(Phase 20d)。prompt = 値を聞くときの問い、defaultValue = 既定値、invisible = 参照で値を表示しない */
export type CadAttributeDefinition = {
  prompt: string;
  defaultValue: string;
  invisible?: boolean;
};

export type CadDimensionKind = "linear" | "aligned" | "radius" | "diameter" | "angular";
export type CadDimensionUnit = "mm" | "cm" | "m";

/**
 * 寸法の見た目の値(描いたときの寸法スタイルから、そのままコピーしたもの。スタイルを後で変えても、描いた寸法は変わらない)。
 * 長さの単位は、図面の単位(mm)。
 */
export type CadDimensionValues = {
  textHeight: number;
  arrowSize: number;
  /** 長さの小数桁 */
  decimals: number;
  /** 角度の小数桁 */
  angleDecimals: number;
  /** 長さを表示する単位(図面の値を、この単位に換算して表示する) */
  unit: CadDimensionUnit;
  /** 数値のあとに、単位(mm など)を付けるか */
  showUnit: boolean;
  /** 寸法補助線の、図形からの間隔(起点と、補助線の始まりとの間) */
  extensionOffset: number;
};

/**
 * 図形の上の位置(寸法が関連付ける点)。線: start・end・mid。円弧: start・end・mid・center。円: center。
 * 折れ線: vertex(頂点の番号)。whole は、図形そのもの(半径・直径の円・円弧、角度の線)。
 */
export type DimensionAnchor =
  | { kind: "start" }
  | { kind: "end" }
  | { kind: "mid" }
  | { kind: "center" }
  | { kind: "vertex"; index: number }
  | { kind: "whole" };

/** どの定義点(または円・線)を、関連付けているか。p1・p2・p3 = 点、figure = 半径・直径の円・円弧、line1・line2 = 角度の2本の線 */
export type DimensionRefSlot = "p1" | "p2" | "p3" | "figure" | "line1" | "line2";

/**
 * 寸法の参照(Phase 16)。参照している図形の ID と、その図形の上の位置。
 * 参照した図形が変わると、寸法は、この参照から、測る点を計算し直す(追従する)。
 * broken が true のとき、参照は切れている(図形が削除された・位置が無くなった)。最後の位置のまま、警告として赤で表示する。
 */
export type DimensionRef = {
  slot: DimensionRefSlot;
  id: string;
  anchor: DimensionAnchor;
  broken?: true;
};

/**
 * 寸法。線・矢印・数値は、図形として持たず、定義点とスタイルの値から、表示のたびに計算する(測定値が古くならない)。
 * - linear  : 水平・垂直(rotation = 寸法線の向き。0 = 水平、π/2 = 垂直)。p1・p2 = 寸法補助線の起点、position = 寸法線が通る点
 * - aligned : p1・p2 を結ぶ向きに平行な寸法。p1・p2 = 起点、position = 寸法線が通る点
 * - radius  : p1 = 中心、p2 = 円周上の点(半径を決める)、position = 文字の側の点(中心から見た向きで、矢印の位置が決まる)
 * - diameter: radius と同じ(直径線は、中心を通る)
 * - angular : p1 = 頂点、p2 = 1本目の腕の上の点、p3 = 2本目の腕の上の点、position = 寸法の弧が通る点(弧の側を決める)
 * 色・レイヤーは、他の図形と同じ。線種は lineDash。
 */
export type CadDimension = {
  id: string;
  type: "DIMENSION";
  layer: string;
  color: string;
  lineDash?: LineDash;
  /** 線の太さは持たない(他の図形と同じ書き方で参照できるよう、未指定として宣言) */
  lineWeight?: undefined;
  kind: CadDimensionKind;
  p1: Point2D;
  p2: Point2D;
  p3?: Point2D;
  position: Point2D;
  rotation?: number;
  values: CadDimensionValues;
  /** 描いたときのスタイル名(記録だけ) */
  styleName?: string;
  /** 関連付けている図形(Phase 16)。無いか空なら、連動しない寸法(Phase 15 までの寸法) */
  refs?: readonly DimensionRef[];
};

/**
 * rotationはメジャー軸の向き(ラジアン、+X軸からCCW方向)。
 * startParam/endParamはDXFの楕円パラメータ角(ラジアン)で、非全周の場合は楕円弧になる。
 */
export type CadEllipse = {
  id: string;
  type: "ELLIPSE";
  layer: string;
  color: string;
  lineDash?: LineDash;
  /** 線の太さ(1/100mm)。0.27mmを超える太線の場合だけ保持し、省略時は細線(1px)として描く */
  lineWeight?: number;
  center: Point2D;
  majorRadius: number;
  minorRadius: number;
  rotation: number;
  startParam: number;
  endParam: number;
};

/** pointsはスプライン曲線を折れ線に近似した点列(変換行列適用済みのワールド座標) */
export type CadSpline = {
  id: string;
  type: "SPLINE";
  layer: string;
  color: string;
  lineDash?: LineDash;
  /** 線の太さ(1/100mm)。0.27mmを超える太線の場合だけ保持し、省略時は細線(1px)として描く */
  lineWeight?: number;
  points: Point2D[];
  closed: boolean;
};

/** 点。見た目(点・十字・円など)と大きさは図面全体の設定(CadModel.pointStyle)に従い、図形ごとの線種・線幅は持たない */
export type CadPoint = {
  id: string;
  type: "POINT";
  layer: string;
  color: string;
  // 他の図形と同じ書き方でプロパティを参照できるよう、未指定として宣言しておく
  lineDash?: undefined;
  lineWeight?: undefined;
  position: Point2D;
};

/**
 * ブロックの定義(Phase 20)。entities は、定義の中身の図形(定義を作ったときの座標のまま)。basePoint は、挿入のときに挿入点へ合わせる点。
 * 中身の ID は、定義の中でだけ重ならない(図面の図形の ID とは別)。中身に、ほかのブロックの参照(INSERT)を含めてよい(入れ子。自分自身を含むものは作らない)。
 * 定義は、変えない(直すときは、新しい定義のオブジェクトを作り、その名前の参照を、すべて新しい定義に向け直す)。
 */
export type CadBlock = {
  name: string;
  /** 分類(ライブラリ・一覧での分け方)。無ければ、分類なし */
  category?: string;
  basePoint: Point2D;
  /**
   * 名前付きの基準点(Phase 20b。Inlet・Outlet など。定義の座標)。挿入のときに挿入点へ合わせる点に選べ、置いた参照では、挿入基点として吸着できる。
   * 名前は、大文字小文字を区別せずに重ならない。無いか空なら、名前付きの基準点なし
   */
  basePoints?: readonly CadBlockPoint[];
  entities: readonly CadEntity[];
  /**
   * パラメトリックなブロック(Phase 27。要件 42)。L・W などのパラメータの値を変えると、拡大縮小ではなく、構造を保って伸び縮みする
   * (伸縮線の先の部品は動き、またぐ図形は伸び、円・文字・入れ子のブロックは大きさを変えない)。無ければ、ふつうのブロック
   */
  parametric?: CadBlockParametric;
};

/** パラメトリックなブロックの定義(Phase 27) */
export type CadBlockParametric = {
  /** パラメータ(名前は大文字小文字を区別せずに重ならない。並びは画面の並び) */
  parameters: readonly CadBlockParameter[];
  /** 自動のきまりの代わりに使う、図形ごとのきまり(キーは定義の中の図形の ID)。無ければ、どの図形も自動 */
  rules?: Readonly<Record<string, CadParametricPartRule>>;
};

/**
 * 伸縮のパラメータ(Phase 27)。axis の方向(定義の座標)に、作図した長さ base を、値まで伸び縮みさせる。
 * mode = "end": 伸縮線 split より先(座標が大きい側)が、差だけ動く。"both": 伸縮線の両側が、差の半分ずつ外へ動く(中心から左右対称)。
 * origin = 長さの始まり("both" では中心)。「比例で置き直す」部品は、origin からの距離を、値 / base 倍にする
 */
export type CadBlockParameter = {
  name: string;
  kind: "stretch";
  axis: "x" | "y";
  mode: "end" | "both";
  base: number;
  origin: number;
  split: number;
  min: number;
  max: number;
};

/** 部品の伸縮のきまり(Phase 27)。auto = 伸縮線から決める(手前は固定・先は動く・またぐ図形は頂点ごとに伸びる) */
export type CadParametricRule = "auto" | "start" | "end" | "proportional" | "fixed";

/** 図形ごとのきまり(パラメータの方向ごと。書いていない方向は auto) */
export type CadParametricPartRule = { readonly x?: CadParametricRule; readonly y?: CadParametricRule };

/** ブロックの名前付きの基準点(Phase 20b)。point は、定義の座標 */
export type CadBlockPoint = {
  name: string;
  point: Point2D;
};

/**
 * ブロックの参照(Phase 20)。定義の中身を、basePoint が position に来るように、鏡像(mirrored のとき、定義の X 軸に対して反転)→ 拡大(scale)→ 回転(rotation)して描く。
 * block は、図面のブロック表にある、同じ名前の定義そのもの(同じオブジェクト。適用のたびに確かめる)。参照は、定義を指すだけで、中身を写して持たない。
 * 中身のうち、レイヤー "0" の図形は、参照のレイヤーで描き、その ByLayer の色・線種・線の太さは、参照の色・線種・線の太さを使う(AutoCAD と同じ規則)。
 */
export type CadInsert = {
  id: string;
  type: "INSERT";
  layer: string;
  color: string;
  lineDash?: LineDash;
  lineWeight?: number;
  block: CadBlock;
  position: Point2D;
  /** ラジアン、+X軸からCCW方向 */
  rotation: number;
  /** 縦横同じ倍率(正の数) */
  scale: number;
  mirrored?: boolean;
  /**
   * 属性の値(Phase 20d)。キーは、定義の中の属性定義のタグ(大文字)。定義にあるタグだけを持つ(定義を直すと、そろえ直す)。
   * 値の無いタグは、既定値で描く。定義に属性定義が無ければ、省略
   */
  attributes?: Readonly<Record<string, string>>;
  /**
   * 外部参照(XREF。Phase 23)として置いた参照のとき。block は、図面の外部参照の表(document.references)にある中身(ブロック表には無い)。
   * hidden = 非表示(描かず、選べず、吸着もしない)。locked = ロック(薄く描き、選べず、編集できない。吸着はできる)
   */
  xref?: CadXrefState;
  /**
   * パラメトリックなブロック(Phase 27)の参照のときの、パラメータの値(キーは、定義のパラメータの名前)。
   * 書いていないパラメータは、作図した長さ(base)。定義がパラメトリックでなければ、省略
   */
  parameters?: Readonly<Record<string, number>>;
  /**
   * 機械(Phase 28)の図を、非表示にしているとき true(描かず、選べず、吸着もしない。連動と保存には、ふつうに加わる)。
   * 機械の図の参照だけが持てる(機械の表が、その図を指していること)。非表示にしていなければ、省略
   */
  machineHidden?: true;
};

/** 置いた外部参照ごとの状態(Phase 23) */
export type CadXrefState = { hidden: boolean; locked: boolean };

/**
 * 外部参照(XREF。Phase 23)の定義。外部の DXF(DWG は、DXF に変換したもの)を読み込んだ図形を、読み取り専用の中身として持つ。
 * 図面に置いた参照(xref のある CadInsert)は、block そのもの(同じオブジェクト)を指す。同じ定義を、いくつも置ける(中身は共有する)。
 * block の中身は、参照したファイルの図形(ブロックは展開済み。非表示のレイヤーの図形は除く)で、基準点は原点。
 * 中身の図形は、置いた参照のレイヤーで描く(色・線種・線の太さは、参照したファイルで決まったもの)。
 */
export type CadReference = {
  /** 名前(大文字小文字を区別せずに、ほかの外部参照・ブロックと重ならない)。ブロックの名前(block.name)と同じ */
  name: string;
  /** 参照したファイルの名前 */
  fileName: string;
  /** DWG から変換したか */
  fromDwg: boolean;
  /** 中身の DXF(DWG なら、変換したもの)。プロジェクトに埋め込み、開き直すときに読み直す。変更しない */
  bytes: Uint8Array;
  /** 中身の DXF の印(プロジェクトを開き直すときに、読み直した中身が同じかを確かめる) */
  fingerprint: string;
  block: CadBlock;
  /** 参照したファイルのレイヤー(DXF の書き出し・取り込みで使う) */
  layers: readonly CadLayer[];
};

/** 用紙の大きさ(Phase 24。要件 54) */
export type PaperSize = "A4" | "A3" | "A2" | "A1";
/** 用紙の向き。landscape = 横長、portrait = 縦長 */
export type PaperOrientation = "landscape" | "portrait";

/**
 * ビューポート(Phase 24。要件 53): レイアウトの用紙の上に置く、モデルを決まった尺度で映す長方形の窓。
 * 用紙の座標は mm(用紙の左下が原点、右・上が正)。モデルの座標も mm(実寸 1:1。要件 50)。
 */
export type CadViewport = {
  /** レイアウトの中で重ならない ID("1"、"2"…) */
  id: string;
  /** 用紙の上の、窓の中心(mm) */
  center: Point2D;
  /** 用紙の上の、窓の幅・高さ(mm。正の数) */
  width: number;
  height: number;
  /** 窓の中心に映すモデルの点(mm) */
  viewCenter: Point2D;
  /** 尺度: 用紙の 1mm に映るモデルの長さ(mm)。1:50 なら 50、2:1 なら 0.5 */
  scale: number;
  /** true なら、尺度と映す範囲を変えない(尺度ロック) */
  locked: boolean;
  /** このビューポートでだけ表示しないレイヤーの名前(モデルの表示には影響しない) */
  hiddenLayers: readonly string[];
};

/**
 * レイアウト(Phase 24。要件 51・52): モデル空間とは別の、用紙の上の配置。図面に複数持てる。
 * 図枠・表題欄は Phase 26 で足す。印刷スタイルは、名前で持つ(Phase 25)。
 */
export type CadLayout = {
  /** 名前(大文字小文字を区別せずに、ほかのレイアウトと重ならない) */
  name: string;
  paper: PaperSize;
  orientation: PaperOrientation;
  /** ビューポート(配列の順が描く順。後ろほど上) */
  viewports: readonly CadViewport[];
  /** 印刷スタイルの名前(Phase 25)。無い・見つからないときは、既定の「モノクロ標準」 */
  printStyle?: string;
  /** 図枠(Phase 26。要件 57)。無ければ、描かない */
  frame?: CadLayoutFrame;
  /** 表題欄(Phase 26。要件 57)。無ければ、置かない */
  titleBlock?: CadTitleBlock;
  /** 改訂表(Phase 32。要件 83)。無ければ、置かない */
  revisionTable?: CadRevisionTable;
  /** このレイアウト(図面 1 枚)だけの案件情報(Phase 26。要件 58)。無い項目は、図面の案件情報を使う */
  sheetInfo?: Readonly<Partial<Record<SheetInfoField, string>>>;
};

/** 図枠(Phase 26): 用紙の端から 10mm の内側に描く。binding = とじしろ(左の余白を 20mm にする) */
export type CadLayoutFrame = { binding: boolean };

/**
 * 表題欄(Phase 26): 用紙の上に置く、ブロックの参照。block は、図面のブロック表の名前(定義を直すと、表題欄も変わる)。
 * position は、ブロックの基準点を置く用紙の点(mm)。属性の値は、案件情報の項目と同じタグなら案件情報から入る。
 * attributes は、それ以外のタグの値(キーは大文字のタグ)
 */
export type CadTitleBlock = {
  block: string;
  position: Point2D;
  scale: number;
  attributes?: Readonly<Record<string, string>>;
};

/** 案件情報の項目(Phase 26。要件 58) */
export type ProjectInfoField = "customer" | "projectName" | "drawingName" | "drawingNumber" | "designer" | "date" | "revision" | "note";

/** レイアウト(図面 1 枚)ごとに上書きできる項目 */
export type SheetInfoField = "drawingName" | "drawingNumber" | "date" | "revision" | "note";

/** 図面の案件情報(空の文字 = 未入力)と、PDF のファイル名の形({図番}_{図面名} など) */
export type ProjectInfo = Readonly<Record<ProjectInfoField, string>> & { readonly pdfNamePattern: string };

/** 印刷の色の扱い(Phase 25。要件 56): カラー(白は黒で印刷)・モノクロ(すべて黒)・グレー(明るさに応じた灰色。白は黒) */
export type PrintColorMode = "color" | "monochrome" | "grayscale";

/** 印刷スタイルの、レイヤーごとの上書き */
export type PrintLayerRule = {
  layer: string;
  /** 線の太さ(1/100mm)。無ければスタイルの分類の太さに従う */
  lineWeight?: number;
  /** false なら印刷しない */
  plot: boolean;
};

/**
 * 印刷スタイル(Phase 25。要件 56): 画面の表示とは別の、PDF の色と線の太さ。図面に複数持てる(内蔵のスタイルは図面に入れない)。
 * 線の太さ(1/100mm)は、レイヤーの上書き → 図形・レイヤーの太線の指定(useObjectLineWeight のとき)→ 分類(外形線・寸法と文字・中心線)の順に決める。
 */
export type PrintStyle = {
  /** 名前(大文字小文字を区別せずに、内蔵のスタイル・ほかのスタイルと重ならない) */
  name: string;
  colorMode: PrintColorMode;
  /** 分類ごとの線の太さ(1/100mm) */
  weights: { outline: number; annotation: number; center: number };
  /** 図形・レイヤーに太線の指定(0.30mm 以上)があれば、それを使う */
  useObjectLineWeight: boolean;
  /** レイヤーごとの上書き(1つのレイヤーに1つまで) */
  layers: readonly PrintLayerRule[];
};

/** 点の表示設定。modeはDXFの$PDMODE(0=点,1=非表示,2=+,3=×,4=縦線。+32で円、+64で四角を重ねる)、sizeは$PDSIZE */
export type CadPointStyle = {
  mode: number;
  size: number;
};

/**
 * 2次元の変換行列 [a, b, c, d, e, f]。点 (x, y) を、(a·x + c·y + e, b·x + d·y + f) に移す(DXF・SVG・Canvas の行列と同じ並び)。
 * 移動・回転は、a=d=cosθ、b=-c=sinθ、(e, f)=移動量 の形(長さと形を変えない)。
 * 一様な拡大縮小は、これに倍率 s を掛けた形(a=d=s·cosθ、b=-c=s·sinθ)。鏡像は、向きを反転する形(a=-d、b=c)。
 * 非一様な拡大縮小・せん断は扱わない。
 */
export type Affine2D = readonly [number, number, number, number, number, number];

/**
 * 元データ(DXFの記録)との対応。「この図形は、取り込んだ図形 id の元の記録に、変換 matrix を施したもの」という意味。
 * 取り込んだ図形を移動・回転・複写したときに付く。保存の Phase が、元の記録(円弧つきのポリラインやスプラインを含む)に、
 * 同じ変換を直接適用して書くために持つ(折れ線に展開した点列から作り直すと、形が変わるため)。
 * - 取り込んだ図形そのものを動かしたとき: id はその図形自身。複写では、複写もとの(取り込んだ)図形の id
 * - matrix は、元の記録の座標から、いまの座標への変換(動かすたびに合成する)
 * 新しく描いた図形(元データに記録が無いもの)には付かない。
 */
export type SourceRecord = {
  id: string;
  matrix: Affine2D;
  /**
   * true なら、頂点などが個別に動いて(STRETCH)、形が matrix だけでは表せないことを表す(Phase 10)。
   * 保存では、matrix を元の記録に適用するのではなく、いまの形で、元の記録を置き換えて書く。
   * (取り込んだ折れ線は、円弧の膨らみが展開済みの点列なので、頂点を動かした結果は、元の記録の頂点と対応しない)
   *
   * 注意(保存の Phase): matrix は、鏡像・拡大縮小を含みうる。図形の種類ごとの規則で、元の記録に適用すること。
   * 特に、文字(TEXT)は、鏡像でも反転させない(挿入点を matrix で変換し、向きは変えず、高さに倍率を掛ける)。
   * 円弧は、鏡像で始点・終点の角度を入れ替え、ポリラインの bulge は、鏡像で符号を反転する。
   */
  reshaped?: boolean;
};

/**
 * ByLayer の印(ビット。Phase 17): 立っている属性は、レイヤーの設定に従う(レイヤーの設定を変えると、図形も追従する)。
 * 図形の color・lineDash・lineWeight は、従うべき値を解決済みで持っている(描画はこれをそのまま使う)。
 * 印が無い(0)属性は、図形自身の指定(ByObject)で、レイヤーが変わっても動かない。
 * ビットの値は core/style/byLayer.ts(BYLAYER_COLOR=1・BYLAYER_LINETYPE=2・BYLAYER_LINEWEIGHT=4)。
 */

/** すべての図形が持てる、任意の項目 */
/** lineTypeScale: 図形ごとの線種尺度(DXF の 48)。1 以外のときだけ持つ。破線が無い(実線の)間も失わないために、破線とは別に持つ */
export type EntityExtras = { sourceRecord?: SourceRecord; byLayer?: number; lineTypeScale?: number };

export type CadEntity = (CadLine | CadPolyline | CadCircle | CadArc | CadText | CadEllipse | CadSpline | CadPoint | CadDimension | CadInsert) & EntityExtras;

export type CadBounds = {
  min: Point2D;
  max: Point2D;
};

export type CadModelStats = {
  totalEntityCount: number;
  supportedEntityCount: number;
  unsupportedEntityCount: number;
  unsupportedBreakdown: Record<string, number>;
};

export type CadModel = {
  entities: CadEntity[];
  /** entities[i]のバウンディングボックス [minX,minY,maxX,maxY] を4要素ずつ並べたもの(選択・描画の絞り込み用) */
  entityBounds: Float64Array;
  layers: CadLayer[];
  /** 線種表(取り込んだ図面の LTYPE。標準の線種との合成はドキュメント側)。省略時は取り込んだ線種なし */
  lineTypes?: CadLineType[];
  /** 全体の線種尺度($LTSCALE)。省略時は 1 */
  ltScale?: number;
  /** 点(POINT)の表示設定。省略時は点(PDMODE 0)として扱う */
  pointStyle?: CadPointStyle;
  bounds: CadBounds | null;
  stats: CadModelStats;
};

export type Measurement = {
  id: string;
  pointA: Point2D;
  pointB: Point2D;
};
