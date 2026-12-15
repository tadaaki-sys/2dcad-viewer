// ブロックライブラリ(Phase 20b)の1件の形と、ライブラリファイルの書き出し・読み込み(外から来たデータとしての検査)
import { describe, expect, it } from "vitest";
import { createDocument } from "../model";
import type { CadBlock, CadEntity, CadLayer, Point2D } from "../../types/cad";
import { BYLAYER_ALL } from "../style/byLayer";
import {
  entryBlocks,
  entryCategory,
  entryFromDocument,
  entryTopBlock,
  findEntry,
  LIBRARY_FILE_FORMAT,
  parseLibraryEntry,
  parseLibraryFile,
  removeEntry,
  retitleEntry,
  serializeLibraryFile,
  splitImport,
  upsertEntry,
} from "./blockLibrary";
import type { LibraryEntry } from "./blockLibrary";
import { flattenInsert, MAX_BLOCK_LEAVES } from "./blockGeometry";
import { createStandardConveyor } from "./standardConveyor";

const pt = (x: number, y: number): Point2D => ({ x, y });
const LAYERS: CadLayer[] = [
  { name: "0", color: "#ffffff", visible: true },
  { name: "Frame", color: "#ff0000", visible: false, locked: true, lineType: "HIDDEN", lineWeight: 50 },
  { name: "Unused", color: "#00ff00", visible: true },
];
const dash = { key: "HIDDEN@1", name: "HIDDEN", pattern: [9.525, 6.35] };
const line = (id: string, x: number, layer = "Frame"): CadEntity =>
  ({ id, type: "LINE", layer, color: "#ff0000", byLayer: BYLAYER_ALL, lineDash: dash, lineWeight: 50, start: pt(x, 0), end: pt(x + 10, 0) }) as CadEntity;

function sampleDocument() {
  const motor: CadBlock = { name: "Motor", basePoint: pt(0, 0), entities: [{ id: "c", type: "CIRCLE", layer: "0", color: "#ffffff", center: pt(0, 0), radius: 5 } as CadEntity] };
  const conveyor: CadBlock = {
    name: "Conveyor",
    category: "コンベヤ",
    basePoint: pt(0, 0),
    basePoints: [{ name: "Inlet", point: pt(0, 0) }, { name: "Outlet", point: pt(100, 0) }],
    entities: [
      { ...line("a", 0), sourceRecord: { id: "imp1", matrix: [1, 0, 0, 1, 0, 0] } } as CadEntity,
      { id: "m", type: "INSERT", layer: "0", color: "#ffffff", block: motor, position: pt(50, 10), rotation: 0, scale: 1 } as CadEntity,
      {
        id: "d",
        type: "DIMENSION",
        layer: "0",
        color: "#ffffff",
        kind: "aligned",
        p1: pt(0, 0),
        p2: pt(10, 0),
        position: pt(5, 5),
        values: { textHeight: 2.5, arrowSize: 2.5, decimals: 0, angleDecimals: 0, unit: "mm", showUnit: false, extensionOffset: 1 },
        refs: [{ slot: "p1", id: "a", anchor: { kind: "start" } }],
      } as CadEntity,
    ],
  };
  const other: CadBlock = { name: "Other", basePoint: pt(0, 0), entities: [line("o", 0, "Unused")] };
  return createDocument({ layers: LAYERS, entities: [], blocks: [motor, conveyor, other] });
}

