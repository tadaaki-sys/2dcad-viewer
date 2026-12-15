// 内蔵の標準コンベヤ(上面。Phase 27。要件 42): パラメトリックなブロック(L = 長さ、W = 幅)。
// 定義の座標: 基準点(0,0)は尾端(テール側)の中心線。長さは +X 方向(0〜3000)、幅は中心線から上下に半分ずつ(±300)。
//
//   部品                 L(X)のきまり             W(Y)のきまり
//   左右のフレーム        自動(伸縮線をまたぐ → 伸びる)  自動(片側 → 幅の半分だけ外へ)
//   ベルト                自動(伸びる)               自動(上下に伸びる)
//   尾端・頭端のプーリー    自動(尾端は固定・頭端は動く)  自動(上下に伸びる)
//   モーター(駆動側)     自動(頭端と動く。大きさは変えない) 自動(フレームと一緒に外へ)
//   脚(3 組)            両端は自動、中央は比例で置き直す   自動
//   センサー              終端と一緒(頭端からの距離を保つ)  自動
//   流れの矢印・文字・属性  比例(中央に置き直す)        動かさない(中心線の近く)
// 属性 TYPE・L・W(L・W はパラメータを変えると、自動で値が変わる)。名前付きの基準点 TAIL・HEAD(HEAD は長さに合わせて動く)。
import type { CadBlock, CadEntity, CadParametricPartRule, CadText, Point2D } from "../../types/cad";
import { BYLAYER_COLOR } from "../style/byLayer";

export const STANDARD_CONVEYOR_NAME = "コンベヤ_標準";
export const STANDARD_CONVEYOR_CATEGORY = "コンベヤ";
export const STANDARD_CONVEYOR_LENGTH = 3000;
export const STANDARD_CONVEYOR_WIDTH = 600;

const COLOR = "#ffffff";
const HALF = STANDARD_CONVEYOR_WIDTH / 2;
const L = STANDARD_CONVEYOR_LENGTH;

/** 内蔵の標準コンベヤ(上面)の定義 */
export function createStandardConveyor(): CadBlock {
  const entities: CadEntity[] = [];
  const rules: Record<string, CadParametricPartRule> = {};
  let id = 0;
  const add = (entity: Omit<CadEntity, "id" | "layer" | "color">, rule?: CadParametricPartRule): string => {
    const key = `cv${++id}`;
    entities.push({ ...entity, id: key, layer: "0", color: COLOR, byLayer: BYLAYER_COLOR } as CadEntity);
    if (rule !== undefined) rules[key] = rule;
    return key;
  };
  const box = (x0: number, y0: number, x1: number, y1: number, rule?: CadParametricPartRule) =>
    add({ type: "LWPOLYLINE", vertices: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], closed: true } as Omit<CadEntity, "id" | "layer" | "color">, rule);
  const polyline = (points: Point2D[], rule?: CadParametricPartRule) => add({ type: "LWPOLYLINE", vertices: points, closed: false } as Omit<CadEntity, "id" | "layer" | "color">, rule);
  const text = (x: number, y: number, value: string, height: number, horizontalAlign: CadText["horizontalAlign"], rule: CadParametricPartRule, attribute?: CadText["attribute"]) =>
    add({ type: "TEXT", position: { x, y }, text: value, height, rotation: 0, horizontalAlign, verticalAlign: "middle", ...(attribute === undefined ? {} : { attribute }) } as Omit<CadEntity, "id" | "layer" | "color">, rule);

  // フレーム(左右のレール)
  box(0, HALF - 40, L, HALF);
  box(0, -HALF, L, -HALF + 40);
  // ベルト
  box(60, -HALF + 50, L - 60, HALF - 50);
  // 尾端・頭端のプーリー(端部ユニット)
  box(20, -HALF + 45, 120, HALF - 45);
  box(L - 120, -HALF + 45, L - 20, HALF - 45);
  // モーター(駆動側。フレームの外)
  box(L - 130, HALF, L - 10, HALF + 170);
  text(L - 70, HALF + 85, "M", 60, "center", {});
  // 脚(両端は自動、中央は比例で置き直す)
  for (const x of [250, L / 2, L - 250]) {
    const rule: CadParametricPartRule | undefined = x === L / 2 ? { x: "proportional" } : undefined;
    box(x - 30, HALF - 50, x + 30, HALF + 10, rule);
    box(x - 30, -HALF - 10, x + 30, -HALF + 50, rule);
  }
  // センサー(頭端からの距離を保つ)
  add({ type: "CIRCLE", center: { x: L - 400, y: -HALF - 40 }, radius: 20 } as Omit<CadEntity, "id" | "layer" | "color">, { x: "end" });
  text(L - 400, -HALF - 100, "S", 40, "center", { x: "end" });
  // 流れの矢印(中央に置き直す。大きさは変えない)
  polyline([{ x: L / 2 - 200, y: 0 }, { x: L / 2 + 200, y: 0 }], { x: "proportional", y: "fixed" });
  polyline([{ x: L / 2 + 140, y: 40 }, { x: L / 2 + 200, y: 0 }, { x: L / 2 + 140, y: -40 }], { x: "proportional", y: "fixed" });
  // 種類と寸法(属性。L・W はパラメータに合わせて自動で変わる)
  const center: CadParametricPartRule = { x: "proportional", y: "fixed" };
  text(L / 2, 100, "TYPE", 50, "center", center, { prompt: "種類", defaultValue: "ベルトコンベヤ" });
  text(L / 2 - 10, -80, "L =", 40, "right", center);
  text(L / 2 + 10, -80, "L", 40, "left", center, { prompt: "長さ", defaultValue: String(L) });
  text(L / 2 - 10, -150, "W =", 40, "right", center);
  text(L / 2 + 10, -150, "W", 40, "left", center, { prompt: "幅", defaultValue: String(STANDARD_CONVEYOR_WIDTH) });

  return {
    name: STANDARD_CONVEYOR_NAME,
    category: STANDARD_CONVEYOR_CATEGORY,
    basePoint: { x: 0, y: 0 },
    basePoints: [
      { name: "TAIL", point: { x: 0, y: 0 } },
      { name: "HEAD", point: { x: L, y: 0 } },
    ],
    entities,
    parametric: {
      parameters: [
        { name: "L", kind: "stretch", axis: "x", mode: "end", base: L, origin: 0, split: L / 2 - 50, min: 1000, max: 100_000 },
        { name: "W", kind: "stretch", axis: "y", mode: "both", base: STANDARD_CONVEYOR_WIDTH, origin: 0, split: 0, min: 200, max: 5000 },
      ],
      rules,
    },
  };
}
