// 配列のコマンド(Phase 38。要件 27): ARRAYRECT(矩形)・ARRAYPOLAR(円形)・ARRAYPATH(経路)。React にも画面にも依存しない。
// 図面は直接変更せず、COPY と同じ「図形を複写する」依頼(copyEntities)を返す。1 回の配列が、Undo の 1 段階になる。
// 選んだ図形そのものが 1 つ目で、複写はそれ以外の分だけ作る(ブロック・属性・グループ・機械・寸法の扱いは COPY と同じ)。
//
// ARRAYRECT : 対象 → 列の数 → 行の数 → 列の間隔 → 行の間隔(数の 1 の方向の間隔は聞かない)。
//             間隔は、数値か、点の指示(選んだ図形の範囲の左下からの、横・縦の距離)。マイナスで左・下へ並ぶ。
// ARRAYPOLAR: 対象 → 中心 → 個数 → 回転させるか(Y/N。Enter = Y)→ 全体の角度(数値か点。Enter = 360°。マイナスで時計回り)。
//             回転させないときは、選んだ図形の範囲の中心を回した位置へ、平行移動する。
// ARRAYPATH : 対象 → 経路をクリック(線・折れ線・円弧・円)→ 向きを沿わせるか(Y/N。Enter = Y)→ 個数(D で間隔)→ 確定(Enter)。
//             開いた経路は、クリックした位置に近い端を始点にする。円は、クリックした位置を始点に反時計回り。
import type { PreviewShape } from "../../core/commands";
import { normalizeCommandName } from "../../core/commands";
import {
  arrayLimitProblem,
  arrayPathOf,
  pathArrayMatrices,
  pathCountBySpacing,
  pathDistancesByCount,
  pathDistancesBySpacing,
  PATH_ENTITY_TYPES,
  polarArrayMatrices,
  rectangularArrayMatrices,
} from "../../core/geometry/arrayPattern";
import type { ArrayPath } from "../../core/geometry/arrayPattern";
import { applyAffine, IDENTITY_MATRIX, isIdentity } from "../../core/geometry/transform";
import type { Affine2D, Point2D } from "../../types/cad";
import { isSamePoint } from "../drawing/newEntities";
import { endedMessage, guideLine, startWithTargets } from "./editCommands";
import type { Preview, Step, Targets } from "./editCommands";
import { formatCoordinate } from "./format";
import type { AppCommandContext, AppCommandDefinition, AppRequest } from "./types";

/** 仮表示で、図形の形そのものを描く上限(仮表示の形の数)。超えるときは、複写ごとの範囲の枠だけを描く */
const PREVIEW_SHAPE_LIMIT = 20_000;
/** 仮表示で、範囲の枠を描く複写の数の上限 */
const PREVIEW_FRAME_LIMIT = 5_000;

type Bounds = { min: Point2D; max: Point2D };

/** 仮表示の形の範囲(円弧は、両端と、弧に含まれる 0°・90°・180°・270° の点で決める)。形が無ければ null */
export function previewBounds(shapes: readonly PreviewShape[]): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (point: Point2D): void => {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  };
  for (const shape of shapes) {
    if (shape.kind === "polyline") {
      shape.points.forEach(add);
    } else if (shape.kind === "circle") {
      add({ x: shape.center.x - shape.radius, y: shape.center.y - shape.radius });
      add({ x: shape.center.x + shape.radius, y: shape.center.y + shape.radius });
    } else {
      const at = (angle: number): Point2D => ({ x: shape.center.x + shape.radius * Math.cos(angle), y: shape.center.y + shape.radius * Math.sin(angle) });
      let sweep = shape.endAngle - shape.startAngle;
      while (sweep <= 0) sweep += Math.PI * 2;
      add(at(shape.startAngle));
      add(at(shape.startAngle + sweep));
      // 弧に含まれる、座標の極値(0°・90°・180°・270°)
      const quarter = Math.PI / 2;
      for (let k = Math.ceil(shape.startAngle / quarter); k * quarter <= shape.startAngle + sweep; k++) add(at(k * quarter));
    }
  }
  if (!Number.isFinite(minX + minY + maxX + maxY)) return null;
  return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } };
}

