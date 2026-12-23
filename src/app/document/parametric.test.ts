// パラメトリックなブロック(Phase 27)の操作: 標準コンベヤを置く・L・W を変える(Undo は 1 段階、属性 L・W も変わる)・
// 分解・定義の編集・定義し直し・プロジェクトファイルへの保存と読み戻し
import { describe, expect, it } from "vitest";
import { flattenEntities } from "../../core/block/blockGeometry";
import { createStandardConveyor, STANDARD_CONVEYOR_NAME } from "../../core/block/standardConveyor";
import { normalizeDimensionStyleTable } from "../../core/dimension/dimensionStyle";
import { createDocument, getBlock } from "../../core/model";
import { parseProject, projectToJson } from "../../core/project/projectFormat";
import { computeAllEntityBounds, unionOfEntityBounds } from "../../core/spatial/entityBounds";
import { normalizeTextStyleTable } from "../../core/text/textStyle";
import type { CadEntity, CadInsert, CadLayer } from "../../types/cad";
import { addBasePoint, createBlock, explodeInserts, redefineBlockContents } from "./blocks";
import { DocumentSession } from "./documentSession";
import { createEditability, withLockedLayers } from "./editability";
import { addBlockParameter, insertParametersOf, parameterUsage, placeStandardConveyor, removeBlockParameter, setInsertParameters, setParameterRange } from "./parametric";
import type { CadBlock } from "../../types/cad";
import { isStretched, sameRules } from "../../core/block/parametric";

const LAYERS: CadLayer[] = [{ name: "0", color: "#ffffff", visible: true }];
const STYLE = { layer: "0", color: "#ffffff" };

function setup(layers: CadLayer[] = LAYERS) {
  const session = new DocumentSession(createDocument({ layers, entities: [] }));
  return { session, editability: withLockedLayers(createEditability(null), () => session.document) };
}
const insertAt = (session: DocumentSession, index = 0) => session.document.entities[index] as CadInsert;
const boundsOf = (entities: readonly CadEntity[]) => unionOfEntityBounds(computeAllEntityBounds(flattenEntities(entities)))!;

describe("placing a standard conveyor", () => {
  it("adds the built-in definition and the reference in one undo step; the attributes L・W show the size", () => {
    const { session } = setup();
    const result = placeStandardConveyor(session, { position: { x: 100, y: 200 }, rotation: 0, length: 5000, width: 800 }, STYLE);
    expect(result).toMatchObject({ ok: true });
    expect(result.message).toContain("ブロック「コンベヤ_標準」を図面に足しました");
    const insert = insertAt(session);
    expect(insert.block).toBe(getBlock(session.document, STANDARD_CONVEYOR_NAME));
    expect(insert.parameters).toEqual({ L: 5000, W: 800 });
    expect(insert.attributes).toMatchObject({ L: "5000", W: "800", TYPE: "ベルトコンベヤ" });
    // 外形(フレームとモーター・センサー・脚)は、L・W に合う
    const bounds = boundsOf([insert]);
    expect(bounds.min.x).toBeCloseTo(100, 9);
    expect(bounds.max.x).toBeCloseTo(5100, 9);
    expect(session.nextUndoLabel).toBe("コンベヤ(L=5000・W=800)を置く");
    session.undo();
    expect(session.document.entities).toHaveLength(0);
    expect(session.document.blocks).toHaveLength(0);
  });

  it("uses the drawing's definition when there is one; the drawn size stores no parameters", () => {
    const { session } = setup();
    placeStandardConveyor(session, { position: { x: 0, y: 0 }, rotation: 0, length: 3000, width: 600 }, STYLE);
    const result = placeStandardConveyor(session, { position: { x: 0, y: 2000 }, rotation: Math.PI / 2, length: 3000, width: 600 }, STYLE);
    expect(result.message).not.toContain("足しました");
    expect(session.document.blocks).toHaveLength(1);
    expect(insertAt(session, 1).parameters).toBeUndefined();
    expect(insertAt(session, 1).block).toBe(insertAt(session, 0).block);
  });

  it("refuses sizes out of range, a missing layer 0 and a drawing definition without L・W", () => {
    const { session } = setup();
    expect(placeStandardConveyor(session, { position: { x: 0, y: 0 }, rotation: 0, length: 10, width: 600 }, STYLE).message).toContain("1000〜100000");
    expect(placeStandardConveyor(session, { position: { x: Number.NaN, y: 0 }, rotation: 0, length: 3000, width: 600 }, STYLE).ok).toBe(false);
    expect(placeStandardConveyor(setup([{ name: "A", color: "#ffffff", visible: true }]).session, { position: { x: 0, y: 0 }, rotation: 0, length: 3000, width: 600 }, { layer: "A", color: "#ffffff" }).message).toContain("レイヤー「0」");
    const plain = new DocumentSession(createDocument({ layers: LAYERS, entities: [], blocks: [{ name: STANDARD_CONVEYOR_NAME, basePoint: { x: 0, y: 0 }, entities: [] }] }));
    expect(placeStandardConveyor(plain, { position: { x: 0, y: 0 }, rotation: 0, length: 3000, width: 600 }, STYLE).message).toContain("パラメータ L・W がありません");
    expect(session.document.entities).toHaveLength(0);
  });
});

