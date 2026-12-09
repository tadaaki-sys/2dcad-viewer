// プロジェクトファイル(ZIP)を作る・読む(Phase 21)。保存の確かめ(読み戻して同じか)と、開けないファイルの断り方
import { describe, expect, it } from "vitest";
import { strToU8, unzipSync, zipSync } from "fflate";
import { serializeProject } from "../../core/project/projectFormat";
import { richContent } from "../../core/project/projectTestData";
import { buildProjectFile, documentSkeletonDifference, normalizeProjectContent, ProjectReadError, ProjectSaveError, readProjectFile } from "./projectFile";
import { looksLikeZip, packProject, PROJECT_ENTRY, SOURCE_ENTRY, unpackProject } from "./projectPackage";

const SOURCE = new Uint8Array([0x30, 0x0a, 0x45, 0x4f]);

describe("making and reading a project file", () => {
  it("is a ZIP with project.json and the original DXF, and reads back to the same content", () => {
    const built = buildProjectFile(richContent(), SOURCE);
    expect(looksLikeZip(built.bytes)).toBe(true);
    expect(Object.keys(unzipSync(built.bytes))).toEqual([PROJECT_ENTRY, SOURCE_ENTRY]);
    expect(built.entityCount).toBe(12);
    const read = readProjectFile(built.bytes);
    expect(read.migratedFrom).toBeNull();
    expect(read.source).toEqual(SOURCE);
    expect(JSON.parse(serializeProject(read.content))).toEqual(JSON.parse(serializeProject(richContent())));
  });

  it("the same content always makes the same bytes (fixed dates), so a save can be compared", () => {
    const bytes = buildProjectFile(richContent(), SOURCE).bytes;
    expect(bytes).toEqual(buildProjectFile(richContent(), SOURCE).bytes);
    // 最初の項目の日時(MS-DOS 形式: 時刻 0・日付 1980-01-01)。いまの日時ではない
    expect([...bytes.slice(10, 14)]).toEqual([0x00, 0x00, 0x21, 0x00]);
  });

  it("a drawing that was not imported has no source.dxf; the source info and the bytes must come together", () => {
    const content = { ...richContent(), source: null };
    expect(Object.keys(unzipSync(buildProjectFile(content, null).bytes))).toEqual([PROJECT_ENTRY]);
    expect(() => buildProjectFile(content, SOURCE)).toThrow(ProjectSaveError);
    expect(() => buildProjectFile(content, SOURCE)).toThrow("元の DXF の情報と、中身が合いません");
    expect(() => buildProjectFile(richContent(), null)).toThrow("元の DXF の情報と、中身が合いません");
  });

  it("a drawing that would not open again is not saved (nothing is written)", () => {
    const content = richContent();
    const broken = { ...content, document: { ...content.document, entities: content.document.entities.map((entity, i) => (i === 2 && entity.type === "CIRCLE" ? { ...entity, radius: Number.NaN } : entity)) } };
    expect(() => buildProjectFile(broken, SOURCE)).toThrow(ProjectSaveError);
    expect(() => buildProjectFile(broken, SOURCE)).toThrow("保存できる形にできません");
  });

  it("for an automatic backup, the original DXF is kept outside the ZIP and given back when reading", () => {
    const built = buildProjectFile(richContent(), null, { embedSource: false });
    expect(built.bytes).toEqual(buildProjectFile(richContent(), SOURCE, { embedSource: false }).bytes);
    expect(Object.keys(unzipSync(built.bytes))).toEqual([PROJECT_ENTRY]);
    expect(readProjectFile(built.bytes, { skipSource: true }).source).toBeNull();
    expect(() => readProjectFile(built.bytes)).toThrow("source.dxf");
    expect(readProjectFile(built.bytes, { externalSource: SOURCE }).source).toEqual(SOURCE);
    expect(() => readProjectFile(built.bytes, { externalSource: new Uint8Array(3) })).toThrow("大きさ");
    // 保存の前に断る(読み戻しで見つかるより先に、情報と中身の食い違いとして)
    expect(() => buildProjectFile(richContent(), new Uint8Array(3))).toThrow("元の DXF の大きさが、情報と合いません");
  });

  it("normalizing keeps the skeleton; a change of the skeleton is found", () => {
    const content = richContent();
    const normalized = normalizeProjectContent({ ...content, document: { ...content.document, entities: content.document.entities.map((entity) => (entity.id === "e2" ? { ...entity, color: "#ABCDEF" } : entity)) } });
    // 色は、読み込みと同じ小文字にそろう
    expect(normalized.document.entities[2].color).toBe("#abcdef");
    expect(documentSkeletonDifference(content.document, normalized.document)).toBeNull();
    const fewer = { ...content.document, entities: content.document.entities.slice(1) };
    expect(documentSkeletonDifference(content.document, fewer)).toContain("図形の数");
    const swapped = { ...content.document, entities: [content.document.entities[1], content.document.entities[0], ...content.document.entities.slice(2)] };
    expect(documentSkeletonDifference(content.document, swapped)).toContain("e0");
    // 種類が同じでも、ID が違えば違い
    const renamed = { ...content.document, entities: content.document.entities.map((entity, i) => (i === 0 ? { ...entity, id: "zz" } : entity)) };
    expect(documentSkeletonDifference(content.document, renamed)).toContain("e0");
    expect(documentSkeletonDifference(content.document, { ...content.document, layers: content.document.layers.slice(1) })).toContain("レイヤー");
    expect(documentSkeletonDifference(content.document, { ...content.document, groups: [] })).toContain("グループ");
    expect(documentSkeletonDifference(content.document, { ...content.document, blocks: content.document.blocks.slice(1) })).toContain("ブロック");
  });
});