describe("entryFromDocument", () => {
  it("copies the block with its nested definitions (inner first), only the layers and line types it uses, and the drawing's line type scale", () => {
    const entry = entryFromDocument(sampleDocument(), "conveyor", "2026-12-07T00:00:00.000Z") as LibraryEntry;
    expect(entry.name).toBe("Conveyor");
    expect(entry.blocks.map((block) => block.name)).toEqual(["Motor", "Conveyor"]);
    expect(entry.layers.map((layer) => layer.name)).toEqual(["0", "Frame"]);
    // 表示・ロックは写さない
    expect(entry.layers[1]).toEqual({ name: "Frame", color: "#ff0000", lineType: "HIDDEN", lineWeight: 50 });
    expect(entry.lineTypes.map((lineType) => lineType.name)).toEqual(["HIDDEN"]);
    expect(entry.ltScale).toBe(1);
    expect(entryCategory(entry)).toBe("コンベヤ");
    // 参照は名前、元データとの対応・寸法の関連付けは書かない
    const conveyor = entry.blocks[1];
    expect(conveyor.entities[1].block).toBe("Motor");
    expect(conveyor.entities[0].sourceRecord).toBeUndefined();
    expect(conveyor.entities[2].refs).toBeUndefined();
    expect(conveyor.basePoints).toEqual([{ name: "Inlet", point: pt(0, 0) }, { name: "Outlet", point: pt(100, 0) }]);
    expect(entryFromDocument(sampleDocument(), "nope", "")).toBeNull();
  });

  it("the entry builds back into the same shapes (nested references point at the entry's own definitions)", () => {
    const document = sampleDocument();
    const entry = entryFromDocument(document, "Conveyor", "") as LibraryEntry;
    const top = entryTopBlock(entry);
    const original = document.blocks[1];
    const at = (block: CadBlock) => flattenInsert({ id: "x", type: "INSERT", layer: "0", color: "#ffffff", block, position: pt(0, 0), rotation: 0, scale: 1 });
    expect(at(top).map((e) => e.type)).toEqual(at(original).map((e) => e.type));
    const nested = top.entities[1];
    expect(nested.type === "INSERT" && nested.block).toBe(entryBlocks(entry).get("MOTOR"));
  });
});