/**
 * 選んだ図形の形(変換なし)と範囲。配列の仮表示と、基準の点(左下・中心)に使う。
 * 範囲は、仮表示の形と、点(POINT。形が無い)の位置から決める。どちらも無ければ null(範囲を使う指定は断る)
 */
type Source = { targets: Targets; preview: Preview; shapeCount: number; bounds: Bounds | null };

function sourceOf(context: AppCommandContext, targets: Targets): Source {
  const preview = context.editing.createPreview(targets);
  const shapes = preview([IDENTITY_MATRIX]);
  const points: PreviewShape[] = [];
  for (const id of targets) {
    const entity = context.editing.entityOf(id);
    if (entity?.type === "POINT") points.push({ kind: "polyline", points: [entity.position], closed: false });
  }
  return { targets, preview, shapeCount: shapes.length, bounds: previewBounds([...shapes, ...points]) };
}

/** 範囲が分からないときの断りの文 */
const NO_BOUNDS_MESSAGE = "選んだ図形の範囲が分からない(形の無い図形だけ)ため、この指定はできません";

const centerOf = (bounds: Bounds): Point2D => ({ x: (bounds.min.x + bounds.max.x) / 2, y: (bounds.min.y + bounds.max.y) / 2 });

/** 配列の仮表示。複写が多いときは、複写ごとの範囲の枠だけ(さらに多いときは、先頭の分だけ)を描く */
function arrayPreview(source: Source, matrices: readonly Affine2D[]): readonly PreviewShape[] {
  if (source.shapeCount * matrices.length <= PREVIEW_SHAPE_LIMIT) return source.preview(matrices);
  if (source.bounds === null) return [];
  const { min, max } = source.bounds;
  const corners = [min, { x: max.x, y: min.y }, max, { x: min.x, y: max.y }];
  return matrices.slice(0, PREVIEW_FRAME_LIMIT).map((matrix) => ({ kind: "polyline", points: corners.map((corner) => applyAffine(matrix, corner)), closed: true }));
}

/**
 * 複写の行列が使えるか。選んだ図形と同じ位置に重なる複写(何も動かさない行列)や、桁あふれした行列があれば、断りの文。
 * (確定の copyEntities も断るが、コマンドの段階に留まって入力し直せるように、ここで先に確かめる)
 */
export function matricesProblem(matrices: readonly Affine2D[]): string | null {
  if (matrices.some((matrix) => !matrix.every(Number.isFinite))) return "位置が大きすぎて、扱えません。数を小さくしてください";
  if (matrices.some(isIdentity)) return "選んだ図形と同じ位置に重なる複写ができてしまいます。数や位置を変えてください";
  return null;
}

/** 確定の依頼。行列が使えなければ、retry の段階に留まって、理由を表示する */
function finish(source: Source, matrices: readonly Affine2D[], label: string, retry: Step): Step | { type: "done"; requests: readonly AppRequest[] } {
  const problem = matricesProblem(matrices);
  if (problem !== null) return { ...retry, messages: [problem] };
  return { type: "done", requests: [{ type: "copyEntities", ids: source.targets, matrices, label }] };
}

function itemsLabel(count: number): string {
  return count === 1 ? "図形" : `${count}個の図形`;
}

/** 個数(1 以上の整数)の入力を確かめる。正しくなければ断りの文 */
function countProblem(value: number, minimum: number): string | null {
  if (!Number.isInteger(value) || value < minimum) return `${minimum} 以上の整数を入力してください`;
  return null;
}

/** 「はい・いいえ」の答え(Enter = はい)。答えでなければ null */
function yesNo(text: string): boolean | null {
  const answer = normalizeCommandName(text);
  if (answer === "" || answer === "Y" || answer === "YES" || answer === "はい") return true;
  if (answer === "N" || answer === "NO" || answer === "いいえ") return false;
  return null;
}

