// ブロックの参照(Phase 20)の形: 変換・中身の展開・レイヤー "0" の受け継ぎ・範囲・選択・スナップ・変換・ストレッチ・グリップ・トリムの境界
import { describe, expect, it } from "vitest";
import type { CadBlock, CadEntity, CadInsert, Point2D } from "../../types/cad";
import { BYLAYER_ALL, BYLAYER_COLOR } from "../style/byLayer";
import {
  anchoredPosition,
  blockLeafCount,
  blockUses,
  definitionPoint,
  expandInsert,
  flattenEntities,
  flattenInsert,
  flattenVisibleEntities,
  insertMatrix,
  insertNamedPoints,
  insertPoint,
  leafCountOf,
  MAX_BLOCK_LEAVES,
  visibleLeaves,
} from "./blockGeometry";
import { computeAllEntityBounds, unionOfEntityBounds } from "../spatial/entityBounds";
import { buildSpatialIndex } from "../spatial/SpatialIndex";
import { findEntitiesInBox, findEntitiesNearPoint } from "../selection/Selection";
import { findSnapPoint } from "../snap/SnapEngine";
import { reflectionMatrix, rotationMatrix, scaleMatrix, transformEntityGeometry, translationMatrix } from "../geometry/transform";
import { stretchEntityGeometry } from "../geometry/stretch";
import { applyGrip, gripsOf } from "../grip/grips";
import { edgePrimitivesOf } from "../geometry/trim";
import { getEntityPoints } from "../geometry/entityGeometry";
import { geometryFieldsOf, geometryValueOf, withGeometryValue } from "../geometry/propertyGeometry";
import { findBasePoint, uniqueBlockName, validateBasePointName, validateBlockCategory, validateBlockName, validateInsertScale } from "./blockRules";

const pt = (x: number, y: number): Point2D => ({ x, y });
const line = (id: string, a: Point2D, b: Point2D, layer = "W", extra: Partial<CadEntity> = {}): CadEntity => ({ id, type: "LINE", layer, color: "#ff0000", start: a, end: b, ...extra }) as CadEntity;
/** 基準点 (10, 0) の、L 字の2本の線のブロック */
const BLOCK: CadBlock = { name: "L", basePoint: pt(10, 0), entities: [line("a", pt(10, 0), pt(20, 0)), line("b", pt(10, 0), pt(10, 5))] };
const insert = (overrides: Partial<CadInsert> = {}): CadInsert => ({ id: "n1", type: "INSERT", layer: "P", color: "#00ff00", block: BLOCK, position: pt(100, 100), rotation: 0, scale: 1, ...overrides });
const close = (a: Point2D, b: Point2D) => {
  expect(a.x).toBeCloseTo(b.x, 9);
  expect(a.y).toBeCloseTo(b.y, 9);
};
const endsOf = (entity: CadEntity): [Point2D, Point2D] => {
  if (entity.type !== "LINE") throw new Error("not a line");
  return [entity.start, entity.end];
};