describe("library file", () => {
  const entry = () => entryFromDocument(sampleDocument(), "Conveyor", "2026-12-07T00:00:00.000Z") as LibraryEntry;

  it("writes and reads back the same entries", () => {
    const text = serializeLibraryFile([entry()], "2026-12-07T01:00:00.000Z");
    const read = parseLibraryFile(text);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.entries).toEqual([entry()]);
    expect(JSON.parse(text).format).toBe(LIBRARY_FILE_FORMAT);
  });

  it("refuses something that is not a library file: not JSON, no format mark, another version", () => {
    expect(parseLibraryFile("{oops").ok).toBe(false);
    expect(parseLibraryFile(JSON.stringify({ blocks: [] }))).toMatchObject({ ok: false, error: expect.stringContaining("形式の印") });
    expect(parseLibraryFile(JSON.stringify({ format: LIBRARY_FILE_FORMAT, version: 3, blocks: [] }))).toMatchObject({ ok: false, error: expect.stringContaining("版 3") });
  });

  const withBlocks = (mutate: (raw: ReturnType<typeof entry>) => unknown): string => JSON.stringify({ format: LIBRARY_FILE_FORMAT, version: 1, blocks: [mutate(JSON.parse(JSON.stringify(entry())))] });
  const errorOf = (text: string): string => {
    const read = parseLibraryFile(text);
    return read.ok ? "" : read.error;
  };

  it("refuses broken contents, naming where: a non-finite number, an unknown figure type, a bad color, a missing nested definition, a cycle, a duplicate ID, a missing layer setting", () => {
    // 1e400 は、JSON.parse で Infinity になる
    expect(errorOf(withBlocks((raw) => raw).replace('"x":100', '"x":1e400'))).toContain("有限の数");
    // 座標の絶対値は 1e12 まで(描画・範囲の計算が壊れない大きさ)
    expect(errorOf(withBlocks((raw) => raw).replace('"x":100', '"x":1e13'))).toContain("範囲外");
    expect(errorOf(withBlocks((raw) => ((raw.blocks[1].entities[0] as { type: string }).type = "HATCH", raw)))).toContain("知らない図形の種類");
    expect(errorOf(withBlocks((raw) => ((raw.blocks[1].entities[0] as { color: string }).color = "red", raw)))).toContain("#rrggbb");
    expect(errorOf(withBlocks((raw) => ((raw.blocks = raw.blocks.slice(1)), raw)))).toContain("Motor");
    expect(
      errorOf(
        withBlocks((raw) => {
          (raw.blocks[0].entities as unknown[]).push({ id: "loop", type: "INSERT", layer: "0", color: "#ffffff", block: "Conveyor", position: pt(0, 0), rotation: 0, scale: 1 });
          return raw;
        }),
      ),
    ).toContain("自分自身");
    expect(errorOf(withBlocks((raw) => ((raw.blocks[1].entities[1] as { id: string }).id = "a", raw)))).toContain("重なります");
    expect(errorOf(withBlocks((raw) => ((raw.layers = raw.layers.filter((layer) => layer.name !== "Frame")), raw)))).toContain("レイヤー「Frame」");
    expect(errorOf(withBlocks((raw) => ((raw.blocks[1].basePoints = [{ name: "A", point: pt(0, 0) }, { name: "a", point: pt(1, 0) }]), raw)))).toContain("すでにあります");
    expect(errorOf(withBlocks((raw) => ((raw.blocks[1].name = "a/b"), raw)))).toContain("使えません");
  });

  it("refuses an entry that expands past the leaf limit (doubling nesting), and two entries with the same name", () => {
    const blocks = [{ name: "B0", basePoint: pt(0, 0), entities: [{ id: "l", type: "LINE", layer: "0", color: "#ffffff", start: pt(0, 0), end: pt(1, 0) }] }];
    for (let i = 1; i <= 21; i++) {
      const ref = (id: string) => ({ id, type: "INSERT", layer: "0", color: "#ffffff", block: `B${i - 1}`, position: pt(0, 0), rotation: 0, scale: 1 });
      blocks.push({ name: `B${i}`, basePoint: pt(0, 0), entities: [ref("p"), ref("q")] as never });
    }
    const big = { name: "B21", blocks, layers: [{ name: "0", color: "#ffffff" }], lineTypes: [], ltScale: 1, savedAt: "" };
    expect(2 ** 21).toBeGreaterThan(MAX_BLOCK_LEAVES);
    expect(errorOf(JSON.stringify({ format: LIBRARY_FILE_FORMAT, version: 1, blocks: [big] }))).toContain("上限");
    const twice = JSON.stringify({ format: LIBRARY_FILE_FORMAT, version: 1, blocks: [entry(), { ...entry(), name: "CONVEYOR" }] });
    expect(errorOf(twice)).toContain("重なります");
  });

  // Codex レビューの指摘への対応: 外から来たファイルで、描画を止める・座標を壊す形を、読み込みの時点で断る
  const fileOf = (name: string, blocks: unknown[], layers: unknown[] = [{ name: "0", color: "#ffffff" }]) =>
    JSON.stringify({ format: LIBRARY_FILE_FORMAT, version: 1, blocks: [{ name, blocks, layers, lineTypes: [], ltScale: 1, savedAt: "" }] });
  const lineJson = { id: "l", type: "LINE", layer: "0", color: "#ffffff", start: pt(0, 0), end: pt(1, 0) };
  const refJson = (id: string, block: string, scale = 1) => ({ id, type: "INSERT", layer: "0", color: "#ffffff", block, position: pt(0, 0), rotation: 0, scale });

  it("refuses layer settings whose names differ only in case (the drawing treats them as one layer)", () => {
    const layers = [{ name: "0", color: "#ffffff" }, { name: "Frame", color: "#ff0000" }, { name: "FRAME", color: "#00ff00" }];
    expect(errorOf(fileOf("A", [{ name: "A", basePoint: pt(0, 0), entities: [lineJson] }], layers))).toContain("レイヤー名が重なります");
  });

  it("counts nesting depth per definition, so a definition first built on a short path cannot hide a deeper one", () => {
    // C0 = 線、Ck は C(k-1) の参照。最上位が C0〜C70 を順に参照すると、どれも浅い位置で先に作られるが、C70 の入れ子は 70 段
    const blocks: unknown[] = [{ name: "C0", basePoint: pt(0, 0), entities: [lineJson] }];
    for (let k = 1; k <= 70; k++) blocks.push({ name: `C${k}`, basePoint: pt(0, 0), entities: [refJson("r", `C${k - 1}`)] });
    blocks.push({ name: "Top", basePoint: pt(0, 0), entities: Array.from({ length: 71 }, (_, k) => refJson(`t${k}`, `C${k}`)) });
    expect(errorOf(fileOf("Top", blocks))).toContain("深すぎます");
  });

  it("refuses an entry whose expanded point count passes the limit even though its figure count is within the leaf limit", () => {
    // 1000 点の折れ線を、入れ子で 2^14 回重ねる: 図形は 16,384 個(上限内)、点は 1,638 万個(上限 1,000 万個を超える)
    const polyline = { id: "p", type: "LWPOLYLINE", layer: "0", color: "#ffffff", vertices: Array.from({ length: 1000 }, (_, i) => pt(i, 0)), closed: false };
    const blocks: unknown[] = [{ name: "B0", basePoint: pt(0, 0), entities: [polyline] }];
    for (let k = 1; k <= 14; k++) blocks.push({ name: `B${k}`, basePoint: pt(0, 0), entities: [refJson("a", `B${k - 1}`), refJson("b", `B${k - 1}`)] });
    expect(errorOf(fileOf("B14", blocks))).toContain("点が");
    // 1 段少なければ(819 万点)読める
    expect(parseLibraryFile(fileOf("B13", blocks.slice(0, 14))).ok).toBe(true);
    // スプラインも、点の数で数える
    const spline = { id: "s", type: "SPLINE", layer: "0", color: "#ffffff", points: polyline.vertices, closed: false };
    expect(errorOf(fileOf("B14", [{ name: "B0", basePoint: pt(0, 0), entities: [spline] }, ...blocks.slice(1)]))).toContain("点が");
  });

  it("refuses nesting whose multiplied scale passes the limit (coordinates would stop being finite in deep nesting)", () => {
    const blocks = [
      { name: "C0", basePoint: pt(0, 0), entities: [lineJson] },
      { name: "C1", basePoint: pt(0, 0), entities: [refJson("r", "C0", 1e6)] },
      { name: "C2", basePoint: pt(0, 0), entities: [refJson("r", "C1", 1e6)] },
    ];
    expect(errorOf(fileOf("C2", blocks))).toContain("倍率");
    expect(parseLibraryFile(fileOf("C1", blocks.slice(0, 2))).ok).toBe(true);
  });

  it("drops unknown fields and definitions the top block does not reach", () => {
    const parsed = parseLibraryEntry({
      ...entry(),
      extra: "ignored",
      blocks: [...entry().blocks, { name: "Stray", basePoint: pt(0, 0), entities: [] }],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.entry.blocks.map((block) => block.name)).toEqual(["Motor", "Conveyor"]);
    expect((parsed.entry as unknown as { extra?: string }).extra).toBeUndefined();
  });
});

