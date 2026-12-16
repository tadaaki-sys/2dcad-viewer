// 内蔵の標準コンベヤの正面図・側面図(Phase 28。要件 43・44): 平面図(標準コンベヤ。standardConveyor.ts)と合わせて、機械の 3 つの図になる。
// どちらもパラメトリックなブロックで、パラメータの名前・範囲・作図した長さは、標準コンベヤと同じ(同じ名前の値が、3 つの図でそろう)。
//   正面図: L だけ(長さ方向に伸びる。高さは機械の高さで固定)。基準点 = 尾端の床の位置。X 方向 0〜L、Y 方向 0〜H。
//   側面図: W だけ(幅方向に、左右へ半分ずつ伸びる)。基準点 = 幅の中心の床の位置。X 方向 ±W/2、Y 方向 0〜H。
// 部品のきまりは、標準コンベヤと同じ考え方(フレーム=伸びる、モーター=大きさを変えずに動く、脚=置き直す、センサー=頭端からの距離を保つ)。
import type { CadBlock, CadEntity, CadParametricPartRule, CadText, Point2D } from "../../types/cad";
import { MACHINE_HEIGHT } from "../machine/machineRules";
import { BYLAYER_COLOR } from "../style/byLayer";
import { STANDARD_CONVEYOR_CATEGORY, STANDARD_CONVEYOR_LENGTH, STANDARD_CONVEYOR_WIDTH } from "./standardConveyor";

export const CONVEYOR_FRONT_NAME = "コンベヤ_正面";
export const CONVEYOR_SIDE_NAME = "コンベヤ_側面";

const COLOR = "#ffffff";
const H = MACHINE_HEIGHT;
/** フレーム(側板)の高さ */
const FRAME = 120;

type Part = Omit<CadEntity, "id" | "layer" | "color">;

/** 部品を足していく道具(ID は、先頭の文字+番号) */
function builder(prefix: string) {
  const entities: CadEntity[] = [];
  const rules: Record<string, CadParametricPartRule> = {};
  let id = 0;
  const add = (part: Part, rule?: CadParametricPartRule): void => {
    const key = `${prefix}${++id}`;
    entities.push({ ...part, id: key, layer: "0", color: COLOR, byLayer: BYLAYER_COLOR } as CadEntity);
    if (rule !== undefined) rules[key] = rule;
  };
  const box = (x0: number, y0: number, x1: number, y1: number, rule?: CadParametricPartRule): void =>
    add({ type: "LWPOLYLINE", vertices: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], closed: true } as Part, rule);
  const circle = (center: Point2D, radius: number, rule?: CadParametricPartRule): void => add({ type: "CIRCLE", center, radius } as Part, rule);
  const text = (x: number, y: number, value: string, height: number, horizontalAlign: CadText["horizontalAlign"], rule: CadParametricPartRule, attribute?: CadText["attribute"]): void =>
    add({ type: "TEXT", position: { x, y }, text: value, height, rotation: 0, horizontalAlign, verticalAlign: "middle", ...(attribute === undefined ? {} : { attribute }) } as Part, rule);
  return { entities, rules, box, circle, text };
}

/** 内蔵の標準コンベヤの正面図の定義(パラメータ L) */
export function createConveyorFront(): CadBlock {
  const L = STANDARD_CONVEYOR_LENGTH;
  const { entities, rules, box, circle, text } = builder("cf");
  // フレーム(側板)
  box(0, H - FRAME, L, H);
  // 尾端・頭端のプーリー
  circle({ x: 60, y: H - FRAME / 2 }, 50);
  circle({ x: L - 60, y: H - FRAME / 2 }, 50);
  // 脚(両端は自動、中央は比例で置き直す)
  for (const x of [250, L / 2, L - 250]) box(x - 30, 0, x + 30, H - FRAME, x === L / 2 ? { x: "proportional" } : undefined);
  // モーター(駆動側。フレームの下。大きさを変えずに頭端と動く)
  box(L - 330, H - 360, L - 90, H - FRAME);
  // センサー(頭端からの距離を保つ)
  box(L - 420, H, L - 380, H + 70, { x: "end" });
  // 図の名前と寸法(属性。L はパラメータに合わせて自動で変わる)
  const center: CadParametricPartRule = { x: "proportional", y: "fixed" };
  text(L / 2, -150, "正面図", 60, "center", center);
  text(L / 2 - 10, -260, "L =", 40, "right", center);
  text(L / 2 + 10, -260, "L", 40, "left", center, { prompt: "長さ", defaultValue: String(L) });
  return {
    name: CONVEYOR_FRONT_NAME,
    category: STANDARD_CONVEYOR_CATEGORY,
    basePoint: { x: 0, y: 0 },
    basePoints: [
      { name: "TAIL", point: { x: 0, y: 0 } },
      { name: "HEAD", point: { x: L, y: 0 } },
    ],
    entities,
    parametric: {
      parameters: [{ name: "L", kind: "stretch", axis: "x", mode: "end", base: L, origin: 0, split: L / 2 - 50, min: 1000, max: 100_000 }],
      rules,
    },
  };
}

/** 内蔵の標準コンベヤの側面図の定義(パラメータ W) */
export function createConveyorSide(): CadBlock {
  const W = STANDARD_CONVEYOR_WIDTH;
  const half = W / 2;
  const { entities, rules, box, text } = builder("cs");
  // フレーム(側板)の断面と、ローラー
  box(-half, H - FRAME, half, H);
  box(-half + 50, H - 80, half - 50, H - 40);
  // 脚(左右。幅に合わせて外へ動く)
  box(-half, 0, -half + 60, H - FRAME);
  box(half - 60, 0, half, H - FRAME);
  // モーター(駆動側=右。大きさを変えずに動く)
  box(half, H - 360, half + 170, H - FRAME);
  // 図の名前と寸法(属性。W はパラメータに合わせて自動で変わる)
  const center: CadParametricPartRule = { x: "fixed", y: "fixed" };
  text(0, -150, "側面図", 60, "center", center);
  text(-10, -260, "W =", 40, "right", center);
  text(10, -260, "W", 40, "left", center, { prompt: "幅", defaultValue: String(W) });
  return {
    name: CONVEYOR_SIDE_NAME,
    category: STANDARD_CONVEYOR_CATEGORY,
    basePoint: { x: 0, y: 0 },
    basePoints: [{ name: "CENTER", point: { x: 0, y: 0 } }],
    entities,
    parametric: {
      parameters: [{ name: "W", kind: "stretch", axis: "x", mode: "both", base: W, origin: 0, split: 0, min: 200, max: 5000 }],
      rules,
    },
  };
}
