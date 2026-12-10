// プロジェクトファイルの中身(project.json。Phase 21)の書き出しと読み込み・検査
import { describe, expect, it } from "vitest";
import { MAX_BLOCK_DEPTH } from "../block/blockGeometry";
import { JsonFormatError } from "../model/entityJson";
import { parseProject, PROJECT_FORMAT, PROJECT_VERSION, projectToJson, serializeProject } from "./projectFormat";
import { richContent } from "./projectTestData";

/** 書いて、文字列にして、読み戻す */
const roundTrip = (content = richContent()) => parseProject(JSON.parse(serializeProject(content)));
/** project.json を書き換えてから読む(書き換えは、文字列にしたあとのオブジェクトに対して) */
const parseEdited = (edit: (json: Record<string, any>) => void) => {
  const json = JSON.parse(serializeProject(richContent()));
  edit(json);
  return () => parseProject(json);
};

describe("writing and reading back", () => {
  it("gives the same drawing: every kind of figure, blocks (nested, attributes, base points, category), links, groups, layers and settings", () => {
    const content = richContent();
    const back = roundTrip(content);
    expect(back.document.entities).toEqual(content.document.entities);
    expect(back.document.blocks).toEqual(content.document.blocks);
    expect(back.document.layers).toEqual(content.document.layers);
    expect(back.document.groups).toEqual(content.document.groups);
    expect(back.document.lineTypes).toEqual(content.document.lineTypes);
    expect(back.document.ltScale).toBe(2);
    expect(back.document.pointStyle).toEqual({ mode: 3, size: 5 });
    expect(back.document.importStats).toEqual(content.document.importStats);
    expect(back.document.nextNewId).toBe(5);
    expect(back.document.indexById.get("n3")).toBe(10);
    expect(back.styles).toEqual(content.styles);
    expect(back.source).toEqual({ fileName: "factory.dxf", byteLength: 4, fingerprint: "3:0123abcd", fromDwg: false });
    // DWG から変換した図面の印も残る
    const fromDwg = richContent();
    expect(roundTrip({ ...fromDwg, source: { ...fromDwg.source!, fromDwg: true } }).source?.fromDwg).toBe(true);
    expect(back.savedAt).toBe("2026-12-08T09:00:00.000Z");
    // 内容は同じ(項目の順は、読み込みの順になる)。読み込んだものを、もう一度書いて読むと、同じ文字列(読み込みで変わらない)
    expect(JSON.parse(serializeProject(back))).toEqual(JSON.parse(serializeProject(content)));
    expect(serializeProject(roundTrip(back))).toBe(serializeProject(back));
  });

  it("references point at the definitions of the block table itself (nested ones too), as the document requires", () => {
    const back = roundTrip().document;
    const conv = back.blocks.find((block) => block.name === "Conv")!;
    const motor = back.blocks.find((block) => block.name === "Motor")!;
    const insert = back.entities.find((entity) => entity.id === "n3");
    expect(insert?.type === "INSERT" && insert.block).toBe(conv);
    const nested = conv.entities.find((entity) => entity.id === "m");
    expect(nested?.type === "INSERT" && nested.block).toBe(motor);
    // 表の並びは、ファイルの順(外側が先でも、読める)
    expect(back.blocks.map((block) => block.name)).toEqual(["Conv", "Motor"]);
  });

  it("keeps the links that only mean something inside the drawing: source records (with reshaped) and dimension references (with broken)", () => {
    const back = roundTrip().document;
    expect(back.entities[1].sourceRecord).toEqual({ id: "e1", matrix: [0, 1, -1, 0, 3, 4], reshaped: true });
    const dimension = back.entities.find((entity) => entity.id === "n1");
    expect(dimension?.type === "DIMENSION" && dimension.refs).toEqual([
      { slot: "p1", id: "e0", anchor: { kind: "start" } },
      { slot: "p2", id: "e1", anchor: { kind: "vertex", index: 2 }, broken: true },
    ]);
    expect(back.blocks[0].entities[0].sourceRecord).toEqual({ id: "e9", matrix: [1, 0, 0, 1, 5, 0] });
  });

  it("has the mark, the version, and empty places for what later phases add", () => {
    const json = projectToJson(richContent());
    expect(json).toMatchObject({ format: PROJECT_FORMAT, projectVersion: PROJECT_VERSION, layouts: [], references: [], projectInformation: {}, revisions: [], comments: [], parametric: {} });
    // 版 2(Phase 23): 外部参照の欄に、外部参照の情報を書く(外部参照の無い図面では、空)
    expect(PROJECT_VERSION).toBe(2);
  });

  it("a drawing that was not imported has no source; missing styles read as the default styles", () => {
    const back = parseEdited((json) => {
      json.source = null;
      delete json.styles;
    })();
    expect(back.source).toBeNull();
    expect(back.styles.text.current).toBe("Standard");
    expect(back.styles.dimension.current).toBe("Standard");
  });
});