describe("entry list operations", () => {
  const a = { name: "A", blocks: [{ name: "A", basePoint: pt(0, 0), entities: [] }], layers: [], lineTypes: [], ltScale: 1, savedAt: "" } as LibraryEntry;
  const b = { ...a, name: "B", blocks: [{ name: "B", basePoint: pt(0, 0), entities: [] }] } as LibraryEntry;

  it("find / upsert (replacing in place) / remove are case-insensitive; splitImport separates names already in the library", () => {
    expect(findEntry([a, b], "b")).toBe(b);
    const a2 = { ...a, savedAt: "new" };
    expect(upsertEntry([a, b], a2)).toEqual([a2, b]);
    expect(removeEntry([a, b], "a")).toEqual([b]);
    expect(splitImport([a], [a2, b])).toEqual({ fresh: [b], conflicts: [a2] });
  });

  it("retitleEntry renames and recategorizes the top block, and refuses a nested block's name", () => {
    const entry = entryFromDocument(sampleDocument(), "Conveyor", "") as LibraryEntry;
    const renamed = retitleEntry(entry, "Belt", null) as LibraryEntry;
    expect(renamed.name).toBe("Belt");
    expect(entryCategory(renamed)).toBeNull();
    expect(entryTopBlock(renamed).basePoints).toHaveLength(2);
    expect(retitleEntry(entry, "motor", "x")).toBeNull();
  });
});

