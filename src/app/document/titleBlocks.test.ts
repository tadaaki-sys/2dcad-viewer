// 案件情報・図枠・表題欄(Phase 26): どれも Undo の 1 段階。表題欄の属性には案件情報が入り、レイアウトごとの上書きが優先する。
// ブロックの名前の変更に表題欄が追従し、表題欄に使っているブロックは削除できない。プロジェクトファイルに保存して読み戻せる
import { describe, expect, it } from "vitest";
import { createStandardTitleBlock, defaultTitleBlockPosition, frameRect, STANDARD_TITLE_BLOCK_NAME, titleBlockInsert } from "../../core/layout/paperContent";
import { createDocument } from "../../core/model";
import { parseProject, projectToJson } from "../../core/project/projectFormat";
import { DEFAULT_PDF_NAME_PATTERN } from "../../core/project/projectInfo";
import { normalizeDimensionStyleTable } from "../../core/dimension/dimensionStyle";
import { normalizeTextStyleTable } from "../../core/text/textStyle";
import type { CadBlock, CadLayer, CadLayout } from "../../types/cad";
import { deleteBlock, renameBlock } from "./blocks";
import { DocumentSession } from "./documentSession";
import { setPageSetup } from "./layouts";
import { moveTitleBlock, placeTitleBlock, removeTitleBlock, setLayoutFrame, setProjectInfo, setSheetInfo, setTitleBlockScale, setTitleBlockValue } from "./titleBlocks";

const LAYERS: CadLayer[] = [{ name: "0", color: "#ffffff", visible: true }];
const LAYOUTS: CadLayout[] = [
  { name: "工場", paper: "A3", orientation: "landscape", viewports: [{ id: "1", center: { x: 210, y: 148.5 }, width: 400, height: 277, viewCenter: { x: 0, y: 0 }, scale: 50, locked: false, hiddenLayers: [] }] },
  { name: "詳細", paper: "A4", orientation: "portrait", viewports: [] },
];

// 自社の表題欄(タグ: 図番・CHECKER[案件情報に無い])
const OWN: CadBlock = {
  name: "自社表題欄",
  basePoint: { x: 0, y: 0 },
  entities: [
    { id: "1", type: "LINE", layer: "0", color: "#ffffff", start: { x: -100, y: 0 }, end: { x: 0, y: 0 } },
    { id: "2", type: "TEXT", layer: "0", color: "#ffffff", position: { x: -90, y: 5 }, text: "図番", height: 3, rotation: 0, horizontalAlign: "left", verticalAlign: "middle", attribute: { prompt: "図番", defaultValue: "" } },
    { id: "3", type: "TEXT", layer: "0", color: "#ffffff", position: { x: -40, y: 5 }, text: "CHECKER", height: 3, rotation: 0, horizontalAlign: "left", verticalAlign: "middle", attribute: { prompt: "照査", defaultValue: "未" } },
  ],
};

function setup(blocks: CadBlock[] = [OWN]) {
  return new DocumentSession(createDocument({ layers: LAYERS, entities: [], layouts: LAYOUTS, blocks }));
}
const layoutOf = (session: DocumentSession, name: string) => session.document.layouts.find((layout) => layout.name === name)!;

describe("project information", () => {
  it("changes only the given fields (trimmed); one undo step; refuses control characters and unknown file name tokens", () => {
    const session = setup();
    expect(session.document.projectInfo.pdfNamePattern).toBe(DEFAULT_PDF_NAME_PATTERN);
    expect(setProjectInfo(session, { customer: " 山田工業 ", drawingNumber: "K-001" })).toMatchObject({ ok: true, message: "案件情報を変更しました(顧客・図番)" });
    expect(session.document.projectInfo).toMatchObject({ customer: "山田工業", drawingNumber: "K-001", projectName: "" });
    expect(session.nextUndoLabel).toBe("案件情報を変更");
    expect(setProjectInfo(session, { customer: "山田工業" }).message).toBe("変更はありません");
    expect(setProjectInfo(session, { note: "a\nb" }).ok).toBe(false);
    expect(setProjectInfo(session, { pdfNamePattern: "{図番}_{社名}" }).message).toContain("{社名}");
    expect(setProjectInfo(session, { pdfNamePattern: "" })).toMatchObject({ ok: false, message: "変更はありません" });
    session.undo();
    expect(session.document.projectInfo.customer).toBe("");
  });

  it("a layout overrides drawing name, number, date, revision and note; empty goes back to the drawing's value", () => {
    const session = setup();
    setProjectInfo(session, { drawingName: "全体", drawingNumber: "K-001" });
    expect(setSheetInfo(session, "工場", "drawingNumber", "K-002").ok).toBe(true);
    expect(layoutOf(session, "工場").sheetInfo).toEqual({ drawingNumber: "K-002" });
    expect(setSheetInfo(session, "工場", "drawingNumber", " ")).toMatchObject({ ok: true, message: "レイアウト「工場」の図番を、図面の案件情報に戻しました" });
    expect(layoutOf(session, "工場").sheetInfo).toBeUndefined();
    expect(setSheetInfo(session, "無い", "date", "x").ok).toBe(false);
  });
});