describe("changing L・W", () => {
  it("changes the size in one undo step and updates the attributes; back to the drawn size stores no parameters", () => {
    const { session, editability } = setup();
    placeStandardConveyor(session, { position: { x: 0, y: 0 }, rotation: 0, length: 3000, width: 600 }, STYLE);
    const id = insertAt(session).id;
    expect(setInsertParameters(session, editability, id, { l: 4500 })).toMatchObject({ ok: true, message: "コンベヤ_標準 の寸法を変更しました(L=4500)" });
    expect(insertAt(session).parameters).toEqual({ L: 4500 });
    expect(insertAt(session).attributes).toMatchObject({ L: "4500", W: "600" });
    expect(insertParametersOf(insertAt(session)).map(({ parameter, value }) => [parameter.name, value])).toEqual([["L", 4500], ["W", 600]]);
    expect(boundsOf([insertAt(session)]).max.x).toBeCloseTo(4500, 9);
    expect(session.nextUndoLabel).toBe("コンベヤ_標準 の寸法を変更(L=4500)");
    session.undo();
    expect(insertAt(session).parameters).toBeUndefined();
    expect(insertAt(session).attributes).toMatchObject({ L: "3000" });
    session.redo();
    setInsertParameters(session, editability, id, { L: 3000, W: 900 });
    expect(insertAt(session).parameters).toEqual({ W: 900 });
  });

  it("refuses unknown names, values out of range, no change, non-parametric references and locked layers", () => {
    const { session, editability } = setup([{ name: "0", color: "#ffffff", visible: true }, { name: "L", color: "#ffffff", visible: true, locked: true }]);
    placeStandardConveyor(session, { position: { x: 0, y: 0 }, rotation: 0, length: 3000, width: 600 }, STYLE);
    const id = insertAt(session).id;
    expect(setInsertParameters(session, editability, id, { H: 10 }).message).toContain("パラメータ「H」はありません");
    expect(setInsertParameters(session, editability, id, { L: 999 }).message).toContain("1000〜100000");
    expect(setInsertParameters(session, editability, id, { L: Number.NaN }).message).toContain("数で");
    expect(setInsertParameters(session, editability, id, { L: 3000 }).message).toContain("変わっていません");
    expect(setInsertParameters(session, editability, "nope", { L: 4000 }).ok).toBe(false);
    placeStandardConveyor(session, { position: { x: 0, y: 0 }, rotation: 0, length: 3000, width: 600 }, { layer: "L", color: "#ffffff" });
    expect(setInsertParameters(session, editability, insertAt(session, 1).id, { L: 4000 }).ok).toBe(false);
  });

  it("rounds to 3 decimals so the shown value, the attribute and the shape agree; a duplicated name (any case) is refused and changes nothing", () => {
    const { session, editability } = setup();
    placeStandardConveyor(session, { position: { x: 0, y: 0 }, rotation: 0, length: 3000, width: 600 }, STYLE);
    const id = insertAt(session).id;
    expect(setInsertParameters(session, editability, id, { L: 5000.0004 }).message).toContain("L=5000");
    expect(insertAt(session).parameters).toEqual({ L: 5000 });
    expect(insertAt(session).attributes).toMatchObject({ L: "5000" });
    expect(setInsertParameters(session, editability, id, { L: 4000, l: 4500 }).message).toContain("重なっています");
    expect(insertAt(session).parameters).toEqual({ L: 5000 });
    // 丸めると今の値と同じになる入力は、変更なし(Undo の段階を作らない)
    expect(setInsertParameters(session, editability, id, { L: 5000.0003 }).message).toContain("変わっていません");
    const placed = placeStandardConveyor(session, { position: { x: 0, y: 0 }, rotation: 0, length: 3000.0001, width: 600 }, STYLE);
    expect(placed.ok).toBe(true);
    expect(insertAt(session, 1).parameters).toBeUndefined();
  });

  it("the apply step refuses a reference whose values do not fit the definition (data is not corrupted)", () => {
    const { session } = setup();
    placeStandardConveyor(session, { position: { x: 0, y: 0 }, rotation: 0, length: 3000, width: 600 }, STYLE);
    const insert = insertAt(session);
    const bad = session.apply({ label: "x", changes: [{ kind: "replace", before: insert, after: { ...insert, parameters: { L: 5 } }, index: 0 }] });
    expect(bad).toMatchObject({ ok: false });
  });
});