describe("attributes in the library (Phase 20d)", () => {
  const attdef = (id: string, tag: string, extra: Record<string, unknown> = {}) => ({
    id,
    type: "TEXT",
    layer: "0",
    color: "#ffffff",
    position: pt(0, 0),
    text: tag,
    height: 2.5,
    rotation: 0,
    horizontalAlign: "left",
    verticalAlign: "baseline",
    attribute: { prompt: "型式", defaultValue: "CV-1", invisible: true },
    ...extra,
  });
  const documentWithAttributes = () => {
    const tagged: CadBlock = { name: "Tagged", basePoint: pt(0, 0), entities: [attdef("t", "MODEL") as CadEntity, line("a", 0, "0")] };
    const outer: CadBlock = {
      name: "Outer",
      basePoint: pt(0, 0),
      entities: [{ id: "i", type: "INSERT", layer: "0", color: "#ffffff", block: tagged, position: pt(0, 0), rotation: 0, scale: 1, attributes: { MODEL: "BC-9" } } as CadEntity],
    };
    return createDocument({ layers: LAYERS, entities: [], blocks: [tagged, outer] });
  };
  const fileOf = (entry: LibraryEntry, mutate: (raw: LibraryEntry) => void = () => {}): string => {
    const raw = JSON.parse(JSON.stringify(entry)) as LibraryEntry;
    mutate(raw);
    return JSON.stringify({ format: LIBRARY_FILE_FORMAT, version: 1, blocks: [raw] });
  };

  it("attribute definitions and the values of nested inserts are written and read back", () => {
    const entry = entryFromDocument(documentWithAttributes(), "Outer", "2026-12-07T00:00:00.000Z") as LibraryEntry;
    const read = parseLibraryFile(serializeLibraryFile([entry], "x"));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.entries).toEqual([entry]);
    const top = entryTopBlock(read.entries[0]);
    const inner = top.entities[0];
    expect(inner).toMatchObject({ type: "INSERT", attributes: { MODEL: "BC-9" } });
    expect(inner.type === "INSERT" && inner.block.entities[0]).toMatchObject({ text: "MODEL", attribute: { prompt: "型式", defaultValue: "CV-1", invisible: true } });
    expect(flattenInsert(inner as never).length).toBe(1); // 非表示の属性は描かない(線だけ)
  });

  it("a lower-case tag is upper-cased; bad tags, duplicate tags (also as keys of values), multi-line values and multi-line definitions are refused", () => {
    const entry = entryFromDocument(documentWithAttributes(), "Outer", "x") as LibraryEntry;
    const errorOf = (text: string) => {
      const read = parseLibraryFile(text);
      return read.ok ? "" : read.error;
    };
    const tagged = (raw: LibraryEntry) => raw.blocks.find((block) => block.name === "Tagged")!;
    const outer = (raw: LibraryEntry) => raw.blocks.find((block) => block.name === "Outer")!;
    const lower = parseLibraryFile(fileOf(entry, (raw) => (tagged(raw).entities[0].text = "model")));
    const lowerInner = lower.ok ? entryTopBlock(lower.entries[0]).entities[0] : null;
    expect(lowerInner?.type === "INSERT" && lowerInner.block.entities[0].type === "TEXT" && lowerInner.block.entities[0].text).toBe("MODEL");
    expect(errorOf(fileOf(entry, (raw) => (tagged(raw).entities[0].text = "MO DEL")))).toContain("空白");
    expect(errorOf(fileOf(entry, (raw) => tagged(raw).entities.push(attdef("u", "model"))))).toContain("重なっています");
    expect(errorOf(fileOf(entry, (raw) => (outer(raw).entities[0].attributes = { MODEL: "a", model: "b" })))).toContain("重なります");
    expect(errorOf(fileOf(entry, (raw) => (outer(raw).entities[0].attributes = { MODEL: "a\nb" })))).toContain("改行");
    // Unicode の行区切りも、ファイルから読むときに断る(Codex の指摘)
    expect(errorOf(fileOf(entry, (raw) => (outer(raw).entities[0].attributes = { MODEL: "a\u2028b" })))).toContain("改行");
    expect(errorOf(fileOf(entry, (raw) => ((tagged(raw).entities[0].attribute as { prompt: string }).prompt = "a\u2029b")))).toContain("問い");
    expect(errorOf(fileOf(entry, (raw) => ((tagged(raw).entities[0].attribute as { defaultValue: string }).defaultValue = "a\nb")))).toContain("既定値");
    expect(errorOf(fileOf(entry, (raw) => (tagged(raw).entities[0].isMText = true)))).toContain("1行");
  });
});

