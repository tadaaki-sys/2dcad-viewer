// レイアウト(Phase 24。要件 51〜54)の決まり: 用紙の大きさ、尺度の一覧と書き方、用紙とモデルの座標の換算、名前、既定のビューポート。
// 画面にもファイル形式にも依存しない純粋な処理。
// 用紙の座標は mm(用紙の左下が原点、右・上が正)。モデルの座標も mm(実寸 1:1。モデルの側では尺度を掛けない。要件 50)。
// 尺度は「用紙の 1mm に映るモデルの長さ(mm)」で持つ(1:50 → 50、2:1 → 0.5)。
import type { Checked } from "../block/blockRules";
import type { CadBounds, CadLayout, CadViewport, PaperOrientation, PaperSize, Point2D } from "../../types/cad";

/** 用紙の大きさ(横長のときの幅・高さ。mm。JIS A 列) */
export const PAPER_SIZES: Readonly<Record<PaperSize, { width: number; height: number }>> = {
  A4: { width: 297, height: 210 },
  A3: { width: 420, height: 297 },
  A2: { width: 594, height: 420 },
  A1: { width: 841, height: 594 },
};
export const PAPER_SIZE_NAMES: readonly PaperSize[] = ["A4", "A3", "A2", "A1"];

/** 印刷できる範囲の余白(用紙の端から。mm)。画面に線で示し、既定のビューポートは、この内側に置く */
export const PAPER_MARGIN = 10;

/** 用紙の幅・高さ(向きを含めて。mm) */
export function paperDimensions(paper: PaperSize, orientation: PaperOrientation): { width: number; height: number } {
  const size = PAPER_SIZES[paper];
  return orientation === "landscape" ? { width: size.width, height: size.height } : { width: size.height, height: size.width };
}

export function isPaperSize(value: unknown): value is PaperSize {
  return typeof value === "string" && (PAPER_SIZE_NAMES as readonly string[]).includes(value);
}
export function isPaperOrientation(value: unknown): value is PaperOrientation {
  return value === "landscape" || value === "portrait";
}

/** 尺度の一覧(用紙の 1mm に映るモデルの長さ)。10:1 〜 1:1000 */
export const STANDARD_SCALES: readonly number[] = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];

/** 尺度の範囲(これを外れる尺度は、正しくないものとして断る) */
export const MIN_VIEWPORT_SCALE = 1e-3;
export const MAX_VIEWPORT_SCALE = 1e6;

/**
 * 数の上限(作るとき・図面の変更の適用・プロジェクトファイルを読むときに、同じ値を使う。作れたものは、必ず読み戻せるように)。
 * ファイル全体のビューポートの数にも上限を置く(レイアウトごとの上限の掛け算で、読み込み・レイヤーの名前の変更が重くならないように)
 */
export const MAX_LAYOUTS = 1_000;
export const MAX_VIEWPORTS = 1_000;
export const MAX_TOTAL_VIEWPORTS = 10_000;
/** ビューポートの幅・高さの上限(mm)。用紙(A1 で 841mm)よりずっと大きいが、桁あふれの心配のない大きさ */
export const MAX_VIEWPORT_SIZE = 100_000;
/** 位置(用紙の上の中心・映すモデルの中心)の絶対値の上限。プロジェクトファイルの点と同じ */
export const MAX_LAYOUT_COORDINATE = 1e12;
/** ビューポートの ID の長さの上限 */
export const MAX_VIEWPORT_ID_LENGTH = 20;