// ---- ARRAYRECT ----

function rectRowSpacingStep(source: Source, columns: number, rows: number, columnSpacing: number): Step {
  const corner = source.bounds?.min ?? null;
  const label = `${itemsLabel(source.targets.length)}を矩形配列(${columns}列×${rows}行)`;
  const accept = (spacing: number): Step | { type: "done"; requests: readonly AppRequest[] } => {
    if (!Number.isFinite(spacing) || spacing === 0) return { ...step, messages: ["行の間隔が 0 です。0 以外の数を入力するか、別の点を指示してください"] };
    return finish(source, rectangularArrayMatrices(columns, rows, columnSpacing, spacing), label, step);
  };
  const step: Step = {
    type: "prompt",
    prompt: "行の間隔を数値で入力するか、2 行目の左下の位置を指示してください(マイナスで下へ並ぶ)",
    expect: "point",
    acceptsDistance: true,
    numberMeaning: "plain",
    acceptsEnter: true,
    basePoint: corner ?? undefined,
    preview: (cursor) => {
      if (corner === null) return [];
      const spacing = cursor.y - corner.y;
      if (spacing === 0) return [];
      return [...arrayPreview(source, rectangularArrayMatrices(columns, rows, columnSpacing, spacing)), guideLine(corner, { x: corner.x, y: cursor.y })];
    },
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("ARRAYRECT")] };
      if (input.kind === "distance") return accept(input.value);
      if (input.kind !== "point") return step;
      if (corner === null) return { ...step, messages: [`${NO_BOUNDS_MESSAGE}。行の間隔は数値で入力してください`] };
      return accept(input.point.y - corner.y);
    },
  };
  return step;
}

function rectColumnSpacingStep(source: Source, columns: number, rows: number): Step {
  const corner = source.bounds?.min ?? null;
  const next = (spacing: number): Step | { type: "done"; requests: readonly AppRequest[] } => {
    if (!Number.isFinite(spacing) || spacing === 0) return { ...step, messages: ["列の間隔が 0 です。0 以外の数を入力するか、別の点を指示してください"] };
    if (rows > 1) return rectRowSpacingStep(source, columns, rows, spacing);
    return finish(source, rectangularArrayMatrices(columns, rows, spacing, 0), `${itemsLabel(source.targets.length)}を矩形配列(${columns}列×${rows}行)`, step);
  };
  const step: Step = {
    type: "prompt",
    prompt: "列の間隔を数値で入力するか、2 列目の左下の位置を指示してください(マイナスで左へ並ぶ)",
    expect: "point",
    acceptsDistance: true,
    numberMeaning: "plain",
    acceptsEnter: true,
    basePoint: corner ?? undefined,
    // 行の間隔は、まだ決まっていないので、1 行目だけを見せる
    preview: (cursor) => {
      if (corner === null) return [];
      const spacing = cursor.x - corner.x;
      if (spacing === 0) return [];
      return [...arrayPreview(source, rectangularArrayMatrices(columns, 1, spacing, 0)), guideLine(corner, { x: cursor.x, y: corner.y })];
    },
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("ARRAYRECT")] };
      if (input.kind === "distance") return next(input.value);
      if (input.kind !== "point") return step;
      if (corner === null) return { ...step, messages: [`${NO_BOUNDS_MESSAGE}。列の間隔は数値で入力してください`] };
      return next(input.point.x - corner.x);
    },
  };
  return step;
}

function rectRowsStep(source: Source, columns: number): Step {
  const step: Step = {
    type: "prompt",
    prompt: "行の数(縦に並べる数)を入力してください",
    expect: "distance",
    acceptsEnter: true,
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("ARRAYRECT")] };
      if (input.kind !== "distance") return step;
      const problem = countProblem(input.value, 1);
      if (problem !== null) return { ...step, messages: [problem] };
      const rows = input.value;
      if (columns * rows < 2) return { ...step, messages: ["1 列 × 1 行では、複写ができません。行の数を 2 以上にしてください"] };
      const limit = arrayLimitProblem(columns * rows, source.targets.length);
      if (limit !== null) return { ...step, messages: [limit] };
      return columns > 1 ? rectColumnSpacingStep(source, columns, rows) : rectRowSpacingStep(source, columns, rows, 0);
    },
  };
  return step;
}

