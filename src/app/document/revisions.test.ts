// 改訂(Phase 32): 足す・直す・消す・並べ替え。どれも Undo の 1 段階。最新の記号は案件情報の「改訂」(表題欄)に入る。
// 用紙の改訂表は、改訂の表から行を作る(画面と PDF で同じ)。プロジェクトファイルに保存して読み戻せる。テンプレートには改訂を残さない
import { describe, expect, it } from "vitest";
import { normalizeDimensionStyleTable } from "../../core/dimension/dimensionStyle";
import { createStandardTitleBlock, STANDARD_TITLE_BLOCK_NAME, titleBlockInsert } from "../../core/layout/paperContent";
import { createDocument } from "../../core/model";
import { parseProject, projectToJson } from "../../core/project/projectFormat";
import type { ProjectContent } from "../../core/project/projectFormat";
import { migrateProject } from "../../core/project/projectMigration";
import { templateContentOf } from "../../core/template/templateRules";
import { normalizeTextStyleTable } from "../../core/text/textStyle";
import type { CadLayer, CadLayout } from "../../types/cad";
import { DocumentSession } from "./documentSession";
import { paperModelFor } from "./renderModel";
import { addRevision, deleteRevision, moveRevision, moveRevisionTable, placeRevisionTable, removeRevisionTable, revisionDefaults, setRevisionTableScale, updateRevision } from "./revisions";
import { setProjectInfo } from "./titleBlocks";

const LAYERS: CadLayer[] = [{ name: "0", color: "#ffffff", visible: true }];
const LAYOUTS: CadLayout[] = [
  { name: "工場", paper: "A3", orientation: "landscape", viewports: [], titleBlock: { block: STANDARD_TITLE_BLOCK_NAME, position: { x: 410, y: 10 }, scale: 1 } },
  { name: "詳細", paper: "A4", orientation: "portrait", viewports: [] },
];
const TODAY = "2026/12/18";

function setup() {
  return new DocumentSession(createDocument({ layers: LAYERS, entities: [], layouts: LAYOUTS, blocks: [createStandardTitleBlock()] }));
}
const layoutOf = (session: DocumentSession, name: string) => session.document.layouts.find((layout) => layout.name === name)!;
const numbers = (session: DocumentSession) => session.document.revisions.map((revision) => revision.number);
const contentOf = (session: DocumentSession): ProjectContent => ({ document: session.document, styles: { text: normalizeTextStyleTable(undefined), dimension: normalizeDimensionStyleTable(undefined) }, source: null, savedAt: "" });

