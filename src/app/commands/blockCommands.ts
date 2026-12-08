// ブロックのコマンド(BLOCK・INSERT・EXPLODE・BLOCKINDEP・BEDIT・BCLOSE・BLOCKS。Phase 20a。BLOCKLIB・LIBINSERT・BPOINT と、INSERT の基準点の選択・ライブラリからの挿入は Phase 20b。
// INSERT で属性の値を聞くのは Phase 20d)。
// React にも画面にも依存しない。図面は直接変更せず、依頼を返す(app/document/blocks.ts が適用する)。
import { normalizeCommandName } from "../../core/commands";
import { anchoredPosition } from "../../core/block/blockGeometry";
import type { LibraryConflictMode } from "../../core/block/blockLibrary";
import { MAX_BASE_POINTS, validateBasePointName, validateBlockCategory, validateBlockName, validateInsertScale } from "../../core/block/blockRules";
import type { CadBlockPoint, Point2D } from "../../types/cad";
import { isSamePoint } from "../drawing/newEntities";
import { endedMessage, guideLine, NOT_READY_MESSAGE, startWithTargets } from "./editCommands";
import type { Step, Targets } from "./editCommands";
import { withAttributeValues } from "./attributeCommands";
import { NO_DOCUMENT_MESSAGE } from "./types";
import type { AppCommandContext, AppCommandDefinition, BlockSource } from "./types";

type Done = { type: "done"; messages: readonly string[] };

/** ブロック編集(BEDIT)の最中に、ブロック表を変えるコマンドを断る文 */
export const IN_BLOCK_EDITOR_MESSAGE = "ブロック編集中は、使えません(BCLOSE でブロック編集を終えてから、お試しください)";

function readyOrDone(context: AppCommandContext): Done | null {
  if (!context.isDocumentOpen) return { type: "done", messages: [NO_DOCUMENT_MESSAGE] };
  if (!context.editing.ready) return { type: "done", messages: [NOT_READY_MESSAGE] };
  return null;
}

/** ブロック表を変えるコマンド(BLOCK・BLOCKINDEP・BEDIT)は、ブロック編集の最中には断る */
function notInEditor(context: AppCommandContext): Done | null {
  return context.blockEditing !== undefined && context.blockEditing !== null ? { type: "done", messages: [IN_BLOCK_EDITOR_MESSAGE] } : null;
}

/** 名前の一覧の案内(多いときは、数だけ) */
function namesHint(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length > 8) return `(${names.length} 個のブロックがあります。BLOCKS で一覧を表示)`;
  return `(${names.join("・")})`;
}

// ---- BLOCK ----

function blockBaseStep(targets: Targets, name: string, category: string | null, redefine: boolean): Step {
  const step: Step = {
    type: "prompt",
    prompt: "基準点を指示してください(挿入のときに、挿入点へ合わせる点)",
    expect: "point",
    acceptsEnter: true,
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("BLOCK", "ブロックは作られませんでした")] };
      if (input.kind !== "point") return step;
      return { type: "done", requests: [{ type: "createBlock", ids: targets, name, category, basePoint: input.point, redefine }] };
    },
  };
  return step;
}

function blockCategoryStep(targets: Targets, name: string, redefine: boolean): Step {
  const step: Step = {
    type: "prompt",
    prompt: "分類を入力してください(Enter = 分類なし)",
    expect: "text",
    onInput: (input) => {
      const category = validateBlockCategory(input.text);
      if (!category.ok) return { ...step, messages: [category.error] };
      return blockBaseStep(targets, name, category.value, redefine);
    },
  };
  return step;
}

function blockRedefineStep(targets: Targets, name: string): Step {
  const step: Step = {
    type: "prompt",
    prompt: `ブロック「${name}」は、すでにあります。選んだ図形で定義し直しますか? [はい(Y)/いいえ(N)](Enter = いいえ)`,
    expect: "text",
    onInput: (input) => {
      const answer = normalizeCommandName(input.text);
      if (answer === "Y" || answer === "はい") return blockCategoryStep(targets, name, true);
      if (answer === "" || answer === "N" || answer === "いいえ") return { type: "done", messages: [endedMessage("BLOCK", "ブロックは作られませんでした")] };
      return { ...step, messages: ["Y(はい)か N(いいえ)で答えてください"] };
    },
  };
  return step;
}