describe("frame", () => {
  it("10mm from the paper edge; binding makes the left 20mm; one undo step", () => {
    expect(frameRect({ paper: "A3", orientation: "landscape" })).toEqual({ min: { x: 10, y: 10 }, max: { x: 410, y: 287 } });
    expect(frameRect({ paper: "A4", orientation: "portrait", frame: { binding: true } })).toEqual({ min: { x: 20, y: 10 }, max: { x: 200, y: 287 } });
    const session = setup();
    expect(setLayoutFrame(session, "工場", { binding: true }).message).toContain("とじしろ 20mm");
    expect(layoutOf(session, "工場").frame).toEqual({ binding: true });
    expect(setLayoutFrame(session, "工場", { binding: true }).message).toBe("変更はありません");
    expect(setLayoutFrame(session, "工場", null).ok).toBe(true);
    expect(layoutOf(session, "工場").frame).toBeUndefined();
    session.undo();
    expect(layoutOf(session, "工場").frame).toEqual({ binding: true });
  });
});

describe("title block", () => {
  it("the standard title block is added to the drawing once, at the bottom right of the frame, and filled from the project information", () => {
    const session = setup();
    setProjectInfo(session, { customer: "山田工業", drawingName: "全体図", drawingNumber: "K-001", date: "2026/12/14" });
    setSheetInfo(session, "工場", "drawingName", "工場配置図");
    const placed = placeTitleBlock(session, "工場", { kind: "standard" });
    expect(placed).toMatchObject({ ok: true });
    expect(placed.message).toContain("ブロックを図面に足しました");
    expect(session.document.blocks.map((block) => block.name)).toEqual(["自社表題欄", STANDARD_TITLE_BLOCK_NAME]);
    expect(layoutOf(session, "工場").titleBlock).toEqual({ block: STANDARD_TITLE_BLOCK_NAME, position: { x: 410, y: 10 }, scale: 1 });
    const insert = titleBlockInsert(session.document, layoutOf(session, "工場"))!;
    expect(insert.attributes).toMatchObject({ CUSTOMER: "山田工業", DWGNAME: "工場配置図", DWGNO: "K-001", DATE: "2026/12/14", SCALE: "1:50", REV: "", DESIGNER: "" });
    // 2 枚目は、図面の値
    placeTitleBlock(session, "詳細", { kind: "standard" });
    expect(session.document.blocks).toHaveLength(2);
    expect(titleBlockInsert(session.document, layoutOf(session, "詳細"))!.attributes).toMatchObject({ DWGNAME: "全体図", SCALE: "" });
    // 案件情報を変えると、表題欄も変わる(データは 1 か所)
    setProjectInfo(session, { customer: "鈴木製作所" });
    expect(titleBlockInsert(session.document, layoutOf(session, "工場"))!.attributes?.CUSTOMER).toBe("鈴木製作所");
    // 置いたのは 1 段階で戻る(ブロックの追加も)
    session.undo();
    session.undo();
    session.undo();
    expect(layoutOf(session, "工場").titleBlock).toBeUndefined();
    expect(session.document.blocks).toHaveLength(1);
  });

  it("an own block: linked tags come from the project information, other tags are set per layout; switching keeps only tags of the new block", () => {
    const session = setup();
    setProjectInfo(session, { drawingNumber: "K-001" });
    expect(placeTitleBlock(session, "工場", { kind: "block", name: "自社表題欄" }).message).toContain("属性 2 個のうち、案件情報から入るもの 1 個");
    expect(titleBlockInsert(session.document, layoutOf(session, "工場"))!.attributes).toEqual({ 図番: "K-001", CHECKER: "未" });
    expect(setTitleBlockValue(session, "工場", "checker", "佐藤").ok).toBe(true);
    expect(titleBlockInsert(session.document, layoutOf(session, "工場"))!.attributes?.CHECKER).toBe("佐藤");
    expect(setTitleBlockValue(session, "工場", "図番", "x").message).toContain("案件情報から入ります");
    expect(setTitleBlockValue(session, "工場", "NONE", "x").message).toContain("ありません");
    expect(setTitleBlockValue(session, "工場", "CHECKER", "a\nb").ok).toBe(false);
    placeTitleBlock(session, "工場", { kind: "standard" });
    expect(layoutOf(session, "工場").titleBlock?.attributes).toBeUndefined();
    expect(placeTitleBlock(session, "工場", { kind: "block", name: "無い" }).message).toContain("ありません");
  });

  it("move, scale, remove; page setup moves a title block that is at the default corner", () => {
    const session = setup();
    expect(moveTitleBlock(session, "工場", { x: 1, y: 1 }).message).toContain("表題欄がありません");
    placeTitleBlock(session, "工場", { kind: "standard" });
    expect(setPageSetup(session, "工場", "A2", "landscape").ok).toBe(true);
    expect(layoutOf(session, "工場").titleBlock?.position).toEqual(defaultTitleBlockPosition({ paper: "A2", orientation: "landscape" }));
    expect(moveTitleBlock(session, "工場", { x: 300, y: 20 }).ok).toBe(true);
    setPageSetup(session, "工場", "A3", "landscape");
    expect(layoutOf(session, "工場").titleBlock?.position).toEqual({ x: 300, y: 20 });
    expect(moveTitleBlock(session, "工場", null).message).toBe("表題欄を図枠の右下に戻しました");
    expect(setTitleBlockScale(session, "工場", 0.5).ok).toBe(true);
    expect(setTitleBlockScale(session, "工場", 0).ok).toBe(false);
    expect(removeTitleBlock(session, "工場").ok).toBe(true);
    expect(removeTitleBlock(session, "工場").message).toBe("表題欄がありません");
    expect(session.document.blocks.some((block) => block.name === STANDARD_TITLE_BLOCK_NAME)).toBe(true);
  });

  it("a block whose base point is not the bottom right is placed inside the frame (its bounds' bottom right on the frame corner)", () => {
    // 基準点が左下の自社の表題欄(幅 100・高さ 20)
    const leftBase: CadBlock = { name: "左下基準", basePoint: { x: 0, y: 0 }, entities: [{ id: "1", type: "LINE", layer: "0", color: "#ffffff", start: { x: 0, y: 0 }, end: { x: 100, y: 20 } }] };
    const session = setup([leftBase]);
    placeTitleBlock(session, "工場", { kind: "block", name: "左下基準" });
    expect(layoutOf(session, "工場").titleBlock?.position).toEqual({ x: 310, y: 10 });
    moveTitleBlock(session, "工場", { x: 0, y: 0 });
    expect(moveTitleBlock(session, "工場", null).ok).toBe(true);
    expect(layoutOf(session, "工場").titleBlock?.position).toEqual({ x: 310, y: 10 });
    // 用紙を変えると、新しい図枠の右下へ(A4 横: 図枠の右下は 287,10)
    setPageSetup(session, "工場", "A4", "landscape");
    expect(layoutOf(session, "工場").titleBlock?.position).toEqual({ x: 187, y: 10 });
  });

  it("renaming the block follows into layouts; a block used as a title block cannot be deleted", () => {
    const session = setup();
    placeTitleBlock(session, "工場", { kind: "block", name: "自社表題欄" });
    expect(renameBlock(session, "自社表題欄", "社内表題欄").ok).toBe(true);
    expect(layoutOf(session, "工場").titleBlock?.block).toBe("社内表題欄");
    expect(deleteBlock(session, "社内表題欄").message).toContain("表題欄に使われている");
    session.undo();
    expect(layoutOf(session, "工場").titleBlock?.block).toBe("自社表題欄");
  });

  it("the standard block has the outline, labels and one attribute per field", () => {
    const block = createStandardTitleBlock();
    const tags = block.entities.flatMap((entity) => (entity.type === "TEXT" && entity.attribute !== undefined ? [entity.text] : []));
    expect(tags.sort()).toEqual(["CUSTOMER", "DATE", "DESIGNER", "DWGNAME", "DWGNO", "NOTE", "PROJECT", "REV", "SCALE"]);
  });
});

