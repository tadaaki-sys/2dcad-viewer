// プロジェクトファイルの中身(project.json。Phase 21)の書き出しと読み込み・検査
import { describe, expect, it } from "vitest";
import { MAX_BLOCK_DEPTH } from "../block/blockGeometry";
import { JsonFormatError } from "../model/entityJson";
import { parseProject, PROJECT_FORMAT, PROJECT_VERSION, projectToJson, serializeProject } from "./projectFormat";
import { richContent } from "./projectTestData";
import type { CadLayout, PrintStyle } from "../../types/cad";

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
    expect(json).toMatchObject({ format: PROJECT_FORMAT, projectVersion: PROJECT_VERSION, layouts: [], printStyles: [], machines: [], references: [], revisions: [], comments: [], parametric: {} });
    // 版 5(Phase 26): 案件情報の欄に、案件情報を書く(空の図面では、どの項目も空・ファイル名の形は既定)
    expect(json.projectInformation).toEqual({ customer: "", projectName: "", drawingName: "", drawingNumber: "", designer: "", date: "", revision: "", note: "", pdfNamePattern: "{図番}_{図面名}" });
    // 版 2(Phase 23): 外部参照の欄に、外部参照の情報を書く。版 3(Phase 24): レイアウトの欄に、レイアウトを書く。版 4(Phase 25): 印刷スタイルの欄(無い図面では、どれも空)
    expect(PROJECT_VERSION).toBe(12);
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
    ["another version", (json) => (json.projectVersion = 13), "版"],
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

describe("constraints (Phase 34. version 10)", () => {
  const withConstraint = () => {
    const content = richContent();
    return { ...content, document: { ...content.document, constraints: [{ id: "K1", kind: "horizontal" as const, entities: ["e0"] }] } };
  };

  it("are written and read back; a drawing without constraints writes an empty list", () => {
    expect(roundTrip(withConstraint()).document.constraints).toEqual([{ id: "K1", kind: "horizontal", entities: ["e0"] }]);
    expect(projectToJson(richContent()).constraints).toEqual([]);
    expect(roundTrip().document.constraints).toEqual([]);
  });

  it("a constraint on a missing figure, on a figure that is not a line, or of an unknown kind is refused", () => {
    const edited = (change: (json: Record<string, any>) => void) => {
      const json = JSON.parse(serializeProject(withConstraint()));
      change(json);
      return () => parseProject(json);
    };
    expect(edited((json) => (json.constraints[0].entities = ["zz"]))).toThrow("図面にありません");
    expect(edited((json) => (json.constraints[0].entities = ["e2"]))).toThrow("種類が合いません");
    expect(edited((json) => (json.constraints[0].kind = "equal"))).toThrow("種類");
    expect(edited((json) => (json.constraints[0].entities = ["e0", "e0", "e0"]))).toThrow(JsonFormatError);
    // 線の形が拘束と食い違う(Codex review): 同じ線に水平と垂直・水平なのに傾いた線
    expect(edited((json) => json.constraints.push({ id: "K2", kind: "vertical", entities: ["e0"] }))).toThrow("食い違っています");
    expect(edited((json) => (json.model.entities[0].end = { x: 10, y: 3 }))).toThrow("食い違っています");
  });
});

describe("stage 2 constraints (Phase 35. version 11)", () => {
  const withCoincident = (point: "start" | "end") => {
    const content = richContent();
    return { ...content, document: { ...content.document, constraints: [{ id: "K1", kind: "coincident" as const, entities: ["e0", "e3"], points: [point, "center" as const] }] } };
  };

  it("points and the tangent side are written and read back; constraints without them write neither", () => {
    expect(roundTrip(withCoincident("start")).document.constraints).toEqual([{ id: "K1", kind: "coincident", entities: ["e0", "e3"], points: ["start", "center"] }]);
    expect(projectToJson(withCoincident("start")).constraints).toEqual([{ id: "K1", kind: "coincident", entities: ["e0", "e3"], points: ["start", "center"] }]);
  });

  it("a coincident constraint whose points are apart, or with a point the figure does not have, is refused", () => {
    expect(() => parseProject(JSON.parse(serializeProject(withCoincident("end"))))).toThrow("食い違っています");
    const json = JSON.parse(serializeProject(withCoincident("start")));
    json.constraints[0].points = ["center", "center"];
    expect(() => parseProject(json)).toThrow("中心がありません");
    json.constraints[0].points = ["start"];
    expect(() => parseProject(json)).toThrow("点の指定");
  });
});