function blockNameStep(context: AppCommandContext, targets: Targets, notice: readonly string[]): Step {
  const names = context.editing.blockNames();
  const step: Step = {
    type: "prompt",
    prompt: "ブロック名を入力してください",
    expect: "text",
    messages: notice,
    onInput: (input) => {
      const text = input.text.trim();
      const existing = names.find((name) => name.toUpperCase() === text.toUpperCase());
      if (existing !== undefined) return blockRedefineStep(targets, existing);
      const checked = validateBlockName(text, names.map((name) => ({ name })));
      if (!checked.ok) return { ...step, messages: [checked.error] };
      return blockCategoryStep(targets, checked.value, false);
    },
  };
  return step;
}

// ---- INSERT ----

const toDegrees = (radians: number): number => (radians * 180) / Math.PI;

/**
 * 挿入するブロック。source = 出どころ(図面・ライブラリ)。library があれば、ライブラリから取り込んで置く(mode = 図面に同じ名前があるときの扱い)。
 * anchor = 挿入点に合わせる、名前付きの基準点(Phase 20b。null なら、ブロックの基準点)
 */
type InsertTarget = { name: string; source: BlockSource; library?: { mode: LibraryConflictMode } };
type Anchor = { name: string; point: Point2D } | null;

/** 指示した点 picked・倍率・回転から、参照の挿入点(基準点が来る位置)。名前付きの基準点なら、その点が picked に来る */
function positionFor(context: AppCommandContext, target: InsertTarget, anchor: Anchor, picked: Point2D, scale: number, rotation: number): Point2D {
  if (anchor === null) return picked;
  const anchors = context.editing.blockAnchors(target.name, target.source);
  return anchors === null ? picked : anchoredPosition(anchors.basePoint, anchor.point, picked, scale, rotation);
}

function insertRequest(target: InsertTarget, position: Point2D, scale: number, rotation: number, attributes?: Record<string, string>) {
  return {
    type: "insertBlock" as const,
    name: target.name,
    position,
    scale,
    rotation,
    ...(target.library === undefined ? {} : { library: target.library }),
    ...(attributes === undefined ? {} : { attributes }),
  };
}

function insertRotationStep(context: AppCommandContext, target: InsertTarget, anchor: Anchor, picked: Point2D, scale: number): Step {
  const preview = context.editing.createBlockPreview(target.name, target.source);
  const at = (rotation: number): Point2D => positionFor(context, target, anchor, picked, scale, rotation);
  // ブロックに属性があれば、置く位置が決まったあとで、値を順に聞く(Phase 20d。Enter = 既定値)
  const finish = (rotation: number) =>
    withAttributeValues(context.editing.blockAttributes(target.name, target.source), (attributes) => ({ type: "done" as const, requests: [insertRequest(target, at(rotation), scale, rotation, attributes)] }));
  const step: Step = {
    type: "prompt",
    prompt: "回転角を指示するか、数値(度)で入力してください(Enter = 0度)",
    expect: "point",
    acceptsEnter: true,
    acceptsDistance: true,
    numberMeaning: "angle",
    basePoint: picked,
    preview: (cursor) => {
      if (isSamePoint(picked, cursor)) return preview(at(0), scale, 0);
      const rotation = Math.atan2(cursor.y - picked.y, cursor.x - picked.x);
      return [...preview(at(rotation), scale, rotation), guideLine(picked, cursor)];
    },
    onInput: (input) => {
      if (input.kind === "enter") return finish(0);
      if (input.kind === "distance") {
        if (!Number.isFinite(input.value)) return { ...step, messages: ["角度が正しくありません"] };
        return finish(((input.value % 360) * Math.PI) / 180);
      }
      if (input.kind !== "point") return step;
      if (isSamePoint(picked, input.point)) return { ...step, messages: ["挿入点と同じ点です(角度が決まりません)。別の点を指示してください"] };
      const degrees = toDegrees(Math.atan2(input.point.y - picked.y, input.point.x - picked.x));
      return finish((degrees * Math.PI) / 180);
    },
  };
  return step;
}

