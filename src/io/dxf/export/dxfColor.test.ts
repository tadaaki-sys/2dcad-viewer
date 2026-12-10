// 色の書き方(Phase 22)。色番号でちょうど表せる色は 62 だけ、表せない色は 2004 版以降で 420、2000 版では近い色番号
import { describe, expect, it } from "vitest";
import { colorAsWritten, dxfColorOf } from "./dxfColor";

describe("dxfColorOf", () => {
  it("uses the exact color number (smallest one) when there is one", () => {
    expect(dxfColorOf("#ff0000", 1024)).toEqual({ index: 1, trueColor: null, approximated: false });
    expect(dxfColorOf("#FFFFFF", 1015)).toEqual({ index: 7, trueColor: null, approximated: false });
  });

  it("uses true color (420) from 2004 on, and the nearest color number in 2000", () => {
    const modern = dxfColorOf("#123456", 1024);
    expect(modern.trueColor).toBe(0x123456);
    expect(modern.approximated).toBe(false);
    const old = dxfColorOf("#123456", 1015);
    expect(old.trueColor).toBeNull();
    expect(old.approximated).toBe(true);
    expect(old.index).toBe(modern.index);
  });

  it("colorAsWritten gives the color read back", () => {
    expect(colorAsWritten("#ABCDEF", 1024)).toBe("#abcdef");
    expect(colorAsWritten("#ff0000", 1015)).toBe("#ff0000");
    const approximated = colorAsWritten("#123456", 1015);
    expect(approximated).toMatch(/^#[0-9a-f]{6}$/);
    expect(approximated).not.toBe("#123456");
  });
});