describe("other block operations", () => {
  it("explode gives the stretched shape", () => {
    const { session, editability } = setup();
    placeStandardConveyor(session, { position: { x: 0, y: 0 }, rotation: 0, length: 6000, width: 600 }, STYLE);
    const before = boundsOf([insertAt(session)]);
    expect(explodeInserts(session, editability, [insertAt(session).id]).ok).toBe(true);
    const after = boundsOf(session.document.entities);
    expect(after.max.x).toBeCloseTo(before.max.x, 9);
  });

  it("editing the definition (BEDIT) keeps the parameters and drops the rules of removed shapes", () => {
    const { session } = setup();
    placeStandardConveyor(session, { position: { x: 0, y: 0 }, rotation: 0, length: 5000, width: 600 }, STYLE);
    const block = getBlock(session.document, STANDARD_CONVEYOR_NAME)!;
    const sensorRule = Object.keys(block.parametric!.rules!).find((id) => block.parametric!.rules![id].x === "end")!;
    const kept = block.entities.filter((entity) => entity.id !== sensorRule);
    expect(redefineBlockContents(session, STANDARD_CONVEYOR_NAME, kept).ok).toBe(true);
    const next = getBlock(session.document, STANDARD_CONVEYOR_NAME)!;
    expect(next.parametric!.parameters).toEqual(block.parametric!.parameters);
    expect(next.parametric!.rules![sensorRule]).toBeUndefined();
    expect(insertAt(session).parameters).toEqual({ L: 5000 });
    expect(insertAt(session).block).toBe(next);
  });

  it("redefining with BLOCK keeps the parameters (references keep their size)", () => {
    const { session, editability } = setup();
    placeStandardConveyor(session, { position: { x: 0, y: 0 }, rotation: 0, length: 5000, width: 600 }, STYLE);
    session.apply({ label: "line", changes: [{ kind: "add", entity: { id: "n1", type: "LINE", layer: "0", color: "#ffffff", start: { x: 0, y: 0 }, end: { x: 3000, y: 0 } }, index: 1 }] });
    const result = createBlock(session, editability, ["n1"], { name: STANDARD_CONVEYOR_NAME, basePoint: { x: 0, y: 0 }, category: null, redefine: true, style: STYLE });
    expect(result.ok).toBe(true);
    const next = getBlock(session.document, STANDARD_CONVEYOR_NAME)!;
    expect(next.parametric!.parameters.map((p) => p.name)).toEqual(["L", "W"]);
    expect(next.parametric!.rules).toBeUndefined();
    expect(insertAt(session).parameters).toEqual({ L: 5000 });
    // 1 本の線(伸縮線をまたぐ)は、L に合わせて伸びる
    expect(boundsOf([insertAt(session)]).max.x).toBeCloseTo(5000, 9);
  });

  it("saves to and reads back from the project file (version 7); broken values are refused", () => {
    const { session } = setup();
    placeStandardConveyor(session, { position: { x: 10, y: 20 }, rotation: 0.5, length: 4200.5, width: 750 }, STYLE);
    const content = { document: session.document, styles: { text: normalizeTextStyleTable(undefined), dimension: normalizeDimensionStyleTable(undefined) }, source: null, savedAt: "" };
    const json = JSON.parse(JSON.stringify(projectToJson(content)));
    expect(json.projectVersion).toBe(12);
    const back = parseProject(json).document;
    expect(back.blocks[0].parametric).toEqual(createStandardConveyor().parametric);
    expect((back.entities[0] as CadInsert).parameters).toEqual({ L: 4200.5, W: 750 });
    expect(boundsOf(back.entities)).toEqual(boundsOf(session.document.entities));
    const outOfRange = structuredClone(json);
    outOfRange.model.entities[0].parameters.L = 1;
    expect(() => parseProject(outOfRange)).toThrow(/1000〜100000/);
    const unknown = structuredClone(json);
    unknown.model.entities[0].parameters.H = 1;
    expect(() => parseProject(unknown)).toThrow(/パラメータ「H」/);
    const badRule = structuredClone(json);
    badRule.model.blocks[0].parametric.rules.zz = { x: "end" };
    expect(() => parseProject(badRule)).toThrow(/無い図形/);
    const badParameter = structuredClone(json);
    badParameter.model.blocks[0].parametric.parameters[0].min = -1;
    expect(() => parseProject(badParameter)).toThrow(/最小/);
  });
});

