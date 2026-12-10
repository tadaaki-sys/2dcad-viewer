// 外部参照のコマンド(Phase 23a): XATTACH・XREFPLACE・XREF・XDETACH と、外部参照の名前の決まり
import { describe, expect, it } from "vitest";
import { createAppCommandSession } from "./builtinCommands";
import { IN_BLOCK_EDITOR_MESSAGE } from "./blockCommands";
import { makeContext } from "./testHelpers";
import { NO_DOCUMENT_MESSAGE, NO_EDITING } from "./types";
import type { AppCommandContext, AppEditing } from "./types";
import { baseNameOf, buildReference, referenceNameFor, sameReferenceIn, validateReferenceName } from "../../core/reference/referenceRules";
import { MAX_BLOCK_LEAVES } from "../../core/block/blockGeometry";
import type { CadEntity } from "../../types/cad";

function start(overrides: Partial<AppCommandContext> = {}) {
  const context = makeContext(overrides);
  return createAppCommandSession(() => context);
}

const editing = (extra: Partial<AppEditing> = {}): Partial<AppCommandContext> => ({
  editing: { ...NO_EDITING, ready: true, pendingReferenceName: () => "plan", referenceNames: () => ["plan", "Room"], ...extra },
});

describe("XATTACH / XREFPLACE", () => {
  it("XATTACH (alias XA) asks the app to choose a file", () => {
    const ended = start(editing()).submitText("xa");
    expect(ended.requests).toEqual([{ type: "attachReference" }]);
    expect(ended.active).toBeNull();
  });

  it("refused without a drawing and during block editing", () => {
    expect(start({ ...editing(), isDocumentOpen: false }).submitText("xattach").messages).toEqual([NO_DOCUMENT_MESSAGE]);
    expect(start({ ...editing(), blockEditing: "B" }).submitText("xattach").messages).toEqual([IN_BLOCK_EDITOR_MESSAGE]);
    // 読み込んだ参照がある XREFPLACE は、断るとき、読み込んだ参照も捨てる
    expect(start({ ...editing(), blockEditing: "B" }).submitText("xrefplace").requests).toEqual([{ type: "cancelReference" }]);
  });

  it("XREFPLACE asks for a point (previewing the reference), a scale (Enter = 1) and a rotation (a number = degrees)", () => {
    const previews: string[] = [];
    const s = start(
      editing({
        createBlockPreview: (name, source) => {
          previews.push(`${name}:${source}`);
          return () => [];
        },
      }),
    );
    expect(s.submitText("xrefplace").active?.prompt).toContain("外部参照「plan」の挿入点");
    expect(previews[0]).toBe("plan:reference");
    expect(s.submitPoint({ x: 10, y: 20 }).active?.prompt).toContain("尺度");
    expect(s.submitText("0").messages[0]).toContain("尺度");
    expect(s.submitText("2").active?.prompt).toContain("回転角");
    expect(s.submitText("90").requests).toEqual([{ type: "placeReference", position: { x: 10, y: 20 }, scale: 2, rotation: Math.PI / 2 }]);
  });

  it("Enter at the point, or Esc at any step, does not place it (the loaded reference is dropped)", () => {
    const enter = start(editing());
    enter.submitText("xrefplace");
    expect(enter.submitText("").requests).toEqual([{ type: "cancelReference" }]);
    const esc = start(editing());
    esc.submitText("xrefplace");
    esc.submitPoint({ x: 0, y: 0 });
    expect(esc.cancel().requests).toEqual([{ type: "cancelReference" }]);
  });

  it("XREFPLACE without a loaded reference says to start from XATTACH", () => {
    expect(start(editing({ pendingReferenceName: () => null })).submitText("xrefplace").messages[0]).toContain("XATTACH");
  });
});

describe("XREF / XDETACH", () => {
  it("XREF (aliases XR, EXTERNALREFERENCES) opens the panel", () => {
    for (const name of ["xref", "xr", "externalreferences"]) expect(start(editing()).submitText(name).requests).toEqual([{ type: "openReferences" }]);
  });

  it("XDETACH asks for a name (any case) and requests the detach; an unknown name asks again", () => {
    const s = start(editing());
    expect(s.submitText("xdetach").active?.prompt).toContain("plan・Room");
    expect(s.submitText("none").messages[0]).toContain("外部参照「none」はありません");
    expect(s.submitText("room").requests).toEqual([{ type: "detachReference", name: "Room" }]);
    expect(start(editing({ referenceNames: () => [] })).submitText("xdetach").messages).toEqual(["外部参照はありません"]);
  });
});

describe("reference names and definitions", () => {
  it("the name comes from the file name (no folder, no extension, forbidden characters replaced) and avoids names in use", () => {
    expect(baseNameOf("C:\\図面\\工場 A.dwg")).toBe("工場 A");
    expect(referenceNameFor("a:b?.dxf", [])).toBe("a_b_");
    expect(referenceNameFor("plan.dxf", [{ name: "PLAN" }])).toBe("plan_1");
    expect(referenceNameFor("\u0001.dxf", [])).toBe("XREF");
    expect(validateReferenceName("plan", [{ name: "Plan" }]).ok).toBe(false);
  });

  it("the definition keeps only figures on layers that are on in the file; too many figures are refused", () => {
    const line = (id: string, layer: string): CadEntity => ({ id, type: "LINE", layer, color: "#ffffff", start: { x: 0, y: 0 }, end: { x: 1, y: 0 } }) as CadEntity;
    const layers = [
      { name: "ON", color: "#ffffff", visible: true },
      { name: "OFF", color: "#ffffff", visible: false },
    ];
    const built = buildReference({ fileName: "p.dxf", fromDwg: false, bytes: new Uint8Array([1]), entities: [line("a", "ON"), line("b", "OFF")], layers }, "p");
    expect(built.ok && built.value.block.entities.map((e) => e.id)).toEqual(["a"]);
    expect(built.ok && built.value.block.name).toBe("p");
    const many = Array.from({ length: MAX_BLOCK_LEAVES + 1 }, (_, i) => line(`e${i}`, "ON"));
    expect(buildReference({ fileName: "p.dxf", fromDwg: false, bytes: new Uint8Array([1]), entities: many, layers }, "p").ok).toBe(false);
    if (built.ok) {
      expect(sameReferenceIn([built.value], "p.dxf", built.value.fingerprint)).toBe(built.value);
      expect(sameReferenceIn([built.value], "q.dxf", built.value.fingerprint)).toBeUndefined();
    }
  });
});