/** ビューポートの中身の確かめ(ID・位置・大きさ・尺度)。問題が無ければ null */
export function viewportProblem(viewport: CadViewport): string | null {
  if (viewport.id === "" || viewport.id.length > MAX_VIEWPORT_ID_LENGTH) return `ビューポートの ID が正しくありません: ${viewport.id.slice(0, MAX_VIEWPORT_ID_LENGTH)}`;
  const inRange = (value: number) => Number.isFinite(value) && Math.abs(value) <= MAX_LAYOUT_COORDINATE;
  if (![viewport.center.x, viewport.center.y, viewport.viewCenter.x, viewport.viewCenter.y].every(inRange)) return `ビューポート ${viewport.id} の位置が範囲外です`;
  if (!(viewport.width >= 1 && viewport.width <= MAX_VIEWPORT_SIZE && viewport.height >= 1 && viewport.height <= MAX_VIEWPORT_SIZE)) {
    return `ビューポート ${viewport.id} の幅・高さは、1〜100,000 mm にしてください`;
  }
  if (!(viewport.scale >= MIN_VIEWPORT_SCALE && viewport.scale <= MAX_VIEWPORT_SCALE)) return `ビューポート ${viewport.id} の尺度は ${formatScale(MAX_VIEWPORT_SCALE)} 〜 ${formatScale(MIN_VIEWPORT_SCALE)} の範囲にしてください`;
  return null;
}

/** 尺度の書き方: 縮小は「1:50」、拡大は「2:1」。整数でなければ、有効数字 4 桁 */
export function formatScale(scale: number): string {
  const round = (value: number): string => {
    if (Math.abs(value - Math.round(value)) < 1e-9 * Math.max(1, Math.abs(value))) return String(Math.round(value));
    return String(Number(value.toPrecision(4)));
  };
  return scale >= 1 ? `1:${round(scale)}` : `${round(1 / scale)}:1`;
}

/**
 * 尺度の入力を読む: 「1:50」「1/50」「2:1」、または数だけ(「50」= 1:50)。範囲外・0・負・数でないものは断る
 */
export function parseScale(raw: string): Checked<number> {
  const text = raw.trim().replace(/\s+/g, "").replace(/：/g, ":").replace(/／/g, "/");
  const bad: Checked<number> = { ok: false, error: `尺度「${raw.trim()}」が正しくありません(例: 1:50、1/100、2:1)` };
  if (text === "") return { ok: false, error: "尺度を入力してください(例: 1:50、1/100、2:1)" };
  const number = /^[0-9]+(?:\.[0-9]+)?$/;
  let scale: number;
  const ratio = /^([0-9]+(?:\.[0-9]+)?)[:/]([0-9]+(?:\.[0-9]+)?)$/.exec(text);
  if (ratio !== null) {
    const paper = Number(ratio[1]);
    const model = Number(ratio[2]);
    if (!(paper > 0) || !(model > 0)) return bad;
    scale = model / paper;
  } else if (number.test(text)) {
    scale = Number(text);
  } else {
    return bad;
  }
  if (!Number.isFinite(scale) || scale < MIN_VIEWPORT_SCALE || scale > MAX_VIEWPORT_SCALE) return { ok: false, error: `尺度は ${formatScale(MAX_VIEWPORT_SCALE)} 〜 ${formatScale(MIN_VIEWPORT_SCALE)} の範囲にしてください` };
  return { ok: true, value: scale };
}

/** 尺度の一覧のうち、幅 modelWidth・高さ modelHeight のモデルの範囲が、用紙の幅・高さの窓(の 95%)に入る、いちばん大きく映す尺度 */
export function fitScale(modelWidth: number, modelHeight: number, paperWidth: number, paperHeight: number): number {
  const usableWidth = paperWidth * 0.95;
  const usableHeight = paperHeight * 0.95;
  const fits = (scale: number) => modelWidth / scale <= usableWidth && modelHeight / scale <= usableHeight;
  for (const scale of STANDARD_SCALES) if (fits(scale)) return scale;
  // 一覧に収まらない大きなモデルは、1・2・5 × 10^n の尺度で
  for (let exponent = 4; exponent <= 6; exponent++) {
    for (const lead of [1, 2, 5]) {
      const scale = lead * 10 ** exponent;
      if (fits(scale) || scale >= MAX_VIEWPORT_SCALE) return scale;
    }
  }
  return MAX_VIEWPORT_SCALE;
}

// ---- 用紙とモデルの座標 ----

/** ビューポートに映るモデルの範囲(mm) */
export function viewportModelBounds(viewport: CadViewport): CadBounds {
  const halfWidth = (viewport.width * viewport.scale) / 2;
  const halfHeight = (viewport.height * viewport.scale) / 2;
  return {
    min: { x: viewport.viewCenter.x - halfWidth, y: viewport.viewCenter.y - halfHeight },
    max: { x: viewport.viewCenter.x + halfWidth, y: viewport.viewCenter.y + halfHeight },
  };
}