// ---- ブロックのパラメータの定義(BPARAMETER。Phase 27b) ----

const BAR: CadBlock = {
  name: "BAR",
  basePoint: { x: 0, y: 0 },
  entities: [
    { id: "a", type: "LINE", layer: "0", color: "#ffffff", start: { x: 0, y: 0 }, end: { x: 1000, y: 0 } },
    { id: "b", type: "CIRCLE", layer: "0", color: "#ffffff", center: { x: 1000, y: 0 }, radius: 50 },
  ],
};
const barInsert = (id: string, block: CadBlock, position = { x: 0, y: 0 }, rotation = 0): CadInsert => ({ id, type: "INSERT", layer: "0", color: "#ffffff", block, position, rotation, scale: 1 });
function setupBar(rotation = 0) {
  const session = new DocumentSession(createDocument({ layers: LAYERS, entities: [], blocks: [BAR] }));
  // 取り込んだ図形は編集できないので、作図した図形として足す
  session.apply({ label: "置く", changes: [{ kind: "add", entity: barInsert("n1", BAR, { x: 100, y: 100 }, rotation), index: 0 }] });
  return { session, editability: withLockedLayers(createEditability(null), () => session.document) };
}
const L_SPEC = { name: "L", axis: "x" as const, mode: "end" as const, splitAt: { x: 600, y: 100 }, base: 1000, min: 500, max: 5000 };

describe("adding a parameter (BPARAMETER)", () => {
  it("adds it to the block in one undo step; the placed reference keeps its shape; the split point is taken in the definition's coordinates", () => {
    const { session, editability } = setupBar();
    const before = boundsOf(session.document.entities);
    const result = addBlockParameter(session, editability, "n1", L_SPEC);
    expect(result).toMatchObject({ ok: true });
    const block = getBlock(session.document, "BAR")!;
    // 参照の位置 (100, 100) を引いた、定義の座標(500)。原点は、ブロックの基準点
    expect(block.parametric).toEqual({ parameters: [{ name: "L", kind: "stretch", axis: "x", mode: "end", base: 1000, origin: 0, split: 500, min: 500, max: 5000 }] });
    expect(insertAt(session).block).toBe(block);
    expect(boundsOf(session.document.entities)).toEqual(before);
    // 追加した直後から、寸法を変えられる(円は大きさを変えずに動く)
    expect(setInsertParameters(session, editability, "n1", { L: 2000 }).ok).toBe(true);
    expect(boundsOf(session.document.entities).max.x).toBeCloseTo(100 + 2000 + 50, 9);
    session.undo();
    session.undo();
    expect(getBlock(session.document, "BAR")!.parametric).toBeUndefined();
  });

  it("takes the split point through a rotated reference", () => {
    const { session, editability } = setupBar(Math.PI / 2);
    // 90 度回した参照では、定義の X = 500 の点は、図面の (100, 600)
    expect(addBlockParameter(session, editability, "n1", { ...L_SPEC, splitAt: { x: 100, y: 600 } }).ok).toBe(true);
    expect(getBlock(session.document, "BAR")!.parametric!.parameters[0].split).toBeCloseTo(500, 9);
  });

  it("refuses a duplicate name (any case), a bad name, bad numbers, too many parameters, a customized reference and a missing reference", () => {
    const { session, editability } = setupBar();
    expect(addBlockParameter(session, editability, "n1", L_SPEC).ok).toBe(true);
    expect(addBlockParameter(session, editability, "n1", { ...L_SPEC, name: "L" }).message).toContain("すでにあります");
    expect(addBlockParameter(session, editability, "n1", { ...L_SPEC, name: "l" }).ok).toBe(false);
    expect(addBlockParameter(session, editability, "n1", { ...L_SPEC, name: "1X" }).ok).toBe(false);
    expect(addBlockParameter(session, editability, "n1", { ...L_SPEC, name: "W", min: 2000 }).message).toContain("最小");
    expect(addBlockParameter(session, editability, "n1", { ...L_SPEC, name: "W", base: 0, min: 0 }).ok).toBe(false);
    expect(addBlockParameter(session, editability, "n1", { ...L_SPEC, name: "W", splitAt: { x: Number.NaN, y: 0 } }).ok).toBe(false);
    expect(addBlockParameter(session, editability, "n99", { ...L_SPEC, name: "W" }).message).toContain("見つかりません");
    setInsertParameters(session, editability, "n1", { L: 2000 });
    expect(addBlockParameter(session, editability, "n1", { ...L_SPEC, name: "W", axis: "y" }).message).toContain("寸法を変えてあります");
    // 8 個まで
    const full = setupBar();
    for (let i = 0; i < 8; i++) expect(addBlockParameter(full.session, full.editability, "n1", { ...L_SPEC, name: `P${i}` }).ok).toBe(true);
    expect(addBlockParameter(full.session, full.editability, "n1", { ...L_SPEC, name: "P8" }).message).toContain("8 個まで");
  });

  it("is refused on a locked layer", () => {
    const session = new DocumentSession(createDocument({ layers: [{ name: "0", color: "#ffffff", visible: true, locked: true }], entities: [], blocks: [BAR] }));
    session.apply({ label: "置く", changes: [{ kind: "add", entity: barInsert("n1", BAR), index: 0 }] });
    const editability = withLockedLayers(createEditability(null), () => session.document);
    expect(addBlockParameter(session, editability, "n1", L_SPEC).ok).toBe(false);
    expect(getBlock(session.document, "BAR")!.parametric).toBeUndefined();
  });
});