describe("revisions (Phase 32)", () => {
  it("adds with the next number, today's date and the designer; sets the project revision (title block) in the same undo step", () => {
    const session = setup();
    setProjectInfo(session, { designer: "山田", revision: "手入力" });
    expect(revisionDefaults(session.document, TODAY)).toEqual({ number: "A", date: TODAY, description: "", designer: "山田" });
    expect(addRevision(session, TODAY, { description: "初版" })).toEqual({ ok: true, message: "改訂「A」を足しました。案件情報の改訂を「手入力」から「A」にしました" });
    expect(session.document.revisions).toEqual([{ number: "A", date: TODAY, description: "初版", designer: "山田" }]);
    expect(session.document.projectInfo.revision).toBe("A");
    expect(titleBlockInsert(session.document, layoutOf(session, "工場"))?.attributes?.REV).toBe("A");
    expect(session.nextUndoLabel).toBe("改訂「A」を追加");
    expect(addRevision(session, TODAY)).toMatchObject({ ok: true, message: "改訂「B」を足しました。案件情報の改訂を「A」から「B」にしました" });
    // Undo の 1 段階で、改訂も案件情報も戻る
    session.undo();
    expect(numbers(session)).toEqual(["A"]);
    expect(session.document.projectInfo.revision).toBe("A");
    session.undo();
    expect(numbers(session)).toEqual([]);
    expect(session.document.projectInfo.revision).toBe("手入力");
    session.redo();
    session.redo();
    expect(numbers(session)).toEqual(["A", "B"]);
    expect(session.document.projectInfo.revision).toBe("B");
  });

  it("refuses a duplicate or empty number and bad text, without changing anything", () => {
    const session = setup();
    addRevision(session, TODAY);
    expect(addRevision(session, TODAY, { number: "a" })).toMatchObject({ ok: false, message: "改訂を足せませんでした: 改訂の記号「a」は、すでに使われています" });
    expect(addRevision(session, TODAY, { number: " " }).ok).toBe(false);
    expect(addRevision(session, TODAY, { description: "1行目\n2行目" }).ok).toBe(false);
    expect(numbers(session)).toEqual(["A"]);
    expect(session.nextUndoLabel).toBe("改訂「A」を追加");
  });

  it("edits fields; renaming the latest keeps a linked project revision in step, but leaves a hand-typed one alone", () => {
    const session = setup();
    addRevision(session, TODAY);
    addRevision(session, TODAY);
    expect(updateRevision(session, 0, { description: " 初版 " })).toEqual({ ok: true, message: "改訂「A」の内容を変更しました" });
    expect(session.document.revisions[0].description).toBe("初版");
    expect(updateRevision(session, 0, { description: "初版" }).message).toBe("変更はありません");
    expect(updateRevision(session, 0, { number: "B" }).ok).toBe(false);
    expect(updateRevision(session, 1, { number: "B1" })).toEqual({ ok: true, message: "改訂「B1」の記号を変更しました。案件情報の改訂を「B」から「B1」にしました" });
    expect(session.document.projectInfo.revision).toBe("B1");
    setProjectInfo(session, { revision: "手入力" });
    expect(updateRevision(session, 1, { number: "B2" }).message).toBe("改訂「B2」の記号を変更しました");
    expect(session.document.projectInfo.revision).toBe("手入力");
    expect(updateRevision(session, 5, { description: "x" }).ok).toBe(false);
  });

  it("deletes and reorders; the project revision follows the new latest when it was linked; each one undo step", () => {
    const session = setup();
    addRevision(session, TODAY);
    addRevision(session, TODAY);
    addRevision(session, TODAY);
    expect(moveRevision(session, 0, 1)).toEqual({ ok: true, message: "改訂「A」を新しい方へ動かしました" });
    expect(numbers(session)).toEqual(["B", "A", "C"]);
    expect(moveRevision(session, 2, 1)).toMatchObject({ ok: false, message: "変更はありません" });
    expect(moveRevision(session, 1, 1)).toEqual({ ok: true, message: "改訂「A」を新しい方へ動かしました。案件情報の改訂を「C」から「A」にしました" });
    expect(deleteRevision(session, 2)).toEqual({ ok: true, message: "改訂「A」を消しました。案件情報の改訂を「A」から「C」にしました" });
    expect(numbers(session)).toEqual(["B", "C"]);
    session.undo();
    expect(numbers(session)).toEqual(["B", "C", "A"]);
    expect(session.document.projectInfo.revision).toBe("A");
    deleteRevision(session, 0);
    deleteRevision(session, 0);
    expect(deleteRevision(session, 0)).toEqual({ ok: true, message: "改訂「A」を消しました。案件情報の改訂「A」を空にしました" });
    expect(session.document.projectInfo.revision).toBe("");
  });

  it("places, moves, scales and removes the revision table on a layout; rows follow the revisions (screen and PDF use the same paper model)", () => {
    const session = setup();
    expect(placeRevisionTable(session, "工場")).toEqual({ ok: true, message: "レイアウト「工場」に改訂表を置きました(改訂 0 件)" });
    // 標準の表題欄(高さ 40mm)の上
    expect(layoutOf(session, "工場").revisionTable).toEqual({ position: { x: 410, y: 50 }, scale: 1 });
    expect(placeRevisionTable(session, "工場").ok).toBe(false);
    addRevision(session, TODAY, { description: "初版" });
    const texts = () => paperModelFor(session.document, layoutOf(session, "工場"))!.entities.flatMap((entity) => (entity.type === "TEXT" ? [entity.text] : []));
    expect(texts()).toEqual(expect.arrayContaining(["記号", "A", "初版", TODAY]));
    // 表題欄も、そのまま描く
    expect(paperModelFor(session.document, layoutOf(session, "工場"))!.entities[0].id).toBe("title-block");
    expect(moveRevisionTable(session, "工場", { x: 300, y: 100 })).toEqual({ ok: true, message: "改訂表を 300,100 に動かしました" });
    expect(moveRevisionTable(session, "工場", { x: 100, y: 100 }).message).toContain("はみ出しています");
    expect(moveRevisionTable(session, "工場", null)).toMatchObject({ ok: true, message: "改訂表を、表題欄の上に戻しました" });
    expect(setRevisionTableScale(session, "工場", 0.5)).toMatchObject({ ok: true });
    expect(setRevisionTableScale(session, "工場", 20).ok).toBe(false);
    expect(removeRevisionTable(session, "工場").ok).toBe(true);
    expect(layoutOf(session, "工場").revisionTable).toBeUndefined();
    session.undo();
    expect(layoutOf(session, "工場").revisionTable?.scale).toBe(0.5);
    // 表題欄の無いレイアウトでは、図枠の右下(A4 縦: 200,10)
    expect(placeRevisionTable(session, "詳細").ok).toBe(true);
    expect(layoutOf(session, "詳細").revisionTable?.position).toEqual({ x: 200, y: 10 });
    // 表題欄も改訂表も無ければ、用紙に描くものは無い
    expect(paperModelFor(session.document, { name: "空", paper: "A4", orientation: "portrait", viewports: [] })).toBeNull();
    expect(moveRevisionTable(session, "無い", null).ok).toBe(false);
  });

  it("tells which layouts' tables leave the paper when a revision is added or edited (the table grows). Codex review", () => {
    const session = setup();
    placeRevisionTable(session, "工場");
    // 上端: 改訂 0 件 287・1 件 294(収まる)・2 件 301(用紙の高さ 297 を超える)
    moveRevisionTable(session, "工場", { x: 410, y: 280 });
    expect(addRevision(session, TODAY).message).toBe("改訂「A」を足しました。案件情報の改訂を「A」にしました");
    expect(addRevision(session, TODAY).message).toBe("改訂「B」を足しました。案件情報の改訂を「A」から「B」にしました(レイアウト「工場」の改訂表が、用紙からはみ出しています。レイアウトのパネルで位置か倍率を直してください)");
    session.undo();
    expect(updateRevision(session, 0, { description: "あ".repeat(60) }).message).toContain("レイアウト「工場」の改訂表が、用紙からはみ出しています");
  });

  it("saves and reads back revisions and revision tables (version 9); a version 8 file opens with no revisions", () => {
    const session = setup();
    addRevision(session, TODAY, { description: "初版" });
    placeRevisionTable(session, "工場");
    const json = JSON.parse(JSON.stringify(projectToJson(contentOf(session))));
    expect(json.projectVersion).toBe(12);
    expect(json.revisions).toEqual([{ number: "A", date: TODAY, description: "初版", designer: "" }]);
    const back = parseProject(json).document;
    expect(back.revisions).toEqual(session.document.revisions);
    expect(back.layouts[0].revisionTable).toEqual({ position: { x: 410, y: 50 }, scale: 1 });
    // 壊れた改訂の表は、読まずに断る
    expect(() => parseProject({ ...json, revisions: [{ number: "A", date: "", description: "", designer: "" }, { number: "a", date: "", description: "", designer: "" }] })).toThrow("重なります");
    expect(() => parseProject({ ...json, layouts: [{ ...json.layouts[0], revisionTable: { position: { x: 0, y: 0 }, scale: 0 } }, json.layouts[1]] })).toThrow();
    // 版 8 のファイル(revisions はいつも空の欄)
    const old = { ...json, projectVersion: 8, revisions: [] };
    for (const layout of old.layouts) delete layout.revisionTable;
    const migrated = migrateProject(old);
    expect(migrated).toMatchObject({ from: 8, migrated: true });
    expect(parseProject(migrated.raw).document.revisions).toEqual([]);
  });

  it("a template keeps the revision table's place but not the revisions", () => {
    const session = setup();
    addRevision(session, TODAY);
    placeRevisionTable(session, "工場");
    const template = templateContentOf(contentOf(session)).document;
    expect(template.revisions).toEqual([]);
    // 案件情報の改訂(連動していた A)も、テンプレートには残さない(Codex の指摘の確かめ。既存の決まりで空になる)
    expect(session.document.projectInfo.revision).toBe("A");
    expect(template.projectInfo.revision).toBe("");
    expect(template.layouts[0].revisionTable).toEqual({ position: { x: 410, y: 50 }, scale: 1 });
  });
});