function insertScaleStep(context: AppCommandContext, target: InsertTarget, anchor: Anchor, picked: Point2D): Step {
  const step: Step = {
    type: "prompt",
    prompt: "倍率を入力してください(Enter = 1)",
    expect: "point",
    acceptsEnter: true,
    acceptsDistance: true,
    numberMeaning: "plain",
    onInput: (input) => {
      if (input.kind === "enter") return insertRotationStep(context, target, anchor, picked, 1);
      if (input.kind !== "distance") return { ...step, messages: ["倍率は、数値で入力してください"] };
      const scale = validateInsertScale(input.value);
      if (!scale.ok) return { ...step, messages: [scale.error] };
      return insertRotationStep(context, target, anchor, picked, scale.value);
    },
  };
  return step;
}

/** 挿入点に合わせる基準点を選ぶ(名前付きの基準点。Enter = ブロックの基準点) */
function insertAnchorStep(context: AppCommandContext, target: InsertTarget, points: readonly CadBlockPoint[]): Step {
  const step: Step = {
    type: "prompt",
    prompt: `挿入点に合わせる基準点の名前を入力してください(Enter = ブロックの基準点)(${points.map((point) => point.name).join("・")})`,
    expect: "text",
    onInput: (input) => {
      const text = input.text.trim();
      if (text === "") return insertPointStep(context, target, null);
      const found = points.find((point) => point.name.toUpperCase() === text.toUpperCase());
      if (found === undefined) return { ...step, messages: [`基準点「${text}」はありません`] };
      return insertPointStep(context, target, { name: found.name, point: found.point });
    },
  };
  return step;
}

function insertPointStep(context: AppCommandContext, target: InsertTarget, anchor: Anchor): Step {
  const preview = context.editing.createBlockPreview(target.name, target.source);
  const points = context.editing.blockAnchors(target.name, target.source)?.points ?? [];
  const where = anchor === null ? "" : `(基準点「${anchor.name}」を合わせます)`;
  const option = points.length > 0 ? ` [基準点(B)]` : "";
  const step: Step = {
    type: "prompt",
    prompt: `ブロック「${target.name}」の挿入点を指示してください${where}${option}`,
    expect: "point",
    acceptsEnter: true,
    ...(points.length > 0 ? { keywords: ["B"] } : {}),
    preview: (cursor) => preview(positionFor(context, target, anchor, cursor, 1, 0), 1, 0),
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("INSERT", "ブロックは挿入されませんでした")] };
      if (input.kind === "keyword") return insertAnchorStep(context, target, points);
      if (input.kind !== "point") return step;
      return insertScaleStep(context, target, anchor, input.point);
    },
  };
  return step;
}