describe("changing the range and removing a parameter", () => {
  it("changes the range only when every reference value stays inside; the drawn size and the split can not be changed", () => {
    const { session, editability } = setupBar();
    addBlockParameter(session, editability, "n1", L_SPEC);
    setInsertParameters(session, editability, "n1", { L: 2000 });
    expect(setParameterRange(session, editability, "n1", "L", 500, 1500).message).toContain("範囲の外の値を持つ参照が 1 個");
    expect(getBlock(session.document, "BAR")!.parametric!.parameters[0].max).toBe(5000);
    expect(setParameterRange(session, editability, "n1", "l", 500, 3000).ok).toBe(true);
    expect(getBlock(session.document, "BAR")!.parametric!.parameters[0]).toMatchObject({ min: 500, max: 3000, base: 1000, split: 500 });
    // 参照は、新しい定義を指し、値は変わらない
    expect(insertAt(session).block).toBe(getBlock(session.document, "BAR"));
    expect(insertAt(session).parameters).toEqual({ L: 2000 });
    expect(setParameterRange(session, editability, "n1", "L", 500, 3000).message).toContain("変わっていません");
    expect(setParameterRange(session, editability, "n1", "L", 2000, 3000).message).toContain("最小");
    expect(setParameterRange(session, editability, "n1", "W", 1, 2).message).toContain("パラメータ「W」はありません");
  });

  it("removes a parameter: references return to the drawn size; removing the last one makes the block plain (rules dropped)", () => {
    const { session, editability } = setupBar();
    addBlockParameter(session, editability, "n1", L_SPEC);
    addBlockParameter(session, editability, "n1", { ...L_SPEC, name: "W", axis: "y", splitAt: { x: 100, y: 100 }, base: 100, min: 50, max: 500 });
    setInsertParameters(session, editability, "n1", { L: 2000, W: 200 });
    expect(parameterUsage(session.document, getBlock(session.document, "BAR")!)).toEqual({ inserts: 1, customized: { L: 1, W: 1 } });
    const first = removeBlockParameter(session, editability, "n1", "L");
    expect(first.message).toContain("1 個は、作図した長さの形に戻りました");
    expect(insertAt(session).parameters).toEqual({ W: 200 });
    const last = removeBlockParameter(session, editability, "n1", "W");
    expect(last.message).toContain("ふつうのブロックに戻りました");
    expect(getBlock(session.document, "BAR")!.parametric).toBeUndefined();
    expect(insertAt(session).parameters).toBeUndefined();
    expect(removeBlockParameter(session, editability, "n1", "W").ok).toBe(false);
    // 1回の取り消しで、直前に戻る
    session.undo();
    expect(insertAt(session).parameters).toEqual({ W: 200 });
  });

  it("the project file keeps a parameter added this way", () => {
    const { session, editability } = setupBar();
    addBlockParameter(session, editability, "n1", L_SPEC);
    setInsertParameters(session, editability, "n1", { L: 2500 });
    const content = { document: session.document, styles: { text: normalizeTextStyleTable(undefined), dimension: normalizeDimensionStyleTable(undefined) }, source: null, savedAt: "" };
    const back = parseProject(JSON.parse(JSON.stringify(projectToJson(content)))).document;
    expect((back.entities[0] as CadInsert).parameters).toEqual({ L: 2500 });
    expect(getBlock(back, "BAR")!.parametric!.parameters[0].split).toBe(500);
  });
});