describe("equipment list settings (Phase 31. version 8)", () => {
  const settings = {
    columns: [{ key: "attribute:MODEL", visible: true, label: "型式" }, { key: "no", visible: true }, { key: "x", visible: false }, { key: "parameter:L", visible: true }],
    grouped: true,
    includeWithoutAttributes: false,
    sort: { key: "quantity", descending: true },
  };

  it("an empty drawing writes the default settings; settings are read back as written", () => {
    expect(projectToJson(richContent()).equipmentList).toEqual({ columns: [], grouped: false, includeWithoutAttributes: false, sort: null });
    const back = parseEdited((json) => (json.equipmentList = settings))();
    expect(back.document.equipmentList).toEqual(settings);
    expect(projectToJson(back).equipmentList).toEqual(settings);
  });

  const cases: [string, (json: Record<string, any>) => void, string][] = [
    ["no settings", (json) => delete json.equipmentList, "project.equipmentList"],
    ["an unknown column", (json) => (json.equipmentList = { ...settings, columns: [{ key: "zzz", visible: true }] }), "識別子"],
    ["a duplicated column", (json) => (json.equipmentList = { ...settings, columns: [{ key: "no", visible: true }, { key: "no", visible: false }] }), "重なっています"],
    ["a label with a new line", (json) => (json.equipmentList = { ...settings, columns: [{ key: "no", visible: true, label: "a\nb" }] }), "見出し"],
    ["a label with outer spaces", (json) => (json.equipmentList = { ...settings, columns: [{ key: "no", visible: true, label: " a" }] }), "見出し"],
    ["a broken visible flag", (json) => (json.equipmentList = { ...settings, columns: [{ key: "no", visible: "yes" }] }), "visible"],
    ["a broken grouped flag", (json) => (json.equipmentList = { ...settings, grouped: 1 }), "grouped"],
    ["a sort by an unknown column", (json) => (json.equipmentList = { ...settings, sort: { key: "zzz", descending: false } }), "並べ替え"],
  ];
  for (const [name, edit, message] of cases) {
    it(`refuses ${name}`, () => {
      const parse = parseEdited(edit);
      expect(parse).toThrow(JsonFormatError);
      expect(parse).toThrow(message);
    });
  }
});

describe("layouts (Phase 24. version 3)", () => {
  const withLayouts = () => {
    const content = richContent();
    const layouts: CadLayout[] = [
      {
        name: "平面図",
        paper: "A3",
        orientation: "landscape",
        viewports: [
          { id: "1", center: { x: 210, y: 148.5 }, width: 400, height: 277, viewCenter: { x: 50, y: 25 }, scale: 20, locked: true, hiddenLayers: ["MACHINE"] },
          { id: "2", center: { x: 350, y: 230 }, width: 100, height: 100, viewCenter: { x: 0, y: 0 }, scale: 0.5, locked: false, hiddenLayers: [] },
        ],
      },
      { name: "Empty", paper: "A1", orientation: "portrait", viewports: [] },
    ];
    return { ...content, document: { ...content.document, layouts } };
  };
  const editLayouts = (edit: (json: Record<string, any>) => void) => {
    const json = JSON.parse(serializeProject(withLayouts()));
    edit(json);
    return () => parseProject(json);
  };

  it("writes and reads back layouts and viewports", () => {
    const content = withLayouts();
    expect(roundTrip(content).document.layouts).toEqual(content.document.layouts);
    expect(projectToJson(content).layouts).toHaveLength(2);
  });

  it("a missing layouts place reads as no layouts; duplicated hidden layers are merged", () => {
    expect(editLayouts((json) => delete json.layouts)().document.layouts).toEqual([]);
    expect(editLayouts((json) => (json.layouts[0].viewports[0].hiddenLayers = ["MACHINE", "MACHINE"]))().document.layouts[0].viewports[0].hiddenLayers).toEqual(["MACHINE"]);
  });

  const cases: Array<[string, (json: Record<string, any>) => void, string]> = [
    ["a duplicated layout name (case is ignored)", (json) => (json.layouts[1].name = "平面図"), "すでにあります"],
    ["the model tab's name", (json) => (json.layouts[1].name = "Model"), "モデルのタブ"],
    ["an unknown paper", (json) => (json.layouts[0].paper = "A0"), "A4・A3・A2・A1"],
    ["an unknown orientation", (json) => (json.layouts[0].orientation = "up"), "landscape"],
    ["a duplicated viewport id", (json) => (json.layouts[0].viewports[1].id = "1"), "重なります"],
    ["a zero-width viewport", (json) => (json.layouts[0].viewports[0].width = 0), "width"],
    ["a scale out of range", (json) => (json.layouts[0].viewports[0].scale = 0), "scale"],
    ["a lock that is not true/false", (json) => (json.layouts[0].viewports[0].locked = "yes"), "locked"],
    ["a hidden layer that does not exist", (json) => json.layouts[0].viewports[0].hiddenLayers.push("NONE"), "レイヤー「NONE」がありません"],
    ["a broken view center", (json) => (json.layouts[0].viewports[0].viewCenter = { x: "1", y: 0 }), "有限の数"],
    ["a viewport wider than the limit", (json) => (json.layouts[0].viewports[0].width = 100_001), "width"],
    [
      "too many viewports in the whole file (Codex review)",
      (json) => {
        const many = Array.from({ length: 1000 }, (_, i) => ({ ...json.layouts[0].viewports[1], id: String(i + 1) }));
        json.layouts = Array.from({ length: 11 }, (_, i) => ({ name: `L${i}`, paper: "A3", orientation: "landscape", viewports: many }));
      },
      "ファイル全体のビューポートが多すぎます",
    ],
  ];
  for (const [name, edit, message] of cases) {
    it(name, () => {
      const parse = editLayouts(edit);
      expect(parse).toThrow(JsonFormatError);
      expect(parse).toThrow(message);
    });
  }
});