describe("parametric blocks in the library (file version 2)", () => {
  const conveyor = createStandardConveyor();
  const line: CadBlock = {
    name: "Line",
    basePoint: pt(0, 0),
    entities: [{ id: "c1", type: "INSERT", layer: "0", color: "#ffffff", block: conveyor, position: pt(0, 0), rotation: 0, scale: 1, parameters: { L: 5000 } } as CadEntity],
  };
  const document = () => createDocument({ layers: [{ name: "0", color: "#ffffff", visible: true }], entities: [], blocks: [conveyor, line] });
  const entryOf = (name: string) => entryFromDocument(document(), name, "") as LibraryEntry;

  it("keeps the parameters and part rules through the entry, the file and a nested reference's values", () => {
    const entry = entryOf(conveyor.name);
    expect(topJson(entry).parametric).toMatchObject({ parameters: [{ name: "L" }, { name: "W" }] });
    const text = serializeLibraryFile([entry, entryOf("Line")], "");
    expect(JSON.parse(text).version).toBe(2);
    const read = parseLibraryFile(text);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.entries[0]).toEqual(entry);
    expect(entryTopBlock(read.entries[0]).parametric).toEqual(conveyor.parametric);
    const inner = entryTopBlock(read.entries[1]).entities[0];
    expect(inner.type === "INSERT" && inner.parameters).toEqual({ L: 5000 });
    expect(inner.type === "INSERT" && inner.block.parametric).toEqual(conveyor.parametric);
  });

  it("still reads a version 1 file (no parametric settings)", () => {
    const text = serializeLibraryFile([entryFromDocument(sampleDocument(), "Conveyor", "") as LibraryEntry], "");
    const v1 = JSON.stringify({ ...JSON.parse(text), version: 1 });
    expect(parseLibraryFile(v1).ok).toBe(true);
  });

  it("refuses broken settings: a rule for a missing part, a bad axis, a value outside the nested range", () => {
    const text = (change: (raw: any) => void): string => {
      const raw = JSON.parse(serializeLibraryFile([entryOf("Line")], ""));
      change(raw.blocks[0]);
      return JSON.stringify(raw);
    };
    const conveyorBlock = (raw: any) => raw.blocks.find((block: any) => block.name === conveyor.name);
    expect(parseLibraryFile(text((entry) => (conveyorBlock(entry).parametric.rules = { nope: { x: "fixed" } }))).ok).toBe(false);
    expect(parseLibraryFile(text((entry) => (conveyorBlock(entry).parametric.parameters[0].axis = "z"))).ok).toBe(false);
    expect(parseLibraryFile(text((entry) => (entry.blocks.find((block: any) => block.name === "Line").entities[0].parameters = { L: 5 }))).ok).toBe(false);
    expect(parseLibraryFile(text(() => undefined)).ok).toBe(true);
  });
});

function topJson(entry: LibraryEntry) {
  return entry.blocks[entry.blocks.length - 1];
}
