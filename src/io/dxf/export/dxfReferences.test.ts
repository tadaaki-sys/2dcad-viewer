// 書き出した DXF の、参照の先の確かめ(Phase 22。Codex レビューで追加)
import { describe, expect, it } from "vitest";
import { danglingReferences } from "./dxfReferences";

const dxf = (parts: { blocks?: string[]; styles?: string[]; entities?: string[]; objects?: string[] }) =>
  [
    "0", "SECTION", "2", "TABLES", "0", "TABLE", "2", "DIMSTYLE", ...(parts.styles ?? []).flatMap((name, i) => ["0", "DIMSTYLE", "105", `A${i}`, "2", name]), "0", "ENDTAB", "0", "ENDSEC",
    "0", "SECTION", "2", "BLOCKS", ...(parts.blocks ?? []).flatMap((name, i) => ["0", "BLOCK", "5", `B${i}`, "2", name, "0", "ENDBLK", "5", `C${i}`]), "0", "ENDSEC",
    "0", "SECTION", "2", "ENTITIES", ...(parts.entities ?? []), "0", "ENDSEC",
    "0", "SECTION", "2", "OBJECTS", ...(parts.objects ?? []), "0", "ENDSEC",
    "0", "EOF",
  ].join("\r\n");
const bytesOf = (text: string) => new TextEncoder().encode(text);

describe("danglingReferences", () => {
  it("finds nothing when every block, dimension style and handle exists (names are case-insensitive)", () => {
    const text = dxf({
      blocks: ["Conv", "*D1"],
      styles: ["Standard"],
      entities: ["0", "LINE", "5", "2A", "0", "INSERT", "5", "2B", "2", "CONV", "0", "ATTRIB", "5", "2C", "2", "TAG", "0", "SEQEND", "5", "2D", "0", "DIMENSION", "5", "2E", "2", "*D1", "3", "STANDARD"],
      objects: ["0", "GROUP", "5", "40", "340", "2a", "340", "2B", "0", "SORTENTSTABLE", "5", "41", "331", "002A", "5", "2A"],
    });
    expect([...danglingReferences(bytesOf(text))]).toEqual([]);
  });

  it("lists missing blocks, dimension styles and group / draw order members", () => {
    const text = dxf({
      blocks: ["Conv"],
      styles: ["Standard"],
      entities: ["0", "INSERT", "5", "2B", "2", "Pump", "0", "DIMENSION", "5", "2E", "2", "*D9", "3", "ISO"],
      objects: ["0", "GROUP", "5", "40", "340", "99", "0", "SORTENTSTABLE", "5", "41", "331", "98", "5", "2B"],
    });
    expect([...danglingReferences(bytesOf(text))].sort()).toEqual(
      ["DIMENSION のブロック「*D9」", "DIMENSION の寸法スタイル「ISO」", "GROUP の図形(ハンドル 99)", "INSERT のブロック「PUMP」", "SORTENTSTABLE の図形(ハンドル 98)"].sort(),
    );
  });
});