describe("dimension links to figures that are not in the drawing", () => {
  it("read as broken links (as when the figure was deleted), so a later figure with the same id is not followed", () => {
    const back = parseEdited((json) => {
      json.model.entities[8].refs[0].id = "gone";
    })();
    const dimension = back.document.entities[8];
    expect(dimension.type === "DIMENSION" && dimension.refs).toEqual([
      { slot: "p1", id: "gone", anchor: { kind: "start" }, broken: true },
      { slot: "p2", id: "e1", anchor: { kind: "vertex", index: 2 }, broken: true },
    ]);
    // 先がある関連付けは、そのまま
    expect(roundTrip().document.entities[8]).toEqual(richContent().document.entities[8]);
  });
});

describe("nested blocks have a depth limit", () => {
  /** 外側から D0 → D1 → … と入れ子にしたブロックを count 個足す(最も内側は線だけ) */
  const chain = (count: number) => (json: Record<string, any>) => {
    const insert = json.model.blocks[0].entities.find((entity: { type: string }) => entity.type === "INSERT");
    const line = json.model.entities.find((entity: { type: string }) => entity.type === "LINE");
    for (let i = 0; i < count; i++) {
      json.model.blocks.push({ name: `D${i}`, basePoint: { x: 0, y: 0 }, entities: [i + 1 < count ? { ...insert, id: "d", block: `D${i + 1}` } : { ...line, id: "d" }] });
    }
  };
  it(`${MAX_BLOCK_DEPTH} levels open; one more is refused`, () => {
    expect(parseEdited(chain(MAX_BLOCK_DEPTH))().document.blocks).toHaveLength(2 + MAX_BLOCK_DEPTH);
    const deeper = parseEdited(chain(MAX_BLOCK_DEPTH + 1));
    expect(deeper).toThrow(JsonFormatError);
    expect(deeper).toThrow("入れ子が深すぎます");
  });
});

describe("refusing a broken file (says where and why)", () => {
  const cases: Array<[string, (json: Record<string, any>) => void, string]> = [
    ["another kind of file", (json) => (json.format = "x"), "プロジェクトファイルではありません"],
    ["another version", (json) => (json.projectVersion = 3), "版"],
    ["another unit", (json) => (json.model.units = "inch"), "mm"],
    ["no layers", (json) => (json.model.layers = []), "レイヤーがありません"],
    ["a duplicated layer", (json) => json.model.layers.push(json.model.layers[0]), "重なります"],
    ["a figure on a missing layer", (json) => (json.model.entities[0].layer = "NONE"), "レイヤー「NONE」がありません"],
    ["a figure inside a block on a missing layer", (json) => (json.model.blocks[0].entities[0].layer = "NONE"), "NONE"],
    ["a duplicated figure id", (json) => (json.model.entities[1].id = "e0"), "重なります"],
    ["a duplicated id inside a block", (json) => (json.model.blocks[0].entities[1].id = "l"), "重なります"],
    ["a reference to a missing block", (json) => (json.model.entities[10].block = "NONE"), "定義がありません"],
    ["a block that contains itself", (json) => (json.model.blocks[1].entities.push({ ...json.model.blocks[0].entities[1], id: "loop", block: "Conv" })), "自分自身"],
    ["a duplicated block name (case is ignored)", (json) => (json.model.blocks[1].name = "CONV"), "重なります"],
    ["duplicated attribute tags in a block", (json) => json.model.blocks[0].entities.push({ ...json.model.blocks[0].entities[2], id: "t2", text: "model" }), "MODEL"],
    ["a group with a missing figure", (json) => json.model.groups[0].ids.push("zzz"), "図形 zzz が、図面にありません"],
    ["a figure in two groups", (json) => json.model.groups[1].ids.push("e2"), "2つのグループ"],
    ["a source record without six numbers", (json) => (json.model.entities[1].sourceRecord.matrix = [1, 2]), "6 個"],
    ["a dimension reference with an unknown slot", (json) => (json.model.entities[8].refs[0].slot = "p9"), "slot"],
    ["a vertex reference without an index", (json) => delete json.model.entities[8].refs[1].anchor.index, "index"],
    ["a coordinate that is not a finite number", (json) => (json.model.entities[0].start.x = "1"), "有限の数"],
    ["a broken next id", (json) => (json.model.nextNewId = 1.5), "整数"],
    ["source info without the fingerprint", (json) => delete json.source.fingerprint, "fingerprint"],
    ["source info without the DWG mark", (json) => (json.source.fromDwg = "no"), "fromDwg"],
    ["source info with a broken size", (json) => (json.source.byteLength = 1.5), "byteLength"],
  ];
  for (const [name, edit, message] of cases) {
    it(name, () => {
      const parse = parseEdited(edit);
      expect(parse).toThrow(JsonFormatError);
      expect(parse).toThrow(message);
    });
  }
});