/** INSERT。前回挿入したブロック名を覚えておき、Enter で同じブロックを挿入できる。図面に無い名前は、ブロックライブラリから探す(Phase 20b) */
function createInsertCommand(): AppCommandDefinition {
  let lastName: string | null = null;
  return {
    name: "INSERT",
    aliases: ["I"],
    description: "ブロックを挿入する(挿入点・倍率・回転。図面に無いブロックは、ブロックライブラリから)",
    start: (context) => {
      const notReady = readyOrDone(context);
      if (notReady !== null) return notReady;
      if (!context.drawTarget.ok) return { type: "done", messages: [context.drawTarget.reason] };
      const names = context.editing.blockNames();
      const libraryNames = context.editing.libraryNames();
      if (names.length === 0 && libraryNames.length === 0) return { type: "done", messages: ["ブロックがありません。BLOCK でブロックを作るか、ブロックライブラリ(BLOCKLIB)に登録してから、お試しください"] };
      const find = (list: readonly string[], text: string): string | undefined => list.find((name) => name.toUpperCase() === text.trim().toUpperCase());
      const resolve = (text: string): InsertTarget | undefined => {
        const inDrawing = find(names, text);
        if (inDrawing !== undefined) return { name: inDrawing, source: "drawing" };
        const inLibrary = find(libraryNames, text);
        return inLibrary === undefined ? undefined : { name: inLibrary, source: "library", library: { mode: "useDrawing" } };
      };
      const fallback = lastName !== null ? resolve(lastName) ?? null : null;
      const step: Step = {
        type: "prompt",
        prompt: `挿入するブロック名を入力してください${fallback === null ? "" : `(Enter = 「${fallback.name}」)`}${namesHint(names)}`,
        expect: "text",
        onInput: (input) => {
          const text = input.text.trim();
          const target = text === "" ? fallback ?? undefined : resolve(text);
          if (target === undefined) return { ...step, messages: [text === "" ? "ブロック名を入力してください" : `ブロック「${text}」は、図面にもブロックライブラリにもありません`] };
          lastName = target.name;
          const notice = target.source === "library" ? ["ブロックライブラリから挿入します(図面に、定義を取り込みます)"] : [];
          return { ...insertPointStep(context, target, null), messages: notice };
        },
      };
      return step;
    },
  };
}

/** ライブラリから挿入する(ライブラリのパネルの「挿入」)。図面に同じ名前のブロックがあれば、どちらを使うかを聞く */
function libraryInsertStart(context: AppCommandContext): Step | Done {
  const notReady = readyOrDone(context);
  if (notReady !== null) return notReady;
  if (!context.drawTarget.ok) return { type: "done", messages: [context.drawTarget.reason] };
  const libraryNames = context.editing.libraryNames();
  if (libraryNames.length === 0) return { type: "done", messages: ["ブロックライブラリに、ブロックがありません"] };
  const step: Step = {
    type: "prompt",
    prompt: `ライブラリから挿入するブロック名を入力してください${namesHint(libraryNames)}`,
    expect: "text",
    onInput: (input) => {
      const text = input.text.trim();
      const name = libraryNames.find((item) => item.toUpperCase() === text.toUpperCase());
      if (name === undefined) return { ...step, messages: [`ブロック「${text}」は、ブロックライブラリにありません`] };
      const inDrawing = context.editing.blockNames().find((item) => item.toUpperCase() === name.toUpperCase());
      if (inDrawing === undefined) return insertPointStep(context, { name, source: "library", library: { mode: "useDrawing" } }, null);
      return libraryConflictStep(context, name, inDrawing);
    },
  };
  return step;
}

function libraryConflictStep(context: AppCommandContext, name: string, inDrawing: string): Step {
  const step: Step = {
    type: "prompt",
    prompt: `図面に、ブロック「${inDrawing}」があります。[図面のものを使う(U)/ライブラリの内容で定義し直す(R)](Enter = 図面のもの)`,
    expect: "text",
    onInput: (input) => {
      const answer = normalizeCommandName(input.text);
      if (answer === "" || answer === "U") return insertPointStep(context, { name: inDrawing, source: "drawing" }, null);
      if (answer === "R") {
        return {
          ...insertPointStep(context, { name, source: "library", library: { mode: "redefine" } }, null),
          messages: [`置くと、図面のブロック「${inDrawing}」が、ライブラリの内容で定義し直されます(その参照すべてが変わります。Undo で戻せます)`],
        };
      }
      return { ...step, messages: ["U(図面のものを使う)か R(定義し直す)で答えてください"] };
    },
  };
  return step;
}

// ---- BPOINT ----