function rectColumnsStep(source: Source, notice: readonly string[]): Step {
  const step: Step = {
    type: "prompt",
    prompt: "列の数(横に並べる数)を入力してください",
    expect: "distance",
    acceptsEnter: true,
    messages: notice,
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("ARRAYRECT")] };
      if (input.kind !== "distance") return step;
      const problem = countProblem(input.value, 1);
      if (problem !== null) return { ...step, messages: [problem] };
      const limit = arrayLimitProblem(input.value, source.targets.length);
      if (limit !== null) return { ...step, messages: [limit] };
      return rectRowsStep(source, input.value);
    },
  };
  return step;
}

// ---- ARRAYPOLAR ----

/** 基準の点から見た、点の角度(中心のまわり。反時計回りに 0〜360°。0 は 360° とする) */
function sweepDegrees(center: Point2D, from: Point2D, to: Point2D): number | null {
  if (isSamePoint(center, to)) return null;
  const start = isSamePoint(center, from) ? 0 : Math.atan2(from.y - center.y, from.x - center.x);
  const end = Math.atan2(to.y - center.y, to.x - center.x);
  let degrees = ((end - start) * 180) / Math.PI;
  degrees = ((degrees % 360) + 360) % 360;
  return degrees === 0 ? 360 : degrees;
}

function polarFillStep(source: Source, center: Point2D, count: number, rotateItems: boolean): Step {
  // 角度を点で決めるときの基準の向き(範囲の中心の向き)。範囲が分からないときは中心(= +X の向きから測る)。
  // 回転させない配列は、範囲があるときだけ選べる(polarRotateStep で確かめる)
  const base = source.bounds === null ? center : centerOf(source.bounds);
  const matricesFor = (degrees: number): Affine2D[] => polarArrayMatrices({ center, count, fillAngle: (degrees * Math.PI) / 180, rotateItems, basePoint: base });
  const accept = (degrees: number): Step | { type: "done"; requests: readonly AppRequest[] } => {
    if (!Number.isFinite(degrees) || degrees === 0 || Math.abs(degrees) > 360) {
      return { ...step, messages: ["全体の角度は、-360〜360 の 0 以外の数(度)にしてください"] };
    }
    return finish(source, matricesFor(degrees), `${itemsLabel(source.targets.length)}を円形配列(${count}個・${formatCoordinate(degrees)}度)`, step);
  };
  const step: Step = {
    type: "prompt",
    prompt: "全体の角度を数値(度)で入力するか、最後の位置を指示してください[Enter=360度](マイナスで時計回り)",
    expect: "point",
    acceptsDistance: true,
    numberMeaning: "angle",
    acceptsEnter: true,
    basePoint: center,
    preview: (cursor) => {
      const degrees = sweepDegrees(center, base, cursor);
      if (degrees === null) return arrayPreview(source, matricesFor(360));
      return [...arrayPreview(source, matricesFor(degrees)), guideLine(center, cursor)];
    },
    onInput: (input) => {
      if (input.kind === "enter") return accept(360);
      if (input.kind === "distance") return accept(input.value);
      if (input.kind !== "point") return step;
      const degrees = sweepDegrees(center, base, input.point);
      if (degrees === null) return { ...step, messages: ["中心と同じ点です(角度が決まりません)。別の点を指示してください"] };
      return accept(degrees);
    },
  };
  return step;
}

