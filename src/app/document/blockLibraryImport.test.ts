// ブロックライブラリ(Phase 20b)からの取り込み: 定義・入れ子・レイヤーの追加と参照の配置を、Undo の1段階で。
// 同じ名前の扱い(図面の定義を使う・定義し直す)、入れ子は図面の定義、レイヤーは図面の設定が優先、破線は図面の線種尺度で作り直す。
import { describe, expect, it } from "vitest";
import { createDocument, getBlock } from "../../core/model";
import type { CadDocument } from "../../core/model";
import type { CadBlock, CadEntity, CadInsert, CadLayer, Point2D } from "../../types/cad";
import { BYLAYER_ALL } from "../../core/style/byLayer";
import { entryFromDocument } from "../../core/block/blockLibrary";
import type { LibraryEntry } from "../../core/block/blockLibrary";
import { DocumentSession } from "./documentSession";
import { insertLibraryBlock, prepareEntitiesImport } from "./blockLibraryImport";
import type { InsertStyle } from "./blocks";
import { createAppEditing } from "./appEditing";
import { createEditability } from "./editability";
import { createStandardConveyor, STANDARD_CONVEYOR_NAME } from "../../core/block/standardConveyor";
import { setInsertParameters } from "./parametric";

const pt = (x: number, y: number): Point2D => ({ x, y });
const STYLE: InsertStyle = { layer: "0", color: "#ffffff", byLayer: BYLAYER_ALL };

/** ライブラリの元にする図面: Conveyor(レイヤー Frame の破線の線・Motor の参照)と、Motor(レイヤー 0 の円) */
function sourceEntry(ltScale = 1): LibraryEntry {
  const motor: CadBlock = { name: "Motor", basePoint: pt(0, 0), entities: [{ id: "c", type: "CIRCLE", layer: "0", color: "#ffffff", byLayer: BYLAYER_ALL, center: pt(0, 0), radius: 5 } as CadEntity] };
  const conveyor: CadBlock = {
    name: "Conveyor",
    basePoint: pt(0, 0),
    basePoints: [{ name: "Outlet", point: pt(100, 0) }],
    entities: [
      { id: "a", type: "LINE", layer: "Frame", color: "#ff0000", byLayer: BYLAYER_ALL, lineDash: { key: `HIDDEN@${ltScale}`, name: "HIDDEN", pattern: [9.525 * ltScale, 6.35 * ltScale] }, start: pt(0, 0), end: pt(100, 0) } as CadEntity,
      { id: "m", type: "INSERT", layer: "0", color: "#ffffff", block: motor, position: pt(50, 10), rotation: 0, scale: 1 } as CadEntity,
    ],
  };
  const layers: CadLayer[] = [
    { name: "0", color: "#ffffff", visible: true },
    { name: "Frame", color: "#ff0000", visible: true, lineType: "HIDDEN" },
  ];
  return entryFromDocument(createDocument({ layers, entities: [], blocks: [motor, conveyor], ltScale }), "Conveyor", "") as LibraryEntry;
}

function target(layers: CadLayer[] = [{ name: "0", color: "#ffffff", visible: true }], blocks: CadBlock[] = [], entities: CadEntity[] = [], ltScale = 1): DocumentSession {
  return new DocumentSession(createDocument({ layers, entities, blocks, ltScale }));
}
const inserts = (document: CadDocument) => document.entities.filter((e): e is CadInsert & CadEntity => e.type === "INSERT");