describe("project file version 5", () => {
  it("project information, frame, title block and sheet information round trip", () => {
    const session = setup();
    setProjectInfo(session, { customer: "山田工業", pdfNamePattern: "{図番}-{改訂}" });
    setLayoutFrame(session, "工場", { binding: false });
    placeTitleBlock(session, "工場", { kind: "block", name: "自社表題欄" });
    setTitleBlockValue(session, "工場", "CHECKER", "佐藤");
    setSheetInfo(session, "工場", "revision", "B");
    const content = { document: session.document, styles: { text: normalizeTextStyleTable(undefined), dimension: normalizeDimensionStyleTable(undefined) }, source: null, savedAt: "" };
    const json = JSON.parse(JSON.stringify(projectToJson(content)));
    expect(json.projectVersion).toBe(10);
    const back = parseProject(json).document;
    expect(back.projectInfo).toEqual(session.document.projectInfo);
    expect(back.layouts).toEqual(session.document.layouts);
    // 表題欄のブロックが無い・知らない項目は、読まない
    const broken = structuredClone(json);
    broken.layouts[0].titleBlock.block = "無い";
    expect(() => parseProject(broken)).toThrow("ブロック「無い」がありません");
    const twice = structuredClone(json);
    twice.layouts[0].titleBlock.attributes = { checker: "a", CHECKER: "b" };
    expect(() => parseProject(twice)).toThrow("重なります");
    const badSheet = structuredClone(json);
    badSheet.layouts[0].sheetInfo = { customer: "x" };
    expect(() => parseProject(badSheet)).toThrow("上書きできない");
  });
});