/** ビューポートの用紙の上の範囲(mm) */
export function viewportPaperBounds(viewport: Pick<CadViewport, "center" | "width" | "height">): CadBounds {
  return {
    min: { x: viewport.center.x - viewport.width / 2, y: viewport.center.y - viewport.height / 2 },
    max: { x: viewport.center.x + viewport.width / 2, y: viewport.center.y + viewport.height / 2 },
  };
}

/** 用紙の点 → そのビューポートに映るモデルの点 */
export function paperToModel(viewport: CadViewport, paper: Point2D): Point2D {
  return { x: viewport.viewCenter.x + (paper.x - viewport.center.x) * viewport.scale, y: viewport.viewCenter.y + (paper.y - viewport.center.y) * viewport.scale };
}

/** モデルの点 → そのビューポートで映る用紙の点 */
export function modelToPaper(viewport: CadViewport, model: Point2D): Point2D {
  return { x: viewport.center.x + (model.x - viewport.viewCenter.x) / viewport.scale, y: viewport.center.y + (model.y - viewport.viewCenter.y) / viewport.scale };
}

/** 用紙の点を含むビューポートのうち、いちばん上(配列の後ろ)のもの。無ければ undefined */
export function viewportAt(layout: CadLayout, paper: Point2D, tolerance = 0): CadViewport | undefined {
  for (let i = layout.viewports.length - 1; i >= 0; i--) {
    const bounds = viewportPaperBounds(layout.viewports[i]);
    if (paper.x >= bounds.min.x - tolerance && paper.x <= bounds.max.x + tolerance && paper.y >= bounds.min.y - tolerance && paper.y <= bounds.max.y + tolerance) return layout.viewports[i];
  }
  return undefined;
}

/**
 * ビューポートの中の点 anchorPaper を動かさずに、尺度を factor 倍にする(マウスのホイールでの拡大・縮小)。
 * factor > 1 で縮小(より広い範囲を映す)。尺度の範囲を外れるときは、範囲の端で止める
 */
export function zoomViewportAt(viewport: CadViewport, anchorPaper: Point2D, factor: number): CadViewport {
  const scale = Math.min(MAX_VIEWPORT_SCALE, Math.max(MIN_VIEWPORT_SCALE, viewport.scale * factor));
  const anchorModel = paperToModel(viewport, anchorPaper);
  return {
    ...viewport,
    scale,
    viewCenter: { x: anchorModel.x - (anchorPaper.x - viewport.center.x) * scale, y: anchorModel.y - (anchorPaper.y - viewport.center.y) * scale },
  };
}

/** ビューポートに映す範囲を、用紙の上で (dx, dy) mm だけ動かしたように、ずらす(画面の移動) */
export function panViewport(viewport: CadViewport, dxPaper: number, dyPaper: number): CadViewport {
  return { ...viewport, viewCenter: { x: viewport.viewCenter.x - dxPaper * viewport.scale, y: viewport.viewCenter.y - dyPaper * viewport.scale } };
}

/** モデルの範囲 bounds(無ければ原点のまわり)が入るように、尺度の一覧から尺度を選び、中心を合わせる */
export function fitViewport(viewport: CadViewport, bounds: CadBounds | null): CadViewport {
  if (bounds === null) return { ...viewport, viewCenter: { x: 0, y: 0 } };
  const scale = fitScale(bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y, viewport.width, viewport.height);
  return { ...viewport, scale, viewCenter: { x: (bounds.min.x + bounds.max.x) / 2, y: (bounds.min.y + bounds.max.y) / 2 } };
}

// ---- 名前と ID ----