describe("insertLibraryBlock into a drawing without the block", () => {
  it("adds the definition, its nested definition and the missing layer, and places one insert: one undo step brings everything back", () => {
    const session = target();
    const before = session.document;
    const result = insertLibraryBlock(session, sourceEntry(), "useDrawing", pt(200, 0), 1, 0, STYLE);
    expect(result.ok).toBe(true);
    expect(result.message).toContain("ライブラリから");
    expect(result.message).toContain("レイヤー「Frame」を作りました");
    const document = session.document;
    expect(document.blocks.map((block) => block.name)).toEqual(["Motor", "Conveyor"]);
    expect(document.layers.map((layer) => layer.name)).toEqual(["0", "Frame"]);
    expect(document.layers[1]).toMatchObject({ color: "#ff0000", lineType: "HIDDEN", visible: true });
    const placed = inserts(document)[0];
    expect(placed.block).toBe(getBlock(document, "Conveyor"));
    const nested = placed.block.entities[1];
    expect(nested.type === "INSERT" && nested.block).toBe(getBlock(document, "Motor"));
    expect(placed.block.basePoints).toEqual([{ name: "Outlet", point: pt(100, 0) }]);
    session.undo();
    expect(session.document.blocks).toEqual(before.blocks);
    expect(session.document.layers).toEqual(before.layers);
    expect(session.document.entities).toEqual([]);
  });

  it("an existing layer (any case) keeps the drawing's settings, and ByLayer contents follow the drawing's layer", () => {
    const session = target([
      { name: "0", color: "#ffffff", visible: true },
      { name: "FRAME", color: "#0000ff", visible: true },
    ]);
    const result = insertLibraryBlock(session, sourceEntry(), "useDrawing", pt(0, 0), 1, 0, STYLE);
    expect(result.ok).toBe(true);
    expect(session.document.layers.map((layer) => layer.name)).toEqual(["0", "FRAME"]);
    const frameLine = getBlock(session.document, "Conveyor")!.entities[0];
    expect(frameLine.layer).toBe("FRAME");
    expect(frameLine.color).toBe("#0000ff");
    // 図面の FRAME は実線なので、ByLayer の破線は外れる
    expect(frameLine.type === "LINE" && frameLine.lineDash).toBeUndefined();
  });

  it("dashes are rebuilt with the drawing's line type scale (an entry copied at scale 2 into a drawing at scale 10)", () => {
    const session = target([{ name: "0", color: "#ffffff", visible: true }], [], [], 10);
    insertLibraryBlock(session, sourceEntry(2), "useDrawing", pt(0, 0), 1, 0, STYLE);
    const frameLine = getBlock(session.document, "Conveyor")!.entities[0];
    expect(frameLine.type === "LINE" && frameLine.lineDash?.key).toBe("HIDDEN@10");
  });

  it("a nested block already in the drawing is used as it is (not redefined), and the message says so", () => {
    const drawingMotor: CadBlock = { name: "MOTOR", basePoint: pt(0, 0), entities: [{ id: "s", type: "LINE", layer: "0", color: "#ffffff", start: pt(0, 0), end: pt(1, 1) } as CadEntity] };
    const session = target(undefined, [drawingMotor]);
    const result = insertLibraryBlock(session, sourceEntry(), "useDrawing", pt(0, 0), 1, 0, STYLE);
    expect(result.ok).toBe(true);
    expect(result.message).toContain("入れ子のブロック「MOTOR」は、図面の定義を使いました");
    expect(session.document.blocks.map((block) => block.name)).toEqual(["MOTOR", "Conveyor"]);
    const nested = getBlock(session.document, "Conveyor")!.entities[1];
    expect(nested.type === "INSERT" && nested.block).toBe(drawingMotor);
  });

  it("a layer whose line type the drawing does not have is created solid (and the message says so)", () => {
    const entry = sourceEntry();
    entry.layers[1] = { ...entry.layers[1], lineType: "ZIGZAG" };
    const session = target();
    const result = insertLibraryBlock(session, entry, "useDrawing", pt(0, 0), 1, 0, STYLE);
    expect(result.ok).toBe(true);
    expect(result.message).toContain("実線");
    expect(session.document.layers[1].lineType).toBeUndefined();
  });
});

