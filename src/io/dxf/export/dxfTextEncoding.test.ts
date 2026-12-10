// DXF に書く文字列の符号化(Phase 22)。Shift_JIS で書けない文字は \U+XXXX にし、読み込み側で元の文字に戻る
import { describe, expect, it } from "vitest";
import { decodeUnicodeEscapes } from "../dxfEncoding";
import { createDxfStringEncoder, isEncodable, unicodeEscape } from "./dxfTextEncoding";

const sjis = createDxfStringEncoder("shift-jis");
const readBack = (bytes: Uint8Array) => decodeUnicodeEscapes(new TextDecoder("shift-jis").decode(bytes));

describe("createDxfStringEncoder", () => {
  it("UTF-8 writes the text as it is", () => {
    expect(createDxfStringEncoder("utf-8")("寸法 😀")).toEqual(new TextEncoder().encode("寸法 😀"));
  });

  it("Shift_JIS writes 2-byte kanji, 1-byte half-width kana and ASCII", () => {
    expect(Array.from(sjis("日本"))).toEqual([0x93, 0xfa, 0x96, 0x7b]);
    expect(Array.from(sjis("ｱ"))).toEqual([0xb1]);
    expect(Array.from(sjis("A-1"))).toEqual([0x41, 0x2d, 0x31]);
  });

  it("writes characters that Shift_JIS cannot hold as \\U+XXXX (per UTF-16 unit), the AutoCAD way", () => {
    expect(unicodeEscape("😀")).toBe(String.raw`\U+D83D\U+DE00`);
    expect(new TextDecoder().decode(sjis("a😀"))).toBe(String.raw`a\U+D83D\U+DE00`);
    expect(isEncodable("shift-jis", "髙﨑①")).toBe(true);
    expect(isEncodable("shift-jis", "😀")).toBe(false);
    expect(isEncodable("utf-8", "😀")).toBe(true);
  });

  it("reading back gives the same text (kanji, IBM extensions, symbols, emoji, Korean)", () => {
    for (const sample of ["漢字かなカナｶﾅ", "髙﨑①Ⅻ㈱", "～−¢£¬", "φ12 ±0.1 °", "😀 한국어"]) {
      expect(readBack(sjis(sample))).toBe(sample);
    }
  });
});
