// プロジェクトファイルの入れ物(ZIP)の、誤り検出(CRC-32。Phase 29)
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { referenceEntryName } from "../../core/project/projectFormat";
import { crc32, packProject, ProjectPackageError, readCentralDirectoryCrcs, unpackProject } from "./projectPackage";

const JSON_TEXT = JSON.stringify({ format: "x", numbers: [1234567, 7654321], text: "UNIQUEMARKER-0123456789" });

describe("crc32", () => {
  it("matches the standard check values", () => {
    expect(crc32(strToU8("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
    expect(crc32(strToU8("The quick brown fox jumps over the lazy dog"))).toBe(0x414fa339);
  });
});

describe("readCentralDirectoryCrcs", () => {
  it("returns the CRC of each entry, equal to the CRC of its content", () => {
    const bytes = packProject(JSON_TEXT, strToU8("source bytes"), [{ entry: referenceEntryName(0), bytes: strToU8("ref") }]);
    const crcs = readCentralDirectoryCrcs(bytes);
    expect(crcs).not.toBeNull();
    expect(crcs!.get("project.json")).toBe(crc32(strToU8(JSON_TEXT)));
    expect(crcs!.get("source.dxf")).toBe(crc32(strToU8("source bytes")));
    expect(crcs!.get(referenceEntryName(0))).toBe(crc32(strToU8("ref")));
  });

  it("refuses something that has no ZIP directory", () => {
    expect(() => readCentralDirectoryCrcs(new Uint8Array(0))).toThrow(ProjectPackageError);
    expect(() => readCentralDirectoryCrcs(strToU8("not a zip at all, just text"))).toThrow(ProjectPackageError);
  });

  it("is not fooled by a fake end-of-directory mark inside the ZIP comment (the real one is found by the comment length)", () => {
    const bytes = packProject(JSON_TEXT, null);
    // コメントに、偽の終端の印(PK 05 06)と、項目数 0 の記録を入れる: コメントの長さを、本物の終端の記録に書く
    const fake = new Uint8Array(27); // 偽の記録(22 バイト)のあとに、余りの 5 バイト: 偽のコメントの長さ(0)は、ファイルの末尾と合わない
    new DataView(fake.buffer).setUint32(0, 0x06054b50, true);
    const withComment = new Uint8Array(bytes.length + fake.length);
    withComment.set(bytes);
    withComment.set(fake, bytes.length);
    new DataView(withComment.buffer).setUint16(bytes.length - 2, fake.length, true);
    const crcs = readCentralDirectoryCrcs(withComment);
    expect(crcs!.get("project.json")).toBe(crc32(strToU8(JSON_TEXT)));
    // fflate は、偽の印を拾って項目を見つけられない。読み込みは、断る(CRC の照合で、通してしまうことはない)
    expect(() => unpackProject(withComment)).toThrow(ProjectPackageError);
  });

  it("refuses a directory whose entry runs past the end, or whose signature is broken", () => {
    const bytes = packProject(JSON_TEXT, null);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const dirAt = view.getUint32(bytes.length - 22 + 16, true);
    const brokenSignature = bytes.slice();
    brokenSignature[dirAt] ^= 0xff;
    expect(() => readCentralDirectoryCrcs(brokenSignature)).toThrow(/目録が壊れています/);
    const tooLong = bytes.slice();
    new DataView(tooLong.buffer).setUint16(dirAt + 28, 60000, true);
    expect(() => readCentralDirectoryCrcs(tooLong)).toThrow(/範囲を超えています/);
  });

  it("refuses two entries with the same name", () => {
    const bytes = packProject(JSON_TEXT, strToU8("x"));
    // 2 つ目の項目の名前(source.dxf)を、1 つ目と同じ長さの名前にして、重ねる: project.json(12 文字)と source.dxf(10 文字)なので、名前を書き換える
    const text = Buffer.from(bytes);
    const dirAt = text.readUInt32LE(bytes.length - 22 + 16);
    let at = dirAt;
    const firstLength = text.readUInt16LE(at + 28);
    at += 46 + firstLength + text.readUInt16LE(at + 30) + text.readUInt16LE(at + 32);
    const secondLength = text.readUInt16LE(at + 28);
    expect(secondLength).toBeLessThan(firstLength);
    const damaged = bytes.slice();
    // 2 つ目の名前の長さを、1 つ目と同じにはできないので、1 つ目を短くして同じ名前にそろえる(project.json → source.dxf の長さ)
    new DataView(damaged.buffer).setUint16(dirAt + 28, secondLength, true);
    // ずれた分は、拡張の長さに足して、2 つ目の位置を保つ
    new DataView(damaged.buffer).setUint16(dirAt + 30, firstLength - secondLength + text.readUInt16LE(dirAt + 30), true);
    damaged.set(strToU8("source.dxf"), dirAt + 46);
    expect(() => readCentralDirectoryCrcs(damaged)).toThrow(/同じ名前/);
  });
});

describe("unpackProject checks the content against the CRC", () => {
  it("reads an undamaged file", () => {
    const unpacked = unpackProject(packProject(JSON_TEXT, null));
    expect(unpacked.projectJson).toBe(JSON_TEXT);
  });

  it("refuses a file whose stored content changed by one character (decompression and JSON would both still work)", () => {
    // 圧縮しない(stored)で入れる。中身の数字を 1 文字変えても、解凍も JSON も成り立つが、CRC は合わない
    const bytes = zipSync({ "project.json": [strToU8(JSON_TEXT), { level: 0 }] });
    const at = Buffer.from(bytes).indexOf("7654321");
    expect(at).toBeGreaterThan(0);
    const damaged = bytes.slice();
    damaged[at] = "8".charCodeAt(0);
    expect(() => unpackProject(damaged)).toThrow(ProjectPackageError);
    expect(() => unpackProject(damaged)).toThrow(/壊れています/);
    // 元は読める
    expect(unpackProject(bytes).projectJson).toBe(JSON_TEXT);
  });

  it("refuses a file whose directory CRC was changed", () => {
    const bytes = packProject(JSON_TEXT, null);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = -1;
    for (let i = bytes.length - 22; i >= 0; i--) {
      if (view.getUint32(i, true) === 0x02014b50) {
        at = i;
        break;
      }
    }
    expect(at).toBeGreaterThan(0);
    const damaged = bytes.slice();
    damaged[at + 16] ^= 0xff;
    expect(() => unpackProject(damaged)).toThrow(/壊れています/);
  });
});