describe("insertLibraryBlock when the drawing has a block of the same name", () => {
  const drawingConveyor = (): CadBlock => ({ name: "conveyor", basePoint: pt(0, 0), entities: [{ id: "x", type: "LINE", layer: "0", color: "#ffffff", start: pt(0, 0), end: pt(5, 0) } as CadEntity] });
  const placed = (block: CadBlock): CadEntity => ({ id: "n1", type: "INSERT", layer: "0", color: "#ffffff", block, position: pt(0, 0), rotation: 0, scale: 1 }) as CadEntity;

  it("useDrawing places the drawing's definition and imports nothing", () => {
    const block = drawingConveyor();
    const session = target(undefined, [block]);
    const result = insertLibraryBlock(session, sourceEntry(), "useDrawing", pt(10, 0), 1, 0, STYLE);
    expect(result.ok).toBe(true);
    expect(result.message).toContain("図面の定義を使いました");
    expect(session.document.blocks).toEqual([block]);
    expect(inserts(session.document)[0].block).toBe(block);
  });

  it("redefine replaces the drawing's definition with the library contents; existing inserts follow; one undo step restores both", () => {
    const block = drawingConveyor();
    const session = target(undefined, [block], [placed(block)]);
    const result = insertLibraryBlock(session, sourceEntry(), "redefine", pt(10, 0), 1, 0, STYLE);
    expect(result.ok).toBe(true);
    expect(result.message).toContain("定義し直して");
    expect(result.message).toContain("参照 1 個");
    const next = getBlock(session.document, "conveyor")!;
    // 名前は図面のまま、中身はライブラリ
    expect(next.name).toBe("conveyor");
    expect(next.entities.map((e) => e.id)).toEqual(["a", "m"]);
    expect(inserts(session.document).map((insert) => insert.block)).toEqual([next, next]);
    session.undo();
    expect(session.document.blocks).toEqual([block]);
    expect(inserts(session.document)).toHaveLength(1);
    expect(inserts(session.document)[0].block).toBe(block);
  });

  it("redefine is refused when the drawing's nested block would contain the redefined block (a cycle)", () => {
    const conveyor = drawingConveyor();
    const motor: CadBlock = { name: "Motor", basePoint: pt(0, 0), entities: [placed(conveyor)] };
    const session = target(undefined, [conveyor, motor]);
    const before = session.document;
    const result = insertLibraryBlock(session, sourceEntry(), "redefine", pt(0, 0), 1, 0, STYLE);
    expect(result.ok).toBe(false);
    expect(result.message).toContain("自身");
    expect(session.document).toBe(before);
  });

  it("bad insert values are refused before touching the drawing", () => {
    const session = target();
    const before = session.document;
    expect(insertLibraryBlock(session, sourceEntry(), "useDrawing", pt(Number.NaN, 0), 1, 0, STYLE).ok).toBe(false);
    expect(insertLibraryBlock(session, sourceEntry(), "useDrawing", pt(0, 0), 0, 0, STYLE).ok).toBe(false);
    expect(insertLibraryBlock(session, sourceEntry(), "useDrawing", pt(0, 0), 1, Number.POSITIVE_INFINITY, STYLE).ok).toBe(false);
    expect(session.document).toBe(before);
  });
});