/** 名前付きの基準点の位置を指示する */
function basePointLocationStep(id: string, blockName: string, name: string, replace: boolean): Step {
  const step: Step = {
    type: "prompt",
    prompt: `ブロック「${blockName}」の基準点「${name}」の位置を指示してください`,
    expect: "point",
    acceptsEnter: true,
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("BPOINT", "基準点は付けられませんでした")] };
      if (input.kind !== "point") return step;
      return { type: "done", requests: [{ type: "addBasePoint", id, name, point: input.point, replace }] };
    },
  };
  return step;
}

function basePointReplaceStep(id: string, blockName: string, name: string): Step {
  const step: Step = {
    type: "prompt",
    prompt: `基準点「${name}」は、すでにあります。位置を付け直しますか? [はい(Y)/いいえ(N)](Enter = いいえ)`,
    expect: "text",
    onInput: (input) => {
      const answer = normalizeCommandName(input.text);
      if (answer === "Y" || answer === "はい") return basePointLocationStep(id, blockName, name, true);
      if (answer === "" || answer === "N" || answer === "いいえ") return { type: "done", messages: [endedMessage("BPOINT", "基準点は付けられませんでした")] };
      return { ...step, messages: ["Y(はい)か N(いいえ)で答えてください"] };
    },
  };
  return step;
}

function basePointNameStep(context: AppCommandContext, id: string, blockName: string): Step {
  const points = context.editing.blockAnchors(blockName)?.points ?? [];
  const current = points.length === 0 ? "" : `(いまの基準点: ${points.map((point) => point.name).join("・")})`;
  const step: Step = {
    type: "prompt",
    prompt: `ブロック「${blockName}」に付ける基準点の名前を入力してください(例: Inlet・Outlet・Center)${current}`,
    expect: "text",
    onInput: (input) => {
      const existing = points.find((point) => point.name.toUpperCase() === input.text.trim().toUpperCase());
      if (existing !== undefined) return basePointReplaceStep(id, blockName, existing.name);
      const checked = validateBasePointName(input.text, points);
      if (!checked.ok) return { ...step, messages: [checked.error] };
      if (points.length >= MAX_BASE_POINTS) return { type: "done", messages: [`1つのブロックに付けられる基準点は ${MAX_BASE_POINTS} 個までです`] };
      return basePointLocationStep(id, blockName, checked.value, false);
    },
  };
  return step;
}

/** BPOINT: 置いた参照を選び(選択中の参照が1つなら、それ)、名前と位置を指示して、そのブロックに名前付きの基準点を付ける */
function bpointStart(context: AppCommandContext): Step | Done {
  const notReady = readyOrDone(context);
  if (notReady !== null) return notReady;
  const chosen = (id: string): Step | Done => {
    const name = context.editing.blockNameOf(id);
    if (name === null) return { type: "done", messages: ["ブロックの参照ではありません"] };
    return basePointNameStep(context, id, name);
  };
  const selected = context.editing.getSelection();
  if (selected.length === 1 && context.editing.blockNameOf(selected[0]) !== null) {
    const targets = context.editing.resolveTargets(selected);
    if (targets.editable.length === 1) return chosen(targets.editable[0]);
  }
  const step: Step = {
    type: "prompt",
    prompt: "名前付きの基準点を付ける、ブロックの参照をクリックしてください",
    expect: "point",
    acceptsEnter: true,
    rawPoints: true,
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("BPOINT", "基準点は付けられませんでした")] };
      if (input.kind !== "point") return step;
      const picked = context.editing.pickEntity(input.point, "基準点の追加", "insert");
      if (!picked.ok) return { ...step, messages: [picked.message] };
      const next = chosen(picked.id);
      return next;
    },
  };
  return step;
}

// ---- BEDIT ----

