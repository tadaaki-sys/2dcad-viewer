// プロジェクトファイルのテスト用の図面(本番のコードからは読み込まない)。すべての種類の図形・ブロック(入れ子・属性・名前付きの基準点・分類)・
// 寸法の関連付け(切れた参照を含む)・元データとの対応・ByLayer の印・図形ごとの線種尺度・グループ・レイヤーの設定を含む。
import { createDocument } from "../model/document";
import type { CadDocument } from "../model/document";
import { defaultDimensionStyleTable } from "../dimension/dimensionStyle";
import { defaultTextStyleTable } from "../text/textStyle";
import type { CadBlock, CadEntity, CadLayer } from "../../types/cad";
import type { ProjectContent } from "./projectFormat";

const dash = { key: "DASHED@2", name: "DASHED", pattern: [12.7, 6.35] };

export const RICH_LAYERS: CadLayer[] = [
  { name: "0", color: "#ffffff", visible: true },
  { name: "MACHINE", color: "#00ff00", visible: false, lineType: "DASHED", lineWeight: 50, locked: true },
  { name: "設備", color: "#ff0000", visible: true },
];

export function richDocument(): CadDocument {
  const inner: CadBlock = {
    name: "Motor",
    basePoint: { x: 0, y: 0 },
    entities: [{ id: "c", type: "CIRCLE", layer: "0", color: "#ffffff", center: { x: 0, y: 0 }, radius: 5, byLayer: 7 }],
  };
  const outer: CadBlock = {
    name: "Conv",
    category: "コンベヤ",
    basePoint: { x: 1, y: 2 },
    basePoints: [{ name: "Inlet", point: { x: 0, y: 0 } }],
    entities: [
      { id: "l", type: "LINE", layer: "0", color: "#ffffff", start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, sourceRecord: { id: "e9", matrix: [1, 0, 0, 1, 5, 0] } },
      { id: "m", type: "INSERT", layer: "0", color: "#ffffff", block: inner, position: { x: 50, y: 0 }, rotation: 0, scale: 1 },
      {
        id: "t",
        type: "TEXT",
        layer: "0",
        color: "#ffffff",
        position: { x: 0, y: 10 },
        text: "MODEL",
        height: 2.5,
        rotation: 0,
        horizontalAlign: "left",
        verticalAlign: "baseline",
        attribute: { prompt: "型式", defaultValue: "CV", invisible: true },
      },
    ],
  };
  const entities: CadEntity[] = [
    { id: "e0", type: "LINE", layer: "0", color: "#ffffff", start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, lineDash: dash, lineWeight: 35, lineTypeScale: 2, byLayer: 1 },
    { id: "e1", type: "LWPOLYLINE", layer: "MACHINE", color: "#00ff00", vertices: [{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 0 }], closed: true, sourceRecord: { id: "e1", matrix: [0, 1, -1, 0, 3, 4], reshaped: true } },
    { id: "e2", type: "CIRCLE", layer: "0", color: "#ffffff", center: { x: 1, y: 1 }, radius: 3 },
    { id: "e3", type: "ARC", layer: "0", color: "#ffffff", center: { x: 0, y: 0 }, radius: 4, startAngle: 0.1, endAngle: 3 },
    { id: "e4", type: "ELLIPSE", layer: "0", color: "#ffffff", center: { x: 0, y: 0 }, majorRadius: 8, minorRadius: 3, rotation: 0.5, startParam: 0, endParam: Math.PI * 2 },
    { id: "e5", type: "SPLINE", layer: "0", color: "#ffffff", points: [{ x: 0, y: 0 }, { x: 1, y: 2 }], closed: false },
    { id: "e6", type: "POINT", layer: "0", color: "#ffffff", position: { x: 2, y: 2 } },
    { id: "n0", type: "TEXT", layer: "設備", color: "#ff0000", position: { x: 0, y: 0 }, text: "1行目\n2行目", height: 5, rotation: 0.2, horizontalAlign: "center", verticalAlign: "middle", widthFactor: 0.8, fontFamily: "MS ゴシック", italic: true, boxWidth: 40, isMText: true, styleName: "Standard" },
    {
      id: "n1",
      type: "DIMENSION",
      layer: "0",
      color: "#ffffff",
      kind: "aligned",
      p1: { x: 0, y: 0 },
      p2: { x: 10, y: 0 },
      position: { x: 5, y: 5 },
      values: { textHeight: 2.5, arrowSize: 2.5, decimals: 1, angleDecimals: 0, unit: "mm", showUnit: false, extensionOffset: 0.6 },
      styleName: "Standard",
      refs: [
        { slot: "p1", id: "e0", anchor: { kind: "start" } },
        { slot: "p2", id: "e1", anchor: { kind: "vertex", index: 2 }, broken: true },
      ],
    },
    { id: "n2", type: "DIMENSION", layer: "0", color: "#ffffff", kind: "angular", p1: { x: 0, y: 0 }, p2: { x: 1, y: 0 }, p3: { x: 0, y: 1 }, position: { x: 2, y: 2 }, rotation: 0, values: { textHeight: 2.5, arrowSize: 2.5, decimals: 0, angleDecimals: 1, unit: "m", showUnit: true, extensionOffset: 0 } },
    { id: "n3", type: "INSERT", layer: "設備", color: "#ff0000", block: outer, position: { x: 100, y: 50 }, rotation: Math.PI / 2, scale: 2, mirrored: true, attributes: { MODEL: "BC-1" } },
    { id: "n4", type: "INSERT", layer: "0", color: "#ffffff", block: inner, position: { x: 0, y: 0 }, rotation: 0, scale: 0.5 },
  ];
  const document = createDocument({
    layers: RICH_LAYERS,
    entities,
    lineTypes: [{ name: "MYLINE", elements: [5, -2, 0, -2] }],
    ltScale: 2,
    groups: [
      { name: "*A1", ids: ["e2", "e3"] },
      { name: "コンベヤ1", ids: ["n3"] },
    ],
    blocks: [outer, inner],
    pointStyle: { mode: 3, size: 5 },
    importStats: { totalEntityCount: 9, supportedEntityCount: 7, unsupportedEntityCount: 2, unsupportedBreakdown: { HATCH: 2 } },
  });
  return { ...document, nextNewId: 5 };
}

export function richContent(): ProjectContent {
  return {
    document: richDocument(),
    styles: { text: defaultTextStyleTable(), dimension: defaultDimensionStyleTable() },
    source: { fileName: "factory.dxf", byteLength: 4, fingerprint: "3:0123abcd", fromDwg: false },
    savedAt: "2026-12-08T09:00:00.000Z",
  };
}