describe("the INSERT preview of a library block (Codex review)", () => {
  it("is drawn with the definition the import will produce: a nested block the drawing already has is shown as the drawing's one", () => {
    const drawingMotor: CadBlock = { name: "MOTOR", basePoint: pt(0, 0), entities: [{ id: "s", type: "LINE", layer: "0", color: "#ffffff", start: pt(0, 0), end: pt(1, 1) } as CadEntity] };
    const session = target(undefined, [drawingMotor]);
    const entry = sourceEntry();
    const app = createAppEditing({
      ready: true,
      getSession: () => session,
      getEditability: () => createEditability(null),
      getSelection: () => [],
      getVisibleLayerNames: () => new Set(["0", "Frame"]),
      getPickTolerance: () => 1,
      takePendingGrip: () => null,
      getLibrary: () => [entry],
    });
    const shapes = app.createBlockPreview("conveyor", "library")(pt(0, 0), 1, 0);
    // ライブラリの Motor は円、図面の MOTOR は線。置いたあとは図面の MOTOR になるので、仮表示にも円は出ない
    expect(shapes.some((shape) => shape.kind === "circle")).toBe(false);
    expect(shapes.length).toBeGreaterThan(0);
    // 名前付きの点も、取り込んだ定義から
    expect(app.blockAnchors("conveyor", "library")?.points).toEqual([{ name: "Outlet", point: pt(100, 0) }]);
    // 図面に MOTOR が無ければ、ライブラリの円
    const plain = target();
    const app2 = createAppEditing({
      ready: true,
      getSession: () => plain,
      getEditability: () => createEditability(null),
      getSelection: () => [],
      getVisibleLayerNames: () => new Set(["0", "Frame"]),
      getPickTolerance: () => 1,
      takePendingGrip: () => null,
      getLibrary: () => [entry],
    });
    expect(app2.createBlockPreview("conveyor", "library")(pt(0, 0), 1, 0).some((shape) => shape.kind === "circle")).toBe(true);
  });
});

describe("prepareEntitiesImport (the clipboard, Phase 20c)", () => {
  it("drops the source link and dimension references (they mean nothing in another drawing or outside one), and creates no changes when everything exists", () => {
    const linked = { id: "e5", type: "LINE", layer: "0", color: "#ffffff", start: pt(0, 0), end: pt(1, 0), sourceRecord: { id: "e5", matrix: [1, 0, 0, 1, 0, 0] } } as CadEntity;
    const dimension = {
      id: "d",
      type: "DIMENSION",
      layer: "0",
      color: "#ffffff",
      kind: "aligned",
      p1: pt(0, 0),
      p2: pt(10, 0),
      position: pt(5, 5),
      values: { textHeight: 2.5, arrowSize: 2.5, decimals: 0, angleDecimals: 0, unit: "mm", showUnit: false, extensionOffset: 1 },
      refs: [{ slot: "p1", id: "e5", anchor: { kind: "start" } }],
    } as CadEntity;
    const document = createDocument({ layers: [{ name: "0", color: "#ffffff", visible: true }], entities: [], blocks: [] });
    const prepared = prepareEntitiesImport(document, { layers: [{ name: "0", color: "#ffffff" }], lineTypes: [], ltScale: 1 }, [linked, dimension]);
    if (typeof prepared === "string") throw new Error(prepared);
    expect(prepared.changes).toEqual([]);
    expect("sourceRecord" in prepared.entities[0]).toBe(false);
    expect("refs" in prepared.entities[1]).toBe(false);
  });

  it("a layer the source has no setting for is refused with its name", () => {
    const document = createDocument({ layers: [{ name: "0", color: "#ffffff", visible: true }], entities: [], blocks: [] });
    const line = { id: "a", type: "LINE", layer: "Ghost", color: "#ffffff", start: pt(0, 0), end: pt(1, 0) } as CadEntity;
    expect(prepareEntitiesImport(document, { layers: [], lineTypes: [], ltScale: 1 }, [line])).toContain("レイヤー「Ghost」");
  });
});