describe("refusing a file that cannot be opened (the reason is shown; the file is not changed)", () => {
  const good = () => buildProjectFile(richContent(), SOURCE).bytes;
  const zipOf = (files: Record<string, Uint8Array>) => zipSync(files);

  it("not a ZIP, a broken ZIP, or a ZIP without project.json", () => {
    expect(() => readProjectFile(new TextEncoder().encode("0\nSECTION"))).toThrow(ProjectReadError);
    const truncated = good().slice(0, 40);
    expect(() => readProjectFile(truncated)).toThrow(ProjectReadError);
    expect(() => readProjectFile(zipOf({ "other.txt": strToU8("x") }))).toThrow("project.json がありません");
  });

  it("project.json that is not JSON, not UTF-8, or not a valid project", () => {
    expect(() => readProjectFile(zipOf({ [PROJECT_ENTRY]: strToU8("{") }))).toThrow("JSON として読めません");
    expect(() => readProjectFile(zipOf({ [PROJECT_ENTRY]: new Uint8Array([0xff, 0xfe]) }))).toThrow("UTF-8");
    expect(() => readProjectFile(zipOf({ [PROJECT_ENTRY]: strToU8('{"format":"x"}') }))).toThrow("プロジェクトファイルではありません");
  });

  it("an imported drawing whose source.dxf is missing; unknown items in the ZIP are ignored", () => {
    const files = unzipSync(good());
    expect(() => readProjectFile(zipOf({ [PROJECT_ENTRY]: files[PROJECT_ENTRY] }))).toThrow("source.dxf");
    const extra = readProjectFile(zipOf({ ...files, "readme.txt": strToU8("hello") }));
    expect(extra.source).toEqual(SOURCE);
  });

  it("an older version goes through the migration (made-up version 0); the result says from which version", () => {
    const json = JSON.parse(serializeProject(richContent()));
    const old = packProject(JSON.stringify({ ...json, projectVersion: 0 }), SOURCE);
    expect(() => readProjectFile(old)).toThrow("直す方法がありません");
    const read = readProjectFile(old, { migrations: { 0: (raw) => ({ ...raw, projectVersion: 1 }) } });
    expect(read.migratedFrom).toBe(0);
    expect(read.content.document.entities).toHaveLength(12);
  });

  it("a source.dxf whose size differs from the record is refused", () => {
    const files = unzipSync(good());
    expect(() => readProjectFile(zipOf({ ...files, [SOURCE_ENTRY]: new Uint8Array([1, 2]) }))).toThrow("大きさ");
  });

  it("unknown items are not even unpacked (a huge unknown item does not stop the reading)", () => {
    // 圧縮しない項目にする(圧縮した項目は、fflate が大きさと圧縮率の食い違いで断るため)
    const zip = zipSync({ ...unzipSync(good()), "extra.bin": [strToU8("x"), { level: 0 }] });
    // 中央ディレクトリの extra.bin の「解凍後の大きさ」を 2GB に書き換える(上限 1GB を超える)
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    let patched = false;
    for (let at = 0; at + 46 <= zip.length; at++) {
      if (view.getUint32(at, true) !== 0x02014b50) continue;
      const nameLength = view.getUint16(at + 28, true);
      if (new TextDecoder().decode(zip.slice(at + 46, at + 46 + nameLength)) !== "extra.bin") continue;
      view.setUint32(at + 24, 0x7fffffff, true);
      patched = true;
    }
    expect(patched).toBe(true);
    expect(readProjectFile(zip).source).toEqual(SOURCE);
    // 読む項目なら、大きすぎるとして断る
    const files = unzipSync(good());
    const big = zipSync({ [PROJECT_ENTRY]: files[PROJECT_ENTRY], [SOURCE_ENTRY]: [files[SOURCE_ENTRY], { level: 0 }] });
    const bigView = new DataView(big.buffer, big.byteOffset, big.byteLength);
    for (let at = 0; at + 46 <= big.length; at++) {
      if (bigView.getUint32(at, true) === 0x02014b50 && new TextDecoder().decode(big.slice(at + 46, at + 46 + bigView.getUint16(at + 28, true))) === SOURCE_ENTRY) bigView.setUint32(at + 24, 0x7fffffff, true);
    }
    expect(() => readProjectFile(big)).toThrow("大きすぎます");
  });

  it("unpack reads only the two items", () => {
    const unpacked = unpackProject(good());
    expect(unpacked.source).toEqual(SOURCE);
    expect(JSON.parse(unpacked.projectJson).format).toBe("2dcad-project");
  });
});
