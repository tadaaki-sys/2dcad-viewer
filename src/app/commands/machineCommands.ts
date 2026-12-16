// 機械(Phase 28b)のコマンド: MSHOW(図ごとの表示・非表示)・MALIGN(整列)・MACHINES(一覧のパネル)・MGUIDE(投影基準線の表示)。
// 機械を置く MACHINE は parametricCommands にある。React にも画面にも依存しない。図面は直接変更せず、依頼を返す(app/document/machineViews.ts が適用する)。
import { normalizeCommandName } from "../../core/commands";
import { MACHINE_VIEW_LABELS } from "../../core/machine/machineRules";
import { NOT_READY_MESSAGE } from "./editCommands";
import type { Step } from "./editCommands";
import { NO_DOCUMENT_MESSAGE } from "./types";
import type { AppCommandContext, AppCommandDefinition, MachineInfo } from "./types";

type Kind = "top" | "front" | "side";
type Done = { type: "done"; requests?: ReadonlyArray<import("./types").AppRequest>; messages?: readonly string[] };

const NO_MACHINE_MESSAGE = "機械がありません(MACHINE で置けます)";

function readyOrDone(context: AppCommandContext): Done | null {
  if (!context.isDocumentOpen) return { type: "done", messages: [NO_DOCUMENT_MESSAGE] };
  if (!context.editing.ready) return { type: "done", messages: [NOT_READY_MESSAGE] };
  return null;
}

const nameList = (machines: readonly MachineInfo[]): string => machines.map((machine) => machine.name).join("・");

/** 機械を選ぶ(名前を入力。1台だけなら、Enter でその機械) */
function machineStep(name: string, machines: readonly MachineInfo[], next: (machine: MachineInfo) => Step | Done): Step {
  const only = machines.length === 1 ? machines[0] : null;
  const step: Step = {
    type: "prompt",
    prompt: `${name}: 機械の名前を入力してください(${nameList(machines)}${only === null ? "" : `。Enter = ${only.name}`})`,
    expect: "text",
    onInput: (input) => {
      const text = input.text.trim();
      if (text === "") {
        if (only !== null) return next(only);
        return { type: "done", messages: [`${name} を終了しました(機械は変更されませんでした)`] };
      }
      const found = machines.find((machine) => machine.name.toUpperCase() === text.toUpperCase());
      if (found === undefined) return { ...step, messages: [`機械「${text}」はありません(${nameList(machines)})`] };
      return next(found);
    },
  };
  return step;
}

const KIND_KEYS: ReadonlyArray<{ keys: readonly string[]; kind: Kind }> = [
  { keys: ["T", "平面", "平面図"], kind: "top" },
  { keys: ["F", "正面", "正面図"], kind: "front" },
  { keys: ["S", "側面", "側面図"], kind: "side" },
];

function viewStateText(machine: MachineInfo): string {
  return (["top", "front", "side"] as const)
    .filter((kind) => machine.views[kind] !== undefined)
    .map((kind) => `${MACHINE_VIEW_LABELS[kind]}=${machine.views[kind]!.shown ? "表示" : "非表示"}`)
    .join("・");
}