describe("attributes from the library (Phase 20d)", () => {
  const attdef = (id: string, tag: string, defaultValue: string): CadEntity =>
    ({ id, type: "TEXT", layer: "0", color: "#ffffff", position: pt(0, 0), text: tag, height: 2.5, rotation: 0, horizontalAlign: "left", verticalAlign: "baseline", attribute: { prompt: tag, defaultValue } }) as CadEntity;
  function taggedEntry(defs: CadEntity[]): LibraryEntry {
    const block: CadBlock = { name: "Tag", basePoint: pt(0, 0), entities: [{ id: "l", type: "LINE", layer: "0", color: "#ffffff", start: pt(0, 0), end: pt(10, 0) } as CadEntity, ...defs] };
    return entryFromDocument(createDocument({ layers: [{ name: "0", color: "#ffffff", visible: true }], entities: [], blocks: [block] }), "Tag", "") as LibraryEntry;
  }

  it("the inserted reference gets the given values and the default values for the rest; a multi-line value is refused", () => {
    const session = target();
    const entry = taggedEntry([attdef("a", "MODEL", "M"), attdef("b", "L", "1000")]);
    expect(insertLibraryBlock(session, entry, "useDrawing", pt(0, 0), 1, 0, STYLE, { model: "BC-8" }).ok).toBe(true);
    expect(inserts(session.document)[0].attributes).toEqual({ MODEL: "BC-8", L: "1000" });
    expect(insertLibraryBlock(session, entry, "useDrawing", pt(0, 0), 1, 0, STYLE, { MODEL: "a\nb" }).ok).toBe(false);
  });

  it("redefining from the library puts the drawing's references in step (kept tags keep their values, new tags get defaults)", () => {
    const old: CadBlock = { name: "Tag", basePoint: pt(0, 0), entities: [attdef("x", "MODEL", "M"), attdef("y", "OLD", "o")] };
    const session = target(undefined, [old], [{ id: "n1", type: "INSERT", layer: "0", color: "#ffffff", block: old, position: pt(0, 0), rotation: 0, scale: 1, attributes: { MODEL: "BC-1", OLD: "x" } } as CadEntity]);
    const entry = taggedEntry([attdef("a", "MODEL", "M"), attdef("b", "L", "1000")]);
    expect(insertLibraryBlock(session, entry, "redefine", pt(0, 0), 1, 0, STYLE).ok).toBe(true);
    expect(inserts(session.document).map((insert) => insert.attributes)).toEqual([
      { MODEL: "BC-1", L: "1000" },
      { MODEL: "M", L: "1000" },
    ]);
  });
});

describe("a parametric block from the library (Phase 27b)", () => {
  const conveyorEntry = (): LibraryEntry => entryFromDocument(createDocument({ layers: [{ name: "0", color: "#ffffff", visible: true }], entities: [], blocks: [createStandardConveyor()] }), STANDARD_CONVEYOR_NAME, "") as LibraryEntry;

  it("places it with the parameters and rules; the size can be changed afterwards (one undo step each)", () => {
    const session = target();
    expect(insertLibraryBlock(session, conveyorEntry(), "useDrawing", pt(0, 0), 1, 0, STYLE).ok).toBe(true);
    const block = getBlock(session.document, STANDARD_CONVEYOR_NAME)!;
    expect(block.parametric).toEqual(createStandardConveyor().parametric);
    const insert = inserts(session.document)[0];
    expect(insert.block).toBe(block);
    expect(insert.parameters).toBeUndefined();
    const editability = createEditability(null);
    // 置いた参照は、新しく描いた図形(n…)なので、編集できる
    expect(setInsertParameters(session, editability, insert.id, { L: 6000 }).ok).toBe(true);
    expect(inserts(session.document)[0].parameters).toEqual({ L: 6000 });
  });

  it("redefining a drawing's block with the library's keeps references and their values inside the new range", () => {
    const session = target();
    insertLibraryBlock(session, conveyorEntry(), "useDrawing", pt(0, 0), 1, 0, STYLE);
    const editability = createEditability(null);
    setInsertParameters(session, editability, inserts(session.document)[0].id, { L: 6000 });
    expect(insertLibraryBlock(session, conveyorEntry(), "redefine", pt(0, 5000), 1, 0, STYLE).ok).toBe(true);
    const [first, second] = inserts(session.document);
    expect(first.block).toBe(second.block);
    expect(first.parameters).toEqual({ L: 6000 });
  });
});