function beditStart(context: AppCommandContext) {
  const names = context.editing.blockNames();
  if (names.length === 0) return { type: "done" as const, messages: ["ブロックがありません"] };
  const resolve = (text: string): string | undefined => names.find((name) => name.toUpperCase() === text.trim().toUpperCase());
  // Enter の既定は、選択中の参照のブロック
  const selected = context.editing.getSelection().map((id) => context.editing.blockNameOf(id)).find((name): name is string => name !== null) ?? null;
  const step: Step = {
    type: "prompt",
    prompt: `編集するブロック名を入力してください${selected === null ? "" : `(Enter = 「${selected}」)`}${namesHint(names)}`,
    expect: "text",
    onInput: (input) => {
      const text = input.text.trim();
      const name = text === "" ? selected ?? undefined : resolve(text);
      if (name === undefined) return { ...step, messages: [text === "" ? "ブロック名を入力してください" : `ブロック「${text}」がありません`] };
      return { type: "done", requests: [{ type: "openBlockEditor", name }] };
    },
  };
  return step;
}

function bcloseStep(name: string): Step {
  const step: Step = {
    type: "prompt",
    prompt: `ブロック「${name}」の変更を保存しますか? [保存(S)/破棄(D)](Enter = 保存)`,
    expect: "text",
    onInput: (input) => {
      const answer = normalizeCommandName(input.text);
      if (answer === "" || answer === "S" || answer === "保存" || answer === "Y") return { type: "done", requests: [{ type: "closeBlockEditor", save: true }] };
      if (answer === "D" || answer === "破棄" || answer === "N") return { type: "done", requests: [{ type: "closeBlockEditor", save: false }] };
      return { ...step, messages: ["S(保存)か D(破棄)で答えてください"] };
    },
  };
  return step;
}

export const BLOCK_COMMANDS: readonly AppCommandDefinition[] = [
  {
    name: "BLOCK",
    aliases: ["B"],
    description: "選んだ図形で、ブロックを作る(名前・分類・基準点。元の図形は、ブロックの参照になる)",
    start: (context) => notInEditor(context) ?? startWithTargets("BLOCK", context, (targets, notice) => blockNameStep(context, targets, notice)),
  },
  createInsertCommand(),
  {
    name: "EXPLODE",
    aliases: ["X"],
    description: "ブロックの参照を、中身の図形に分解する",
    start: (context) => startWithTargets("EXPLODE", context, (targets, notice) => ({ type: "done", messages: notice, requests: [{ type: "explodeInserts", ids: targets }] })),
  },
  {
    name: "BLOCKINDEP",
    description: "ブロックの参照を、元の定義から独立させる(定義の写しを、新しい名前で作る)",
    start: (context) => notInEditor(context) ?? startWithTargets("BLOCKINDEP", context, (targets, notice) => ({ type: "done", messages: notice, requests: [{ type: "makeIndependent", ids: targets }] })),
  },
  {
    name: "BEDIT",
    aliases: ["BE"],
    description: "ブロックの定義を編集する(定義の中身だけを表示。BCLOSE で保存して、参照に反映)",
    start: (context) => readyOrDone(context) ?? notInEditor(context) ?? beditStart(context),
  },
  {
    name: "BCLOSE",
    description: "ブロック編集を終える(保存するか、破棄するか)",
    start: (context) => (context.blockEditing === undefined || context.blockEditing === null ? { type: "done", messages: ["ブロック編集中ではありません"] } : bcloseStep(context.blockEditing)),
  },
  {
    name: "BLOCKS",
    description: "ブロックの一覧のパネルを開く",
    start: (context) => (context.isDocumentOpen ? { type: "done", requests: [{ type: "openBlocks" }] } : { type: "done", messages: [NO_DOCUMENT_MESSAGE] }),
  },
  {
    name: "BLOCKLIB",
    description: "ブロックライブラリのパネルを開く(登録したブロックを、別の図面でも使う)",
    start: () => ({ type: "done", requests: [{ type: "openBlockLibrary" }] }),
  },
  {
    name: "LIBINSERT",
    description: "ブロックライブラリから、ブロックを挿入する(図面に同じ名前があれば、どちらを使うか聞く)",
    start: (context) => libraryInsertStart(context),
  },
  {
    name: "BPOINT",
    description: "ブロックに、名前付きの基準点(Inlet・Outlet など)を付ける(置いた参照の上で指示する)",
    start: (context) => notInEditor(context) ?? bpointStart(context),
  },
];