describe("insertMatrix / expandInsert", () => {
  it("puts the base point at the insertion point, then scales, rotates and mirrors about it", () => {
    close(insertPoint(insert(), BLOCK.basePoint), pt(100, 100));
    close(insertPoint(insert(), pt(20, 0)), pt(110, 100));
    close(insertPoint(insert({ scale: 2 }), pt(20, 0)), pt(120, 100));
    close(insertPoint(insert({ rotation: Math.PI / 2 }), pt(20, 0)), pt(100, 110));
    // 鏡像: 定義の X 軸に対して反転(Y が反転)。回転は、そのあと
    close(insertPoint(insert({ mirrored: true }), pt(10, 5)), pt(100, 95));
    close(insertPoint(insert({ mirrored: true, rotation: Math.PI / 2 }), pt(10, 5)), pt(105, 100));
    expect(insertMatrix(insert()).every(Number.isFinite)).toBe(true);
  });

  it("expands the contents to drawing coordinates with ids '<insert>/<child>'; the result is cached per insert object", () => {
    const placed = insert();
    const children = expandInsert(placed);
    expect(children.map((c) => c.id)).toEqual(["n1/a", "n1/b"]);
    expect(endsOf(children[0])).toEqual([pt(100, 100), pt(110, 100)]);
    expect(expandInsert(placed)).toBe(children);
    expect(expandInsert({ ...placed })).not.toBe(children);
  });

  it("layer '0' contents take the insert's layer, and their ByLayer properties take the insert's values (marks kept only if the insert is ByLayer too)", () => {
    const block: CadBlock = { name: "Z", basePoint: pt(0, 0), entities: [line("a", pt(0, 0), pt(1, 0), "0", { byLayer: BYLAYER_ALL, color: "#ffffff" }), line("b", pt(0, 0), pt(0, 1), "0", { color: "#123456" }), line("c", pt(0, 0), pt(1, 1), "W", { byLayer: BYLAYER_ALL })] };
    const own = expandInsert(insert({ block, color: "#00ff00" }));
    expect(own[0]).toMatchObject({ layer: "P", color: "#00ff00" });
    // 参照が自分で色を指定している(印なし)ので、受け継いだ色は、印を外す(分解しても、ByLayer の規則と食い違わない)
    expect(own[0].byLayer).toBeUndefined();
    expect(own[1]).toMatchObject({ layer: "P", color: "#123456" });
    expect(own[2]).toMatchObject({ layer: "W", color: "#ff0000", byLayer: BYLAYER_ALL });
    const byLayer = expandInsert(insert({ block, color: "#00ff00", byLayer: BYLAYER_COLOR } as Partial<CadInsert>));
    expect(byLayer[0].byLayer).toBe(BYLAYER_COLOR);
  });

  it("nested blocks are flattened through every level; blockUses finds a block anywhere inside", () => {
    const outer: CadBlock = { name: "OUTER", basePoint: pt(0, 0), entities: [insert({ id: "i", position: pt(0, 0) }), line("c", pt(0, 0), pt(0, -3))] };
    const placed = insert({ id: "n9", block: outer, position: pt(50, 0) });
    const leaves = flattenInsert(placed);
    expect(leaves.map((l) => l.id)).toEqual(["n9/i/a", "n9/i/b", "n9/c"]);
    expect(endsOf(leaves[0])).toEqual([pt(50, 0), pt(60, 0)]);
    expect(blockUses(outer.entities, "l")).toBe(true);
    expect(blockUses(outer.entities, "OTHER")).toBe(false);
    expect(flattenEntities([line("x", pt(0, 0), pt(1, 1))]).length).toBe(1);
    expect(flattenEntities([placed, line("x", pt(0, 0), pt(1, 1))]).map((e) => e.id)).toEqual(["n9/i/a", "n9/i/b", "n9/c", "x"]);
  });
});

describe("names and values", () => {
  it("block names: trimmed, no forbidden characters, no leading *, unique ignoring case (except the name being renamed); copies get name_1, name_2 …", () => {
    const blocks = [{ name: "Conveyor" }, { name: "Conveyor_1" }];
    expect(validateBlockName("  Motor ", blocks)).toEqual({ ok: true, value: "Motor" });
    for (const bad of ["", "a<b", "a:b", "a=b", "*U", "conveyor", "x".repeat(256), "a\tb"]) expect(validateBlockName(bad, blocks).ok, bad).toBe(false);
    expect(validateBlockName("CONVEYOR", blocks, "Conveyor").ok).toBe(true);
    expect(uniqueBlockName("Conveyor", new Set(["CONVEYOR", "CONVEYOR_1"]))).toBe("Conveyor_2");
    expect(validateBlockCategory("  ").ok && validateBlockCategory("  ")).toEqual({ ok: true, value: null });
    expect(validateBlockCategory("x".repeat(256)).ok).toBe(false);
    expect(validateInsertScale(1e-7).ok).toBe(false);
    expect(validateInsertScale(1e7).ok).toBe(false);
    expect(validateInsertScale(2)).toEqual({ ok: true, value: 2 });
  });
});

