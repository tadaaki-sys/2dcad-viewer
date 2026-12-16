// 内蔵のテンプレート(Phase 28c。要件 59)の中身を作る: 空白・コンベヤ 3 面図・工場レイアウト。
// 画面にも保存先にも依存しない。図面は、ふだんの操作(レイアウト・図枠・表題欄・機械)と同じ関数で組み立てる(= 検査も同じ)。
import { BYLAYER_ALL } from "../../core/style/byLayer";
import { createDocument } from "../../core/model/document";
import { DEFAULT_MACHINE_GAP } from "../../core/machine/machineRules";
import { defaultDimensionStyleTable } from "../../core/dimension/dimensionStyle";
import { defaultTextStyleTable } from "../../core/text/textStyle";
import type { BuiltinTemplateId } from "../../core/template/templateRules";
import type { ProjectContent } from "../../core/project/projectFormat";
import type { CadBounds, CadLayer, PaperSize } from "../../types/cad";
import { DocumentSession } from "./documentSession";
import type { EditOutcome } from "./editing";
import { createLayout } from "./layouts";
import { placeMachine } from "./machine";
import { renderModelFromDocument } from "./renderModel";
import { placeTitleBlock, setLayoutFrame } from "./titleBlocks";

/** 工場レイアウトのレイヤー(レイヤー「0」のあとに足す。色・線種は、現場の図面で見分けやすいもの) */
export const FACTORY_LAYERS: readonly CadLayer[] = [
  { name: "建屋", color: "#9aa0a6", visible: true },
  { name: "通り芯", color: "#ff5252", visible: true, lineType: "CENTER" },
  { name: "設備", color: "#4fc3f7", visible: true },
  { name: "コンベヤ", color: "#ffd54f", visible: true },
  { name: "配管", color: "#66bb6a", visible: true, lineType: "DASHED" },
  { name: "寸法", color: "#4dd0e1", visible: true },
  { name: "文字", color: "#ffffff", visible: true },
];

/** 工場レイアウトのビューポートが映す範囲の初期値(mm。60m × 40m。用紙の A1 に尺度 1:100 前後で入る) */
const FACTORY_VIEW_BOUNDS: CadBounds = { min: { x: 0, y: 0 }, max: { x: 60_000, y: 40_000 } };

function must(outcome: EditOutcome, what: string): void {
  if (!outcome.ok) throw new Error(`内蔵のテンプレートを作れませんでした(${what}: ${outcome.message})`);
}

function blankSession(extraLayers: readonly CadLayer[]): DocumentSession {
  const layers: CadLayer[] = [{ name: "0", color: "#ffffff", visible: true }, ...extraLayers.map((layer) => ({ ...layer }))];
  return new DocumentSession(createDocument({ layers, entities: [] }));
}

/** A3・A1 などの横長のレイアウトを 1 枚足し、図枠(とじしろあり)と標準の表題欄を付ける */
function addSheet(session: DocumentSession, paper: PaperSize, modelBounds: CadBounds | null): void {
  const created = createLayout(session, { paper, orientation: "landscape", modelBounds });
  must(created, "レイアウト");
  const name = created.name;
  if (name === undefined) throw new Error("内蔵のテンプレートを作れませんでした(レイアウトの名前が分かりません)");
  must(setLayoutFrame(session, name, { binding: true }), "図枠");
  must(placeTitleBlock(session, name, { kind: "standard" }), "表題欄");
}

/** 内蔵のテンプレートの中身(図面とスタイル)。呼ぶたびに作り直す(図面は、どこにも共有しない) */
export function builtinTemplateContent(id: BuiltinTemplateId): ProjectContent {
  let session: DocumentSession;
  if (id === "blank") {
    session = blankSession([]);
  } else if (id === "conveyor3view") {
    session = blankSession([]);
    must(
      placeMachine(session, { position: { x: 0, y: 0 }, length: 3000, width: 600, gap: DEFAULT_MACHINE_GAP }, { layer: "0", color: "#ffffff", byLayer: BYLAYER_ALL }),
      "機械",
    );
    addSheet(session, "A3", renderModelFromDocument(session.document).bounds);
  } else {
    session = blankSession(FACTORY_LAYERS);
    addSheet(session, "A1", FACTORY_VIEW_BOUNDS);
  }
  return {
    document: session.document,
    styles: { text: defaultTextStyleTable(), dimension: defaultDimensionStyleTable() },
    source: null,
    savedAt: new Date().toISOString(),
  };
}
