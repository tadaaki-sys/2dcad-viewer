// ブロックのコマンド(BLOCK・INSERT・EXPLODE・BLOCKINDEP・BEDIT・BCLOSE・BLOCKS。Phase 20a)。
// React にも画面にも依存しない。図面は直接変更せず、依頼を返す(app/document/blocks.ts が適用する)。
import { normalizeCommandName } from "../../core/commands";
import { validateBlockCategory, validateBlockName, validateInsertScale } from "../../core/block/blockRules";
import type { Point2D } from "../../types/cad";
import { isSamePoint } from "../drawing/newEntities";
import { endedMessage, guideLine, NOT_READY_MESSAGE, startWithTargets } from "./editCommands";
import type { Step, Targets } from "./editCommands";
import { NO_DOCUMENT_MESSAGE } from "./types";
import type { AppCommandContext, AppCommandDefinition } from "./types";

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

function insertRotationStep(context: AppCommandContext, name: string, position: Point2D, scale: number): Step {
  const preview = context.editing.createBlockPreview(name);
  const finish = (rotation: number) => ({ type: "done" as const, requests: [{ type: "insertBlock" as const, name, position, scale, rotation }] });
  const step: Step = {
    type: "prompt",
    prompt: "回転角を指示するか、数値(度)で入力してください(Enter = 0度)",
    expect: "point",
    acceptsEnter: true,
    acceptsDistance: true,
    numberMeaning: "angle",
    basePoint: position,
    preview: (cursor) => (isSamePoint(position, cursor) ? preview(position, scale, 0) : [...preview(position, scale, Math.atan2(cursor.y - position.y, cursor.x - position.x)), guideLine(position, cursor)]),
    onInput: (input) => {
      if (input.kind === "enter") return finish(0);
      if (input.kind === "distance") {
        if (!Number.isFinite(input.value)) return { ...step, messages: ["角度が正しくありません"] };
        return finish(((input.value % 360) * Math.PI) / 180);
      }
      if (input.kind !== "point") return step;
      if (isSamePoint(position, input.point)) return { ...step, messages: ["挿入点と同じ点です(角度が決まりません)。別の点を指示してください"] };
      const degrees = toDegrees(Math.atan2(input.point.y - position.y, input.point.x - position.x));
      return finish((degrees * Math.PI) / 180);
    },
  };
  return step;
}

function insertScaleStep(context: AppCommandContext, name: string, position: Point2D): Step {
  const step: Step = {
    type: "prompt",
    prompt: "倍率を入力してください(Enter = 1)",
    expect: "point",
    acceptsEnter: true,
    acceptsDistance: true,
    numberMeaning: "plain",
    onInput: (input) => {
      if (input.kind === "enter") return insertRotationStep(context, name, position, 1);
      if (input.kind !== "distance") return { ...step, messages: ["倍率は、数値で入力してください"] };
      const scale = validateInsertScale(input.value);
      if (!scale.ok) return { ...step, messages: [scale.error] };
      return insertRotationStep(context, name, position, scale.value);
    },
  };
  return step;
}

function insertPointStep(context: AppCommandContext, name: string): Step {
  const preview = context.editing.createBlockPreview(name);
  const step: Step = {
    type: "prompt",
    prompt: `ブロック「${name}」の挿入点を指示してください`,
    expect: "point",
    acceptsEnter: true,
    preview: (cursor) => preview(cursor, 1, 0),
    onInput: (input) => {
      if (input.kind === "enter") return { type: "done", messages: [endedMessage("INSERT", "ブロックは挿入されませんでした")] };
      if (input.kind !== "point") return step;
      return insertScaleStep(context, name, input.point);
    },
  };
  return step;
}

/** INSERT。前回挿入したブロック名を覚えておき、Enter で同じブロックを挿入できる */
function createInsertCommand(): AppCommandDefinition {
  let lastName: string | null = null;
  return {
    name: "INSERT",
    aliases: ["I"],
    description: "ブロックを挿入する(挿入点・倍率・回転)",
    start: (context) => {
      const notReady = readyOrDone(context);
      if (notReady !== null) return notReady;
      if (!context.drawTarget.ok) return { type: "done", messages: [context.drawTarget.reason] };
      const names = context.editing.blockNames();
      if (names.length === 0) return { type: "done", messages: ["ブロックがありません。BLOCK でブロックを作ってから、お試しください"] };
      const resolve = (text: string): string | undefined => names.find((name) => name.toUpperCase() === text.trim().toUpperCase());
      const fallback = lastName !== null ? resolve(lastName) ?? null : null;
      const step: Step = {
        type: "prompt",
        prompt: `挿入するブロック名を入力してください${fallback === null ? "" : `(Enter = 「${fallback}」)`}${namesHint(names)}`,
        expect: "text",
        onInput: (input) => {
          const text = input.text.trim();
          const name = text === "" ? fallback ?? undefined : resolve(text);
          if (name === undefined) return { ...step, messages: [text === "" ? "ブロック名を入力してください" : `ブロック「${text}」がありません`] };
          lastName = name;
          return insertPointStep(context, name);
        },
      };
      return step;
    },
  };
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
];