describe("bounds, selection and snapping", () => {
  const placed = insert();
  it("the bounds are the union of the contents; an empty block is the insertion point", () => {
    expect([...computeAllEntityBounds([placed])]).toEqual([100, 100, 110, 105]);
    expect([...computeAllEntityBounds([insert({ block: { name: "E", basePoint: pt(0, 0), entities: [] } })])]).toEqual([100, 100, 100, 100]);
  });

  it("clicking near any content selects the insert itself; window needs all contents inside, crossing touches any", () => {
    const visible = new Set(["P", "W"]);
    expect(findEntitiesNearPoint([placed], visible, pt(105, 100.5), 1)[0]).toBe(placed);
    expect(findEntitiesNearPoint([placed], visible, pt(105, 103), 1)).toEqual([]);
    expect(findEntitiesNearPoint([placed], new Set(["W"]), pt(105, 100.5), 1)).toEqual([]);
    expect(findEntitiesInBox([placed], visible, { min: pt(99, 99), max: pt(111, 106) }, "window")).toEqual([placed]);
    expect(findEntitiesInBox([placed], visible, { min: pt(99, 99), max: pt(105, 106) }, "window")).toEqual([]);
    expect(findEntitiesInBox([placed], visible, { min: pt(104, 99), max: pt(106, 101) }, "crossing")).toEqual([placed]);
    expect(getEntityPoints(placed).length).toBe(4);
  });

  it("snaps to the endpoints and midpoints of the contents, and to the insertion point (insertion snap)", () => {
    const visible = new Set(["P", "W"]);
    expect(findSnapPoint([placed], visible, pt(110.2, 100.1), 1)).toEqual({ point: pt(110, 100), type: "endpoint" });
    expect(findSnapPoint([placed], visible, pt(105, 100.2), 1, null, { enabledTypes: new Set(["midpoint"]) })).toEqual({ point: pt(105, 100), type: "midpoint" });
    expect(findSnapPoint([placed], visible, pt(100.3, 100.2), 1, null, { enabledTypes: new Set(["insertion"]) })).toEqual({ point: pt(100, 100), type: "insertion" });
    // 挿入基点を切ると、挿入点には(端点でも中点でもないとき)吸着しない
    const lonely = insert({ block: { name: "C", basePoint: pt(0, 0), entities: [{ id: "c", type: "CIRCLE", layer: "W", color: "#fff", center: pt(0, 0), radius: 5 }] } });
    expect(findSnapPoint([lonely], visible, pt(100.2, 100.2), 1, null, { enabledTypes: new Set(["endpoint", "midpoint"]) })).toBeNull();
    expect(findSnapPoint([lonely], visible, pt(100.2, 100.2), 1, null, { enabledTypes: new Set(["center"]) })?.point).toEqual(pt(100, 100));
    // 空間索引があるとき(画面の通常の場合)も、参照の中の円の中心に吸着する
    const both = [lonely, line("far", pt(1000, 1000), pt(1010, 1000))];
    const entityBounds = computeAllEntityBounds(both);
    const index = buildSpatialIndex({ entityBounds, bounds: unionOfEntityBounds(entityBounds) });
    expect(findSnapPoint(both, visible, pt(100.2, 100.2), 1, index, { enabledTypes: new Set(["center"]) })?.point).toEqual(pt(100, 100));
  });

  it("the bounds include the insertion point, so the insertion snap finds a block whose contents are far from its base point (with a spatial index)", () => {
    const far = insert({ block: { name: "F", basePoint: pt(0, 0), entities: [line("f", pt(500, 500), pt(510, 500))] } });
    expect([...computeAllEntityBounds([far])]).toEqual([100, 100, 610, 600]);
    const both = [far, line("other", pt(2000, 2000), pt(2010, 2000))];
    const entityBounds = computeAllEntityBounds(both);
    const index = buildSpatialIndex({ entityBounds, bounds: unionOfEntityBounds(entityBounds) });
    expect(findSnapPoint(both, new Set(["P", "W"]), pt(100.2, 100.2), 1, index, { enabledTypes: new Set(["insertion"]) })).toEqual({ point: pt(100, 100), type: "insertion" });
  });

  it("an empty block can be picked and crossing-selected at its insertion point", () => {
    const empty = insert({ block: { name: "E", basePoint: pt(0, 0), entities: [] } });
    const visible = new Set(["P"]);
    expect(findEntitiesNearPoint([empty], visible, pt(100.3, 100), 1)).toEqual([empty]);
    expect(findEntitiesNearPoint([empty], visible, pt(103, 100), 1)).toEqual([]);
    expect(findEntitiesInBox([empty], visible, { min: pt(99, 99), max: pt(101, 101) }, "crossing")).toEqual([empty]);
    expect(findEntitiesInBox([empty], visible, { min: pt(101, 99), max: pt(102, 101) }, "crossing")).toEqual([]);
  });

  it("an insert on a hidden layer hides all its contents (even on visible layers), nested inserts too: nothing to snap to, nothing drawn", () => {
    // 中身は、表示中のレイヤー W の線。参照(P)を非表示にすると、中身ごと消える
    const onlyW = new Set(["W"]);
    expect(visibleLeaves(placed, onlyW)).toEqual([]);
    expect(visibleLeaves(placed, new Set(["P", "W"])).length).toBe(2);
    expect(findSnapPoint([placed], onlyW, pt(110.2, 100.1), 1)).toBeNull();
    expect(flattenVisibleEntities([placed, line("x", pt(0, 0), pt(1, 1))], onlyW).map((e) => e.id)).toEqual(["x"]);
    // 入れ子: 外側は表示中、内側の参照のレイヤー H が非表示なら、内側の中身(W)は除き、外側の自分の線(W)は残す
    const inner = insert({ id: "i", layer: "H", position: pt(0, 0) });
    const outer: CadBlock = { name: "OUT", basePoint: pt(0, 0), entities: [inner, line("c", pt(0, 0), pt(0, -3))] };
    const placedOuter = insert({ id: "n9", block: outer, position: pt(50, 0) });
    expect(visibleLeaves(placedOuter, new Set(["P", "W"])).map((e) => e.id)).toEqual(["n9/c"]);
    expect(visibleLeaves(placedOuter, new Set(["P", "W", "H"])).map((e) => e.id)).toEqual(["n9/i/a", "n9/i/b", "n9/c"]);
  });
});

