// 用紙の上の改訂表(Phase 32): 形・文字・はみ出し・最初の位置
import { describe, expect, it } from "vitest";
import { createDocument } from "../model";
import type { CadLayout, CadRevision } from "../../types/cad";
import { createStandardTitleBlock, frameRect, STANDARD_TITLE_BLOCK_NAME } from "./paperContent";
import { defaultRevisionTablePosition, REVISION_TABLE_WIDTH, revisionTableBounds, revisionTableEntities, revisionTableHeight, revisionTableOverflows, revisionTableProblem, wrapText } from "./revisionTable";

const REVISIONS: CadRevision[] = [
  { number: "A", date: "2026/12/01", description: "初版", designer: "山田" },
  { number: "B", date: "2026/12/18", description: "コンベヤの長さを変更", designer: "" },
];
const LAYOUT: CadLayout = { name: "工場", paper: "A3", orientation: "landscape", viewports: [] };

describe("revision table on paper (Phase 32)", () => {
  it("draws a 180mm wide table: header at the bottom, oldest above it, newest on top; empty values are not drawn", () => {
    const entities = revisionTableEntities({ position: { x: 410, y: 50 }, scale: 1 }, REVISIONS);
    const texts = entities.flatMap((entity) => (entity.type === "TEXT" ? [{ text: entity.text, y: entity.position.y, x: entity.position.x }] : []));
    expect(texts.map((t) => t.text)).toEqual(["記号", "A", "B", "日付", "2026/12/01", "2026/12/18", "内容", "初版", "コンベヤの長さを変更", "設計者", "山田"]);
    const y = (text: string) => texts.find((t) => t.text === text)!.y;
    expect(y("記号")).toBeLessThan(y("A"));
    expect(y("A")).toBeLessThan(y("B"));
    expect(REVISION_TABLE_WIDTH).toBe(180);
    expect(revisionTableHeight(REVISIONS)).toBe(21);
    expect(revisionTableBounds({ position: { x: 410, y: 50 }, scale: 1 }, REVISIONS)).toEqual({ min: { x: 230, y: 50 }, max: { x: 410, y: 71 } });
    // ID は重ならない。どれもレイヤー「0」
    expect(new Set(entities.map((entity) => entity.id)).size).toBe(entities.length);
    expect(entities.every((entity) => entity.layer === "0")).toBe(true);
    // 改訂が無くても、見出しの行は描く
    expect(revisionTableEntities({ position: { x: 0, y: 0 }, scale: 1 }, []).filter((entity) => entity.type === "TEXT")).toHaveLength(4);
  });

  it("scales from the bottom-right point", () => {
    const entities = revisionTableEntities({ position: { x: 100, y: 10 }, scale: 2 }, REVISIONS);
    const xs = entities.flatMap((entity) => (entity.type === "LINE" ? [entity.start.x, entity.end.x] : []));
    expect(Math.min(...xs)).toBe(100 - 360);
    expect(Math.max(...xs)).toBe(100);
    const label = entities.find((entity) => entity.type === "TEXT")!;
    expect(label.type === "TEXT" && label.height).toBe(5);
  });

  it("wraps text that does not fit (nothing is cut off; the row grows). Codex review", () => {
    expect(wrapText("短い", 20, 2.5)).toEqual(["短い"]);
    expect(wrapText("", 20, 2.5)).toEqual([]);
    // 全角 60 文字、欄 107mm(文字 2.5mm)= 42 文字 + 18 文字
    const long = "あ".repeat(60);
    expect(wrapText(long, 107, 2.5)).toEqual(["あ".repeat(42), "あ".repeat(18)]);
    expect(wrapText(long, 107, 2.5).join("")).toBe(long);
    // 英数字は、空白の位置で分ける(語を途中で切らない)。1 語が欄より長ければ、途中で分ける
    expect(wrapText("Rev change of conveyor length", 15, 2.5)).toEqual(["Rev change", "of", "conveyor", "length"]);
    expect(wrapText("ABCDEFGHIJKLMNOP", 15, 2.5)).toEqual(["ABCDEFGHIJ", "KLMNOP"]);
    // 日本語の文字は、空白まで戻らずに、その場で分ける(行を短くしない)
    expect(wrapText("長さを 3000 から変更した", 15, 2.5)).toEqual(["長さを 3000", "から変更した"]);
    expect(wrapText("長さを 3000 から 4000 に変更した", 22.5, 2.5)).toEqual(["長さを 3000 から", "4000 に変更した"]);
    expect(wrapText("あ 長い日本語の文章です", 15, 2.5)).toEqual(["あ 長い日本", "語の文章です"]);
    // 折り返すと、行が高くなり、どの文字も表の中に描く(切らない)
    const revisions: CadRevision[] = [{ number: "A", date: "2026/12/01", description: long, designer: "山田" }];
    expect(revisionTableHeight(revisions)).toBe(7 + 11);
    const entities = revisionTableEntities({ position: { x: 410, y: 50 }, scale: 1 }, revisions);
    const texts = entities.flatMap((entity) => (entity.type === "TEXT" ? [entity] : []));
    expect(texts.filter((t) => t.text.startsWith("あ")).map((t) => t.text).join("")).toBe(long);
    for (const t of texts) expect(t.position.y).toBeGreaterThan(50);
    for (const t of texts) expect(t.position.y).toBeLessThan(50 + 18);
    // 上の行が先(上)
    const [first, second] = texts.filter((t) => t.text.startsWith("あ"));
    expect(first.position.y).toBeGreaterThan(second.position.y);
  });

  it("reports when the table leaves the paper", () => {
    expect(revisionTableOverflows(LAYOUT, { position: { x: 410, y: 50 }, scale: 1 }, REVISIONS)).toBe(false);
    expect(revisionTableOverflows(LAYOUT, { position: { x: 100, y: 50 }, scale: 1 }, REVISIONS)).toBe(true);
    expect(revisionTableOverflows(LAYOUT, { position: { x: 410, y: 280 }, scale: 1 }, REVISIONS)).toBe(true);
    // 折り返して高くなった分も数える(y=275: 1 行なら上端 296 で収まり、2 行に折り返すと 300 で用紙の高さ 297 を超える)
    expect(revisionTableOverflows(LAYOUT, { position: { x: 410, y: 275 }, scale: 1 }, REVISIONS)).toBe(false);
    expect(revisionTableOverflows(LAYOUT, { position: { x: 410, y: 275 }, scale: 1 }, [REVISIONS[0], { ...REVISIONS[1], description: "あ".repeat(60) }])).toBe(true);
  });

  it("starts above the title block (its top-right corner), else at the frame's bottom-right", () => {
    const withoutTitle = createDocument({ layers: [{ name: "0", color: "#ffffff", visible: true }], entities: [] });
    const rect = frameRect(LAYOUT);
    expect(defaultRevisionTablePosition(withoutTitle, LAYOUT)).toEqual({ x: rect.max.x, y: rect.min.y });
    const block = createStandardTitleBlock();
    const document = createDocument({ layers: [{ name: "0", color: "#ffffff", visible: true }], entities: [], blocks: [block] });
    const layout: CadLayout = { ...LAYOUT, titleBlock: { block: STANDARD_TITLE_BLOCK_NAME, position: { x: 410, y: 10 }, scale: 1 } };
    expect(defaultRevisionTablePosition(document, layout)).toEqual({ x: 410, y: 50 });
  });

  it("checks position and scale", () => {
    expect(revisionTableProblem(undefined, 1e12)).toBeNull();
    expect(revisionTableProblem({ position: { x: 0, y: 0 }, scale: 1 }, 1e12)).toBeNull();
    expect(revisionTableProblem({ position: { x: Number.NaN, y: 0 }, scale: 1 }, 1e12)).toContain("位置");
    expect(revisionTableProblem({ position: { x: 0, y: 0 }, scale: 0 }, 1e12)).toContain("倍率");
  });
});