function polarRotateStep(source: Source, center: Point2D, count: number): Step {
  const step: Step = {
    type: "prompt",
    prompt: "図形を回転させますか? [はい(Y)/いいえ(N)] <Y>",
    expect: "text",
    onInput: (input) => {
      const answer = yesNo(input.text);
      if (answer === null) return { ...step, messages: ["Y(はい)か N(いいえ)で答えてください(Enter = はい)"] };
      if (!answer) {
        // 回転させない配列は、範囲の中心を回した位置へ平行移動するので、範囲の中心が要る。中心と同じなら、すべて重なる
        if (source.bounds === null) return { ...step, messages: [`${NO_BOUNDS_MESSAGE}。回転させる(Y)を選んでください`] };
        if (isSamePoint(centerOf(source.bounds), center)) {
          return { ...step, messages: ["選んだ図形の範囲の中心が、配列の中心と同じです。回転させないと、すべて同じ位置に重なります(Y を選ぶか、Esc で中心から指示し直してください)"] };
        }
      }
      return polarFillStep(source, center, count, answer);
    },
  };
  return step;
}

function polarCountStep(source: Source, center: Point2D): Step {
  const step: Step = {
    type: "prompt",
    prompt: "並べる個数(選んだ図形を含む)を入力してください",
    expect: "distance",
    acceptsEnter: true,
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("ARRAYPOLAR")] };
      if (input.kind !== "distance") return step;
      const problem = countProblem(input.value, 2);
      if (problem !== null) return { ...step, messages: [problem] };
      const limit = arrayLimitProblem(input.value, source.targets.length);
      if (limit !== null) return { ...step, messages: [limit] };
      return polarRotateStep(source, center, input.value);
    },
  };
  return step;
}

function polarCenterStep(source: Source, notice: readonly string[]): Step {
  return {
    type: "prompt",
    prompt: "円形配列の中心を指示してください",
    expect: "point",
    acceptsEnter: true,
    messages: notice,
    onInput: (input) => (input.kind === "point" ? polarCountStep(source, input.point) : { type: "done", messages: [endedMessage("ARRAYPOLAR")] }),
  };
}

// ---- ARRAYPATH ----

/** 仮表示を見て、Enter で確定する段階。matrices は、個数・間隔の段階で確かめ済み(matricesProblem) */
function pathConfirmStep(source: Source, matrices: readonly Affine2D[], text: string): Step {
  let shapes: readonly PreviewShape[] | null = null;
  const step: Step = {
    type: "prompt",
    prompt: `${text}で並べます。Enter で確定してください(Esc で取り消し)`,
    expect: "point",
    acceptsEnter: true,
    rawPoints: true,
    preview: () => (shapes ??= arrayPreview(source, matrices)),
    onInput: (input) => {
      if (input.kind !== "enter") return { ...step, messages: ["Enter で確定してください(Esc で取り消し)"] };
      return finish(source, matrices, `${itemsLabel(source.targets.length)}を経路配列(${text})`, step);
    },
  };
  return step;
}

/**
 * 経路の上の位置から、確定の段階へ進む。途中で始点と同じ位置・向きに戻る経路(閉じた形をなぞる折れ線など)では、
 * 選んだ図形に重なる複写ができるので、retry の段階に留まって断る
 */
function toPathConfirm(source: Source, path: ArrayPath, align: boolean, distances: readonly number[], text: string, retry: Step): Step {
  const matrices = pathArrayMatrices(path, distances, align);
  const problem = matricesProblem(matrices);
  if (problem !== null) return { ...retry, messages: [problem] };
  return pathConfirmStep(source, matrices, text);
}

/** 個数・間隔の計画を確かめる。正しくなければ断りの文 */
function checkPlan(source: Source, count: number): string | null {
  if (count < 2) return "並べられるのが 1 つだけです(複写ができません)";
  return arrayLimitProblem(count, source.targets.length);
}

function pathSpacingStep(source: Source, path: ArrayPath, align: boolean): Step {
  const step: Step = {
    type: "prompt",
    prompt: `間隔を数値で入力してください(経路の長さ ${formatCoordinate(path.length)})`,
    expect: "distance",
    acceptsEnter: true,
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("ARRAYPATH")] };
      if (input.kind !== "distance") return step;
      if (!(input.value > 0) || !Number.isFinite(input.value)) return { ...step, messages: ["間隔は、0 より大きい数にしてください"] };
      const count = pathCountBySpacing(path, input.value);
      const problem = checkPlan(source, count);
      if (problem !== null) return { ...step, messages: [problem] };
      return toPathConfirm(source, path, align, pathDistancesBySpacing(path, input.value), `間隔 ${formatCoordinate(input.value)}・${count}個`, step);
    },
  };
  return step;
}