export const MAX_LAYOUT_NAME_LENGTH = 255;
// 制御文字(名前に使えない)
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const FORBIDDEN = /[<>/\\":;?*|=`]/;

/** レイアウトの名前を確かめる(前後の空白は除く)。except は、名前を変えるレイアウトの今の名前(それとは重なってよい) */
export function validateLayoutName(raw: string, layouts: readonly Pick<CadLayout, "name">[], except?: string): Checked<string> {
  const name = raw.trim();
  if (name === "") return { ok: false, error: "レイアウトの名前を入力してください" };
  if (name.length > MAX_LAYOUT_NAME_LENGTH) return { ok: false, error: `レイアウトの名前は ${MAX_LAYOUT_NAME_LENGTH} 文字以内にしてください` };
  if (CONTROL.test(name)) return { ok: false, error: "レイアウトの名前に、制御文字は使えません" };
  if (FORBIDDEN.test(name)) return { ok: false, error: "レイアウトの名前に < > / \\ \" : ; ? * | = ` は使えません" };
  const key = name.toUpperCase();
  if (key === "モデル" || key === "MODEL") return { ok: false, error: `「${name}」は、モデルのタブの名前なので使えません` };
  const exceptKey = except?.toUpperCase();
  if (layouts.some((layout) => layout.name.toUpperCase() === key && layout.name.toUpperCase() !== exceptKey)) return { ok: false, error: `レイアウト「${name}」は、すでにあります` };
  return { ok: true, value: name };
}

/** 新しいレイアウトの名前(「レイアウト1」「レイアウト2」…の、使われていない最初のもの。base を渡すと「base (2)」…) */
export function nextLayoutName(layouts: readonly Pick<CadLayout, "name">[], base?: string): string {
  const taken = new Set(layouts.map((layout) => layout.name.toUpperCase()));
  if (base !== undefined) {
    for (let n = 2; ; n++) {
      // 長い名前は、後ろの「 (n)」が入るように縮める(名前の長さの上限を超えて、複写できなくならないように)
      const suffix = ` (${n})`;
      let head = base.slice(0, MAX_LAYOUT_NAME_LENGTH - suffix.length).trimEnd();
      if (/[\uD800-\uDBFF]$/.test(head)) head = head.slice(0, -1);
      const candidate = `${head}${suffix}`;
      if (!taken.has(candidate.toUpperCase())) return candidate;
    }
  }
  for (let n = 1; ; n++) {
    const candidate = `レイアウト${n}`;
    if (!taken.has(candidate.toUpperCase())) return candidate;
  }
}

/** レイアウトの中で使われていない、次のビューポートの ID */
export function nextViewportId(layout: Pick<CadLayout, "viewports">): string {
  // ファイルから読んだ ID は、とても大きな数のことがある(安全に数えられる範囲の数だけを見て、使われていない番号を探す)
  const taken = new Set(layout.viewports.map((viewport) => viewport.id));
  let max = 0;
  for (const viewport of layout.viewports) {
    const n = Number(viewport.id);
    if (Number.isInteger(n) && n > max && n <= 1e9) max = n;
  }
  let next = max + 1;
  while (taken.has(String(next))) next++;
  return String(next);
}

/** 用紙の2点を対角とするビューポート(尺度は fit で選ぶ)。小さすぎる(幅・高さが 1mm 未満)なら null */
export function viewportFromCorners(id: string, a: Point2D, b: Point2D, modelBounds: CadBounds | null): CadViewport | null {
  const width = Math.abs(b.x - a.x);
  const height = Math.abs(b.y - a.y);
  if (!(width >= 1) || !(height >= 1) || !Number.isFinite(width) || !Number.isFinite(height)) return null;
  const base: CadViewport = { id, center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, width, height, viewCenter: { x: 0, y: 0 }, scale: 1, locked: false, hiddenLayers: [] };
  return fitViewport(base, modelBounds);
}

/** 新しいレイアウト(用紙の余白の内側いっぱいに、モデル全体が入るビューポートを1つ置く) */
export function createDefaultLayout(name: string, paper: PaperSize, orientation: PaperOrientation, modelBounds: CadBounds | null): CadLayout {
  const { width, height } = paperDimensions(paper, orientation);
  const viewport = viewportFromCorners("1", { x: PAPER_MARGIN, y: PAPER_MARGIN }, { x: width - PAPER_MARGIN, y: height - PAPER_MARGIN }, modelBounds);
  return { name, paper, orientation, viewports: viewport === null ? [] : [viewport] };
}