/** MSHOW: 切り替える図を、T(平面)・F(正面)・S(側面)で選ぶ(スペース区切りで複数)。A = すべて表示 */
function toggleStep(machine: MachineInfo): Step {
  const step: Step = {
    type: "prompt",
    prompt: `機械「${machine.name}」(${viewStateText(machine)})。表示を切り替える図を入力してください[平面(T)・正面(F)・側面(S)。複数はスペース区切り。すべて表示(A)](Enter = 何もしない)`,
    expect: "text",
    onInput: (input) => {
      const text = input.text.trim();
      if (text === "") return { type: "done", messages: ["MSHOW を終了しました(表示は変わりませんでした)"] };
      const tokens = text.split(/[\s,、]+/).filter((token) => token !== "");
      if (tokens.length === 1 && ["A", "ALL", "すべて", "全部"].includes(normalizeCommandName(tokens[0]))) {
        const all: Partial<Record<Kind, boolean>> = {};
        for (const kind of ["top", "front", "side"] as const) if (machine.views[kind] !== undefined) all[kind] = true;
        return { type: "done", requests: [{ type: "setMachineViews", name: machine.name, visibility: all }] };
      }
      const visibility: Partial<Record<Kind, boolean>> = {};
      for (const token of tokens) {
        const found = KIND_KEYS.find((entry) => entry.keys.includes(normalizeCommandName(token)));
        if (found === undefined) return { ...step, messages: [`「${token}」は、図の種類ではありません。T(平面)・F(正面)・S(側面)か、A(すべて表示)で答えてください`] };
        const view = machine.views[found.kind];
        if (view === undefined) return { ...step, messages: [`機械「${machine.name}」に、${MACHINE_VIEW_LABELS[found.kind]}はありません`] };
        // 切り替え: いまの状態の反対(同じ図を 2 回書くと、元に戻る)
        visibility[found.kind] = !(visibility[found.kind] ?? view.shown);
      }
      return { type: "done", requests: [{ type: "setMachineViews", name: machine.name, visibility }] };
    },
  };
  return step;
}

function alignStep(machine: MachineInfo): Step {
  const step: Step = {
    type: "prompt",
    prompt: `機械「${machine.name}」の整列: [規則の位置へ(R)/投影基準線だけ(P)](Enter = R。R は、個別に動かした分を元に戻す。P は、正面図に左右・床の高さをそろえ、隙間はそのまま)`,
    expect: "text",
    onInput: (input) => {
      const answer = input.text.trim() === "" ? "R" : normalizeCommandName(input.text);
      if (answer === "R" || answer === "" || answer === "規則") return { type: "done", requests: [{ type: "alignMachine", name: machine.name, mode: "rule" }] };
      if (answer === "P" || answer === "投影") return { type: "done", requests: [{ type: "alignMachine", name: machine.name, mode: "projection" }] };
      return { ...step, messages: ["R(規則の位置へ)か P(投影基準線だけ)で答えてください"] };
    },
  };
  return step;
}

export const MACHINE_COMMANDS: readonly AppCommandDefinition[] = [
  {
    name: "MSHOW",
    description: "機械の図(平面・正面・側面)を、図ごとに表示・非表示にする(非表示でも、L・W の連動には加わる)",
    start: (context) => {
      const blocked = readyOrDone(context);
      if (blocked !== null) return blocked;
      const machines = context.editing.machines();
      if (machines.length === 0) return { type: "done", messages: [NO_MACHINE_MESSAGE] };
      return machineStep("MSHOW", machines, toggleStep);
    },
  },
  {
    name: "MALIGN",
    description: "機械の図を整列する(規則の位置へ戻す、または、投影基準線にそろえる)",
    start: (context) => {
      const blocked = readyOrDone(context);
      if (blocked !== null) return blocked;
      const machines = context.editing.machines();
      if (machines.length === 0) return { type: "done", messages: [NO_MACHINE_MESSAGE] };
      return machineStep("MALIGN", machines, alignStep);
    },
  },
  {
    name: "MACHINES",
    description: "機械の一覧のパネルを開く(図ごとの表示・非表示、整列)",
    start: (context) => (context.isDocumentOpen ? { type: "done", requests: [{ type: "openMachines" }] } : { type: "done", messages: [NO_DOCUMENT_MESSAGE] }),
  },
  {
    name: "MGUIDE",
    description: "機械の投影基準線(表示専用の補助線)の、オン・オフ",
    start: (context) => (context.isDocumentOpen ? { type: "done", requests: [{ type: "toggleMachineGuides" }] } : { type: "done", messages: [NO_DOCUMENT_MESSAGE] }),
  },
];