function pathCountStep(source: Source, path: ArrayPath, align: boolean): Step {
  const step: Step = {
    type: "prompt",
    prompt: `並べる個数(選んだ図形を含む)を入力してください[D=間隔で指定](経路の長さ ${formatCoordinate(path.length)})`,
    expect: "distance",
    keywords: ["D"],
    acceptsEnter: true,
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("ARRAYPATH")] };
      if (input.kind === "keyword") return pathSpacingStep(source, path, align);
      const problem = countProblem(input.value, 2) ?? checkPlan(source, input.value);
      if (problem !== null) return { ...step, messages: [problem] };
      return toPathConfirm(source, path, align, pathDistancesByCount(path, input.value), `${input.value}個`, step);
    },
  };
  return step;
}

function pathAlignStep(source: Source, path: ArrayPath): Step {
  const step: Step = {
    type: "prompt",
    prompt: "図形の向きを経路に沿わせますか? [はい(Y)/いいえ(N)] <Y>",
    expect: "text",
    onInput: (input) => {
      const answer = yesNo(input.text);
      if (answer === null) return { ...step, messages: ["Y(はい)か N(いいえ)で答えてください(Enter = はい)"] };
      return pathCountStep(source, path, answer);
    },
  };
  return step;
}

function pathPickStep(context: AppCommandContext, source: Source, notice: readonly string[]): Step {
  const step: Step = {
    type: "prompt",
    prompt: "経路(線・折れ線・円弧・円)をクリックしてください。クリックした位置に近い端が始点になります",
    expect: "point",
    acceptsEnter: true,
    rawPoints: true,
    messages: notice,
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("ARRAYPATH")] };
      if (input.kind !== "point") return step;
      // 経路は変えないので、ロックされた図形でも指せる(reference)
      const picked = context.editing.pickEntity(input.point, "配列の経路", "reference");
      if (!picked.ok) return { ...step, messages: [picked.message] };
      if (source.targets.includes(picked.id)) return { ...step, messages: ["並べる図形は、経路にできません。別の図形をクリックしてください"] };
      const entity = context.editing.entityOf(picked.id);
      if (entity === null || !PATH_ENTITY_TYPES.has(entity.type)) return { ...step, messages: ["経路にできるのは、線・折れ線・円弧・円です"] };
      const path = arrayPathOf(entity, input.point);
      if (path === null) return { ...step, messages: ["経路の長さが 0 です。別の図形をクリックしてください"] };
      return pathAlignStep(source, path);
    },
  };
  return step;
}

export const ARRAY_COMMANDS: readonly AppCommandDefinition[] = [
  {
    name: "ARRAYRECT",
    description: "矩形配列: 選んだ図形を、列と行に並べて複写する(列・行の数と間隔。マイナスで逆向き)",
    start: (context) => startWithTargets("ARRAYRECT", context, (targets, notice) => rectColumnsStep(sourceOf(context, targets), notice)),
  },
  {
    name: "ARRAYPOLAR",
    description: "円形配列: 選んだ図形を、中心のまわりに並べて複写する(個数・全体の角度・回転させるか)",
    start: (context) => startWithTargets("ARRAYPOLAR", context, (targets, notice) => polarCenterStep(sourceOf(context, targets), notice)),
  },
  {
    name: "ARRAYPATH",
    description: "経路配列: 選んだ図形を、線・折れ線・円弧・円に沿って並べて複写する(個数か間隔・向きを沿わせるか)",
    start: (context) => startWithTargets("ARRAYPATH", context, (targets, notice) => pathPickStep(context, sourceOf(context, targets), notice)),
  },
];
