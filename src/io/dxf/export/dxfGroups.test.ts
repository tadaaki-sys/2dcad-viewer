// DXF の記録の読み書き(Phase 22)。元の行は1バイトも変えずに書き戻し、新しいグループは AutoCAD と同じ書き方にする
import { describe, expect, it } from "vitest";
import { checkSingleLine, formatNumber, formatReal, group, mainPartEnd, parseGroups, realOf, serializeGroups } from "./dxfGroups";

const utf8 = (text: string) => new TextEncoder().encode(text);
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe("parseGroups / serializeGroups", () => {
  it("writes back the original lines byte for byte (spaces, CRLF and LF mixed)", () => {
    const source = "  0\r\nLINE\r\n5\r\n2A \r\n  8\n0\n 10\r\n1.50\r\n";
    const groups = parseGroups(utf8(source));
    expect(groups.map((g) => g.code)).toEqual([0, 5, 8, 10]);
    expect(groups.map((g) => g.value)).toEqual(["LINE", "2A", "0", "1.50"]);
    expect(realOf(groups[3])).toBe(1.5);
    expect(text(serializeGroups(groups, utf8, "\n"))).toBe(source);
  });

  it("writes new groups with right-aligned codes, the chosen line ending and the encoder", () => {
    const bytes = serializeGroups([group(0, "TEXT"), group(10, 1), group(70, 3), group(1, "あ")], utf8, "\r\n");
    expect(text(bytes)).toBe("  0\r\nTEXT\r\n 10\r\n1.0\r\n 70\r\n3\r\n  1\r\nあ\r\n");
  });

  it("adds a line ending after an original last line that has none", () => {
    const groups = parseGroups(utf8("  0\nEOF"));
    expect(text(serializeGroups([...groups, group(999, "x")], utf8, "\n"))).toBe("  0\nEOF\n999\nx\n");
  });

  it("refuses values with line breaks (a DXF value is one line)", () => {
    expect(() => checkSingleLine("a\nb", "文字")).toThrow("改行");
    expect(() => serializeGroups([group(1, "a\r\nb")], utf8, "\n")).toThrow("改行");
  });

  it("finds where the first sub-record starts", () => {
    const groups = parseGroups(utf8("0\nPOLYLINE\n8\n0\n0\nVERTEX\n0\nSEQEND\n"));
    expect(mainPartEnd(groups)).toBe(2);
    expect(mainPartEnd(groups.slice(0, 2))).toBe(2);
  });
});

describe("formatReal / formatNumber", () => {
  it("writes the shortest round-trip form, with .0 for integers and 0.0 for -0", () => {
    expect(formatReal(1)).toBe("1.0");
    expect(formatReal(-0)).toBe("0.0");
    expect(formatReal(0.1)).toBe("0.1");
    expect(formatReal(1e-20)).toBe("1E-20");
    expect(Number(formatReal(1 / 3))).toBe(1 / 3);
    expect(() => formatReal(Number.NaN)).toThrow();
  });

  it("writes integer codes as integers and refuses fractions there", () => {
    expect(formatNumber(70, 3)).toBe("3");
    expect(formatNumber(40, 3)).toBe("3.0");
    expect(() => formatNumber(70, 1.5)).toThrow("整数");
  });
});