describe("nesting limits", () => {
  /** 各段が、ひとつ内側の定義を2回参照する、depth 段の入れ子(展開すると 2^depth 本の線) */
  const doubling = (depth: number): CadBlock => {
    let block: CadBlock = { name: "B0", basePoint: pt(0, 0), entities: [line("a", pt(0, 0), pt(1, 0))] };
    for (let k = 1; k <= depth; k++) {
      const child = block;
      block = { name: `B${k}`, basePoint: pt(0, 0), entities: [insert({ id: "x", block: child, position: pt(0, 0) }), insert({ id: "y", block: child, position: pt(0, 1) })] };
    }
    return block;
  };

  it("counts the expanded figures without expanding (shared nested definitions are counted once per definition)", () => {
    const deep = doubling(40);
    expect(blockLeafCount(deep)).toBe(2 ** 40);
    expect(leafCountOf([insert({ block: deep }), line("z", pt(0, 0), pt(1, 1))])).toBe(2 ** 40 + 1);
    expect(blockLeafCount(BLOCK)).toBe(2);
    expect(MAX_BLOCK_LEAVES).toBeLessThan(2 ** 40);
  });

  it("blockUses visits a shared nested definition only once (a 40-level doubling finishes at once)", () => {
    const deep = doubling(40);
    const started = performance.now();
    expect(blockUses(deep.entities, "B0")).toBe(true);
    expect(blockUses(deep.entities, "NONE")).toBe(false);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("transforming, stretching and grips", () => {
  const placed = insert({ rotation: 0.3, scale: 1.5 });
  const leafEnds = (entity: CadInsert) => flattenInsert(entity).map(endsOf);
  const sameShape = (a: Array<[Point2D, Point2D]>, b: Array<[Point2D, Point2D]>) => a.forEach(([p, q], i) => (close(p, b[i][0]), close(q, b[i][1])));

  for (const [label, matrix] of [
    ["move", translationMatrix(7, -3)],
    ["rotate", rotationMatrix(pt(20, 30), 1.1)],
    ["scale", scaleMatrix(pt(5, 5), 2.5)],
    ["mirror", reflectionMatrix(pt(0, 0), pt(1, 2))!],
  ] as const) {
    it(`${label}: transforming the insert gives the same contents as transforming each content`, () => {
      const moved = transformEntityGeometry(placed, matrix) as CadInsert;
      expect(moved.type).toBe("INSERT");
      const expected = flattenInsert(placed).map((leaf) => endsOf(transformEntityGeometry(leaf, matrix)));
      sameShape(leafEnds(moved), expected);
    });
  }

  it("mirroring twice clears the mirror mark", () => {
    const axis = reflectionMatrix(pt(0, 0), pt(0, 1))!;
    const once = transformEntityGeometry(placed, axis) as CadInsert;
    expect(once.mirrored).toBe(true);
    const twice = transformEntityGeometry(once, axis) as CadInsert;
    expect("mirrored" in twice).toBe(false);
  });

  it("STRETCH moves the insert only when its insertion point is in the window", () => {
    expect(stretchEntityGeometry(placed, { min: pt(99, 99), max: pt(101, 101) }, 5, 0).kind).toBe("moved");
    expect(stretchEntityGeometry(placed, { min: pt(103, 99), max: pt(120, 120) }, 5, 0).kind).toBe("unchanged");
  });

  it("one grip at the insertion point moves the whole insert", () => {
    expect(gripsOf(placed)).toEqual([{ index: 0, kind: "move", point: pt(100, 100) }]);
    const moved = applyGrip(placed, 0, pt(0, 0));
    expect(moved.ok && (moved.entity as CadInsert).position).toEqual(pt(0, 0));
  });

  it("the property editor edits the insertion point, rotation (degrees) and scale (validated)", () => {
    expect(geometryFieldsOf(placed)).toEqual(["positionX", "positionY", "rotation", "scale"]);
    expect(geometryValueOf(placed, "scale")).toBe(1.5);
    expect(geometryValueOf(placed, "rotation")).toBeCloseTo((0.3 * 180) / Math.PI, 12);
    const scaled = withGeometryValue(placed, "scale", 3);
    expect(scaled.ok && (scaled.entity as CadInsert).scale).toBe(3);
    expect(withGeometryValue(placed, "scale", 0).ok).toBe(false);
    expect(withGeometryValue(placed, "scale", -1).ok).toBe(false);
    const turned = withGeometryValue(placed, "rotation", 90);
    expect(turned.ok && (turned.entity as CadInsert).rotation).toBeCloseTo(Math.PI / 2, 12);
    const moved = withGeometryValue(placed, "positionY", 7);
    expect(moved.ok && (moved.entity as CadInsert).position).toEqual(pt(100, 7));
  });

  it("the contents work as TRIM / EXTEND boundaries (lines as segments, circles exactly)", () => {
    const withCircle = insert({ block: { name: "C", basePoint: pt(0, 0), entities: [BLOCK.entities[0], { id: "c", type: "CIRCLE", layer: "W", color: "#fff", center: pt(0, 0), radius: 5 }] } });
    const edges = edgePrimitivesOf(withCircle);
    expect(edges.map((e) => e.kind)).toEqual(["segment", "circle"]);
    expect(edges[1]).toMatchObject({ kind: "circle", center: pt(100, 100), radius: 5 });
  });
});

describe("named base points (Phase 20b)", () => {
  const NAMED: CadBlock = { ...BLOCK, basePoints: [{ name: "Inlet", point: pt(10, 0) }, { name: "Outlet", point: pt(20, 0) }, { name: "Far", point: pt(10, 500) }] };
  const named = (overrides: Partial<CadInsert> = {}): CadInsert => insert({ block: NAMED, ...overrides });

  it("insertNamedPoints maps each named point like the contents (scale, rotation, mirror); definitionPoint is its inverse", () => {
    const placed = named({ scale: 2, rotation: Math.PI / 2, mirrored: true });
    const points = insertNamedPoints(placed);
    expect(points.map((p) => p.name)).toEqual(["Inlet", "Outlet", "Far"]);
    close(points[1].point, insertPoint(placed, pt(20, 0)));
    close(points[1].point, pt(100, 120));
    for (const { name, point } of points) close(definitionPoint(placed, point)!, NAMED.basePoints!.find((p) => p.name === name)!.point);
    expect(insertNamedPoints(insert())).toEqual([]);
  });

  it("anchoredPosition puts the chosen named point at the picked point, scaling and rotating about it", () => {
    const picked = pt(500, 500);
    for (const [scale, rotation] of [[1, 0], [2, 0], [1, Math.PI / 3], [0.5, -2]] as const) {
      const position = anchoredPosition(NAMED.basePoint, pt(20, 0), picked, scale, rotation);
      close(insertPoint(named({ position, scale, rotation }), pt(20, 0)), picked);
    }
  });

  it("the insertion snap offers the named points with their names (a named point on the insertion point wins); the bounds include far named points", () => {
    const placed = named();
    const snap = findSnapPoint([placed], new Set(["P", "W"]), pt(111, 101), 3, null, { enabledTypes: new Set(["insertion"]) });
    expect(snap).toEqual({ point: pt(110, 100), type: "insertion", label: "Outlet" });
    // 挿入点と同じ位置の Inlet は、名前付きの点が選ばれる
    expect(findSnapPoint([placed], new Set(["P", "W"]), pt(100, 100), 3, null, { enabledTypes: new Set(["insertion"]) })?.label).toBe("Inlet");
    const bounds = computeAllEntityBounds([placed]);
    expect(bounds[3]).toBe(600);
    // 中身から離れた点でも、空間索引で参照が見つかる
    const index = buildSpatialIndex({ entityBounds: bounds, bounds: unionOfEntityBounds(bounds) });
    expect(findSnapPoint([placed], new Set(["P", "W"]), pt(100, 599), 3, index, { enabledTypes: new Set(["insertion"]) })?.label).toBe("Far");
  });

  it("base point names: trimmed, not empty, no control characters, unique ignoring case (except the one being renamed); findBasePoint ignores case", () => {
    expect(validateBasePointName("  Inlet ", [])).toEqual({ ok: true, value: "Inlet" });
    expect(validateBasePointName("", []).ok).toBe(false);
    expect(validateBasePointName("a\u0001", []).ok).toBe(false);
    expect(validateBasePointName("x".repeat(65), []).ok).toBe(false);
    expect(validateBasePointName("inlet", NAMED.basePoints!).ok).toBe(false);
    expect(validateBasePointName("inlet", NAMED.basePoints!, "Inlet").ok).toBe(true);
    expect(findBasePoint(NAMED, " outlet ")?.name).toBe("Outlet");
    expect(findBasePoint(BLOCK, "Inlet")).toBeUndefined();
  });
});
