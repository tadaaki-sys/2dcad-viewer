// 機械を置くときの仮表示(Phase 28): 3 つの図の外形(長方形)。図面のデータは変えない。画面にも依存しない。
import type { PreviewShape } from "../commands/registry";
import type { Point2D } from "../../types/cad";
import { MACHINE_HEIGHT, machineViewPositions } from "./machineRules";
import type { MachineSize } from "./machineRules";

const rectangle = (x0: number, y0: number, x1: number, y1: number): PreviewShape => ({
  kind: "polyline",
  points: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }],
  closed: true,
});

/** 正面図の基点を origin に置いたときの、平面図・正面図・側面図の外形 */
export function machineOutlinePreview(origin: Point2D, size: MachineSize, gap: number): readonly PreviewShape[] {
  const at = machineViewPositions(origin, size, gap);
  const half = size.width / 2;
  return [
    rectangle(at.front.x, at.front.y, at.front.x + size.length, at.front.y + MACHINE_HEIGHT),
    rectangle(at.top.x, at.top.y - half, at.top.x + size.length, at.top.y + half),
    rectangle(at.side.x - half, at.side.y, at.side.x + half, at.side.y + MACHINE_HEIGHT),
  ];
}