describe("a value stored equal to the drawn size does not count as customized", () => {
  it("lets a parameter be added and a base point be set (the shape is not stretched)", () => {
    const { session, editability } = setupBar();
    addBlockParameter(session, editability, "n1", L_SPEC);
    // 作図した長さと同じ値を、ファイルから読んだ形(参照に書いてある)にする
    const stored = { ...insertAt(session), parameters: { L: 1000 } } as CadInsert;
    expect(isStretched(stored)).toBe(false);
    expect(isStretched({ ...stored, parameters: { L: 1001 } })).toBe(true);
    expect(isStretched(barInsert("x", BAR))).toBe(false);
    expect(sameRules(undefined, {})).toBe(true);
    expect(sameRules({ a: { x: "auto" } }, undefined)).toBe(true);
    expect(sameRules({ a: { x: "fixed" } }, { a: { x: "fixed", y: "auto" } })).toBe(true);
    expect(sameRules({ a: { x: "fixed" } }, { a: { x: "start" } })).toBe(false);
  });
});

describe("BPOINT on a customized reference, and the rules saved by BEDIT", () => {
  it("refuses a base point on a reference whose size was changed (the clicked point is on the stretched shape)", () => {
    const { session, editability } = setupBar();
    addBlockParameter(session, editability, "n1", L_SPEC);
    setInsertParameters(session, editability, "n1", { L: 2000 });
    expect(addBasePoint(session, editability, "n1", "Outlet", { x: 2100, y: 100 }, false).message).toContain("寸法を変えてあります");
    setInsertParameters(session, editability, "n1", { L: 1000 });
    expect(addBasePoint(session, editability, "n1", "Outlet", { x: 1100, y: 100 }, false).ok).toBe(true);
  });

  it("replaces the part rules with the working copy on save; an empty copy removes the rules; rules of removed parts go away", () => {
    const { session, editability } = setupBar();
    addBlockParameter(session, editability, "n1", L_SPEC);
    const block = getBlock(session.document, "BAR")!;
    expect(redefineBlockContents(session, "BAR", block.entities, { b: { x: "fixed" }, a: { x: "auto" } }).ok).toBe(true);
    expect(getBlock(session.document, "BAR")!.parametric!.rules).toEqual({ b: { x: "fixed" } });
    // きまりだけを変えた保存でも、変更として扱う(図形は同じ)。意味として同じきまり("auto"・空)は、変更なし
    const again = getBlock(session.document, "BAR")!;
    expect(redefineBlockContents(session, "BAR", again.entities).ok).toBe(false);
    expect(redefineBlockContents(session, "BAR", again.entities, { b: { x: "fixed" }, a: { x: "auto" } }).message).toContain("変更がありません");
    expect(redefineBlockContents(session, "BAR", again.entities, {}).ok).toBe(true);
    expect(getBlock(session.document, "BAR")!.parametric!.rules).toBeUndefined();
    // 図形を消すと、その図形のきまりも外れる
    redefineBlockContents(session, "BAR", again.entities, { b: { x: "fixed" } });
    const kept = getBlock(session.document, "BAR")!;
    expect(redefineBlockContents(session, "BAR", [kept.entities[0]], { b: { x: "fixed" } }).ok).toBe(true);
    expect(getBlock(session.document, "BAR")!.parametric!.rules).toBeUndefined();
  });
});