describe("print styles (Phase 25. version 4)", () => {
  const withStyles = () => {
    const content = richContent();
    const printStyles: PrintStyle[] = [
      { name: "社内A3", colorMode: "grayscale", weights: { outline: 50, annotation: 18, center: 13 }, useObjectLineWeight: false, layers: [{ layer: "MACHINE", lineWeight: 70, plot: true }] },
      { name: "下書きなし", colorMode: "color", weights: { outline: 35, annotation: 18, center: 18 }, useObjectLineWeight: true, layers: [{ layer: "MACHINE", plot: false }] },
    ];
    const layouts: CadLayout[] = [
      { name: "L1", paper: "A3", orientation: "landscape", viewports: [], printStyle: "社内A3" },
      { name: "L2", paper: "A4", orientation: "portrait", viewports: [], printStyle: "カラー" },
      { name: "L3", paper: "A4", orientation: "portrait", viewports: [] },
    ];
    return { ...content, document: { ...content.document, layouts, printStyles } };
  };
  const editStyles = (edit: (json: Record<string, any>) => void) => {
    const json = JSON.parse(serializeProject(withStyles()));
    edit(json);
    return () => parseProject(json);
  };

  it("writes and reads back print styles and each layout's style name", () => {
    const content = withStyles();
    const back = roundTrip(content).document;
    expect(back.printStyles).toEqual(content.document.printStyles);
    expect(back.layouts).toEqual(content.document.layouts);
    expect(projectToJson(content).printStyles).toHaveLength(2);
  });

  it("a missing place reads as no styles; a layout's style name is matched ignoring case and stored as the style's name", () => {
    expect(editStyles((json) => delete json.printStyles)).toThrow("印刷スタイル「社内A3」がありません");
    expect(editStyles((json) => (json.layouts[0].printStyle = "社内a3"))().document.layouts[0].printStyle).toBe("社内A3");
  });

  const cases: Array<[string, (json: Record<string, any>) => void, string]> = [
    ["a duplicated style name", (json) => (json.printStyles[1].name = "社内A3"), "すでにあります"],
    ["a built-in style's name", (json) => (json.printStyles[1].name = "モノクロ標準"), "内蔵"],
    ["an unknown color mode", (json) => (json.printStyles[0].colorMode = "sepia"), "色の扱い"],
    ["a non-standard line weight", (json) => (json.printStyles[0].weights.outline = 33), "標準の太さ"],
    ["a layer rule for a missing layer", (json) => (json.printStyles[0].layers[0].layer = "NONE"), "レイヤー「NONE」がありません"],
    ["a duplicated layer rule", (json) => json.printStyles[0].layers.push({ layer: "MACHINE", plot: false }), "重なっています"],
    ["a plot flag that is not true/false", (json) => (json.printStyles[1].layers[0].plot = "no"), "plot"],
    ["a layout that names a missing style", (json) => (json.layouts[0].printStyle = "NONE"), "印刷スタイル「NONE」がありません"],
  ];
  for (const [name, edit, message] of cases) {
    it(name, () => {
      const parse = editStyles(edit);
      expect(parse).toThrow(JsonFormatError);
      expect(parse).toThrow(message);
    });
  }
});
