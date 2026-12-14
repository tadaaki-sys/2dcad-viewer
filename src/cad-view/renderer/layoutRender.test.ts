// レイアウトの描画(Phase 24): ビューポートのカメラ・画面の範囲、ビューポートごとの切り取り・レイヤーの非表示・操作中の表示
import { beforeAll, describe, expect, it } from "vitest";
import { createDocument } from "../../core/model";
import { renderModelFromDocument } from "../../app/document/renderModel";
import { Camera } from "../../core/view/Camera";
import { installRecordingPath2D, RecordingContext } from "../../regression/recordingContext";
import type { CadEntity, CadLayout, CadViewport } from "../../types/cad";
import { renderLayout, viewportModelCamera, viewportScreenRect } from "./layoutRender";

class ClipRecordingContext extends RecordingContext {
  clips: Array<[number, number]> = [];
  translations: Array<[number, number]> = [];
  translate(x?: number, y?: number) {
    this.translations.push([x ?? 0, y ?? 0]);
  }
  clip() {
    this.clips.push([this.ops.length, 0]);
  }
}

const paperCamera = (): Camera => {
  const camera = new Camera();
  camera.scale = 2; // 用紙 1mm = 2px
  camera.offsetX = 10;
  camera.offsetY = 610; // 用紙の y=0 が画面の 610px
  return camera;
};
const vp = (extra: Partial<CadViewport> = {}): CadViewport => ({
  id: "1",
  center: { x: 100, y: 100 },
  width: 100,
  height: 50,
  viewCenter: { x: 1000, y: 500 },
  scale: 10,
  locked: false,
  hiddenLayers: [],
  ...extra,
});

describe("viewport camera", () => {
  it("shows the view center at the middle of the viewport, at paper scale / viewport scale", () => {
    const camera = viewportModelCamera(vp(), paperCamera());
    expect(camera.scale).toBeCloseTo(0.2);
    // ビューポートの画面の大きさ 200 × 100 px。中心 (100, 50)
    expect(camera.worldToScreen({ x: 1000, y: 500 })).toEqual({ x: 100, y: 50 });
    expect(camera.worldToScreen({ x: 1100, y: 600 })).toEqual({ x: 120, y: 30 });
  });

  it("puts the viewport rectangle on screen through the paper camera", () => {
    expect(viewportScreenRect(vp(), paperCamera())).toEqual({ x: 110, y: 360, width: 200, height: 100 });
  });
});

describe("renderLayout", () => {
  beforeAll(() => installRecordingPath2D());
  const entities: CadEntity[] = [
    { id: "a", type: "LINE", layer: "0", color: "#ff0000", start: { x: 900, y: 500 }, end: { x: 1100, y: 500 } },
    { id: "b", type: "LINE", layer: "HIDE", color: "#00ff00", start: { x: 900, y: 450 }, end: { x: 1100, y: 450 } },
  ];
  const document = createDocument({
    layers: [
      { name: "0", color: "#ffffff", visible: true },
      { name: "HIDE", color: "#00ff00", visible: true },
    ],
    entities,
  });
  const model = renderModelFromDocument(document);
  const draw = (layout: CadLayout, extra: Partial<Parameters<typeof renderLayout>[0]> = {}) => {
    const ctx = new ClipRecordingContext();
    renderLayout({
      ctx: ctx as unknown as CanvasRenderingContext2D,
      width: 1000,
      height: 700,
      layout,
      paperCamera: paperCamera(),
      model,
      spatialIndex: null,
      visibleLayerNames: new Set(["0", "HIDE"]),
      selectedViewportId: null,
      activeViewportId: null,
      ...extra,
    });
    return ctx;
  };
  const strokeColors = (ctx: RecordingContext) => ctx.strokes.map((stroke) => stroke.style);

  it("draws each viewport's model clipped and moved into the viewport", () => {
    const layout: CadLayout = { name: "L", paper: "A3", orientation: "landscape", viewports: [vp()] };
    const ctx = draw(layout);
    expect(ctx.clips).toHaveLength(1);
    expect(ctx.translations).toEqual([[110, 360]]);
    expect(strokeColors(ctx)).toEqual(expect.arrayContaining(["#ff0000", "#00ff00"]));
  });

  it("a viewport's hidden layers are not drawn there (other viewports still draw them)", () => {
    const layout: CadLayout = { name: "L", paper: "A3", orientation: "landscape", viewports: [vp({ hiddenLayers: ["HIDE"] })] };
    expect(strokeColors(draw(layout))).not.toContain("#00ff00");
    const two: CadLayout = { ...layout, viewports: [vp({ hiddenLayers: ["HIDE"] }), vp({ id: "2", center: { x: 300, y: 100 } })] };
    expect(strokeColors(draw(two)).filter((color) => color === "#00ff00")).toHaveLength(1);
  });

  it("a viewport off screen is skipped; without a model only the frames are drawn", () => {
    const off: CadLayout = { name: "L", paper: "A3", orientation: "landscape", viewports: [vp({ center: { x: 5000, y: 100 } })] };
    expect(draw(off).clips).toHaveLength(0);
    const ctx = draw({ ...off, viewports: [vp()] }, { model: null });
    expect(ctx.clips).toHaveLength(0);
  });

  it("the live viewport (being zoomed or panned) replaces the stored one", () => {
    const layout: CadLayout = { name: "L", paper: "A3", orientation: "landscape", viewports: [vp()] };
    const ctx = draw(layout, { liveViewport: vp({ center: { x: 120, y: 100 } }) });
    expect(ctx.translations).toEqual([[150, 360]]);
  });
});
