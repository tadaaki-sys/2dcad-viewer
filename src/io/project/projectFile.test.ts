// プロジェクトファイル(ZIP)を作る・読む(Phase 21)。保存の確かめ(読み戻して同じか)と、開けないファイルの断り方
import { describe, expect, it } from "vitest";
import { strToU8, unzipSync, zipSync } from "fflate";
import { serializeProject } from "../../core/project/projectFormat";
import { PROJECT_MIGRATIONS } from "../../core/project/projectMigration";
import { MAX_REFERENCES } from "../../core/project/projectFormat";
import { createDocument } from "../../core/model/document";
import { nestedBlocksDxf, smallDxf } from "../../regression/fixtures";
import { DocumentSession } from "../../app/document/documentSession";
import { bindReference, reloadReference } from "../../app/document/references";
import { createLayout, setViewportLayerHidden } from "../../app/document/layouts";
import type { CadEntity, CadInsert, CadXrefState } from "../../types/cad";
import { referenceFromDxfBytes } from "../reference/loadReference";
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

  it("layouts (Phase 24) are saved and read back; a version 2 file opens with no layouts", () => {
    const content = richContent();
    const session = new DocumentSession(content.document);
    createLayout(session, { paper: "A2", orientation: "portrait", modelBounds: { min: { x: 0, y: 0 }, max: { x: 1000, y: 2000 } } });
    setViewportLayerHidden(session, "レイアウト1", "1", "設備", true);
    const saved = { ...content, document: session.document };
    const read = readProjectFile(buildProjectFile(saved, SOURCE).bytes);
    expect(read.content.document.layouts).toEqual(session.document.layouts);
    expect(documentSkeletonDifference(saved.document, { ...saved.document, layouts: [] })).toContain("レイアウト");
    // 版 2 のファイル(layouts は、いつも空の欄)は、移行して開く
    const json = JSON.parse(serializeProject(saved));
    const v2 = readProjectFile(packProject(JSON.stringify({ ...json, projectVersion: 2, layouts: [{ junk: true }] }), SOURCE));
    expect(v2.migratedFrom).toBe(2);
    expect(v2.content.document.layouts).toEqual([]);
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
    const read = readProjectFile(old, { migrations: { ...PROJECT_MIGRATIONS, 0: (raw) => ({ ...raw, projectVersion: 1 }) } });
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

// ---- 外部参照(Phase 23a。版 2) ----

const zipFiles = (files: Record<string, Uint8Array>) => zipSync(files);


/** 外部参照(線1本の DXF)を2か所に置いた図面(1つは非表示・ロック) */
function contentWithReference() {
  const content = { ...richContent(), source: null };
  const reference = referenceFromDxfBytes(new TextEncoder().encode(smallDxf()), "plan.dxf", false, "plan");
  const place = (id: string, x: number, xref: CadXrefState): CadEntity =>
    ({ id, type: "INSERT", layer: content.document.layers[0].name, color: "#ffffff", block: reference.block, position: { x, y: 0 }, rotation: 0.5, scale: 2, xref }) as CadEntity;
  const d = content.document;
  const document = {
    ...createDocument({
      layers: d.layers,
      entities: [...d.entities, place("x1", 100, { hidden: false, locked: false }), place("x2", 300, { hidden: true, locked: true })],
      lineTypes: d.lineTypes,
      ltScale: d.ltScale,
      groups: d.groups,
      blocks: d.blocks,
      references: [reference],
      pointStyle: d.pointStyle,
      importStats: d.importStats,
    }),
    nextNewId: d.nextNewId,
  };
  return { content: { ...content, document }, reference };
}

describe("external references in a project file (Phase 23a)", () => {
  it("the reference DXF is embedded as references/1.dxf; reading it back re-reads the contents and keeps the placements (state, position)", () => {
    const { content, reference } = contentWithReference();
    const built = buildProjectFile(content, null);
    const files = unzipSync(built.bytes);
    expect(Object.keys(files)).toEqual([PROJECT_ENTRY, "references/1.dxf"]);
    expect(files["references/1.dxf"]).toEqual(reference.bytes);
    const json = JSON.parse(new TextDecoder().decode(files[PROJECT_ENTRY]));
    expect(json.references).toEqual([{ name: "plan", fileName: "plan.dxf", fromDwg: false, byteLength: reference.bytes.byteLength, fingerprint: reference.fingerprint, entry: "references/1.dxf" }]);
    const read = readProjectFile(built.bytes);
    expect(read.notes).toEqual([]);
    const document = read.content.document;
    expect(document.references.map((item) => [item.name, item.fileName, item.block.entities.length])).toEqual([["plan", "plan.dxf", 1]]);
    const placed = document.entities.filter((e): e is CadInsert & CadEntity => e.type === "INSERT" && e.xref !== undefined);
    expect(placed.map((e) => [e.id, e.position.x, e.scale, e.rotation, e.xref])).toEqual([
      ["x1", 100, 2, 0.5, { hidden: false, locked: false }],
      ["x2", 300, 2, 0.5, { hidden: true, locked: true }],
    ]);
    // 置いた参照は、外部参照の表の中身を指す(同じオブジェクト)
    expect(placed[0].block).toBe(document.references[0].block);
    expect(placed[1].block).toBe(document.references[0].block);
    expect(JSON.parse(serializeProject(read.content))).toEqual(JSON.parse(serializeProject(content)));
  });

  it("a missing or resized reference entry is refused; a re-read that differs from the saved mark is opened with a note", () => {
    const { content } = contentWithReference();
    const files = unzipSync(buildProjectFile(content, null).bytes);
    const { ["references/1.dxf"]: _dropped, ...withoutReference } = files;
    void _dropped;
    expect(() => readProjectFile(zipFiles(withoutReference))).toThrow("外部参照「plan」の中身(references/1.dxf)がありません");
    expect(() => readProjectFile(zipFiles({ ...files, "references/1.dxf": new Uint8Array([1]) }))).toThrow("大きさ");
    const json = JSON.parse(new TextDecoder().decode(files[PROJECT_ENTRY]));
    json.references[0].fingerprint = "other";
    const read = readProjectFile(zipFiles({ ...files, [PROJECT_ENTRY]: strToU8(JSON.stringify(json)) }));
    expect(read.notes.join("\n")).toContain("保存したときと違う図形になりました");
  });

  it("a placement that names a reference not in the file is refused; a reference cannot sit inside a block", () => {
    const { content } = contentWithReference();
    const files = unzipSync(buildProjectFile(content, null).bytes);
    const json = JSON.parse(new TextDecoder().decode(files[PROJECT_ENTRY]));
    const noReferences = { ...json, references: [] };
    expect(() => readProjectFile(zipFiles({ [PROJECT_ENTRY]: strToU8(JSON.stringify(noReferences)) }))).toThrow("外部参照「plan」がありません");
    const inBlock = structuredClone(json);
    inBlock.model.blocks[0].entities.push(json.model.entities.find((e: { id: string }) => e.id === "x1"));
    expect(() => readProjectFile(zipFiles({ ...files, [PROJECT_ENTRY]: strToU8(JSON.stringify(inBlock)) }))).toThrow(ProjectReadError);
  });

  it("a version 1 file (no references) opens as version 2", () => {
    const json = JSON.parse(serializeProject(richContent()));
    const old = packProject(JSON.stringify({ ...json, projectVersion: 1, references: [] }), SOURCE);
    const read = readProjectFile(old);
    expect(read.migratedFrom).toBe(1);
    expect(read.content.document.references).toEqual([]);
  });
});

describe("saving after XRELOAD / XBIND (Phase 23b)", () => {
  it("a reloaded reference embeds the new file; reading it back shows the new contents at the same places", () => {
    const { content } = contentWithReference();
    const session = new DocumentSession(content.document);
    const loaded = referenceFromDxfBytes(new TextEncoder().encode(nestedBlocksDxf(1)), "plan_rev.dxf", false, "XREF");
    expect(reloadReference(session, "plan", loaded).ok).toBe(true);
    const built = buildProjectFile({ ...content, document: session.document }, null);
    expect(unzipSync(built.bytes)["references/1.dxf"]).toEqual(loaded.bytes);
    const read = readProjectFile(built.bytes);
    expect(read.notes).toEqual([]);
    const [reference] = read.content.document.references;
    expect([reference.name, reference.fileName, reference.fingerprint]).toEqual(["plan", "plan_rev.dxf", loaded.fingerprint]);
    const placed = read.content.document.entities.filter((e): e is CadInsert & CadEntity => e.type === "INSERT" && e.xref !== undefined);
    expect(placed.map((e) => [e.id, e.position.x, e.block === reference.block])).toEqual([
      ["x1", 100, true],
      ["x2", 300, true],
    ]);
  });

  it("a bound reference is saved as a block with its layers and plain inserts (no reference entry)", () => {
    const { content } = contentWithReference();
    const session = new DocumentSession(content.document);
    expect(bindReference(session, "plan").ok).toBe(true);
    const built = buildProjectFile({ ...content, document: session.document }, null);
    expect(Object.keys(unzipSync(built.bytes))).toEqual([PROJECT_ENTRY]);
    const document = readProjectFile(built.bytes).content.document;
    expect(document.references).toEqual([]);
    const block = document.blocks.find((item) => item.name === "plan");
    expect(block?.entities.map((entity) => entity.layer)).toEqual(["plan$0$0"]);
    expect(document.layers.some((layer) => layer.name === "plan$0$0")).toBe(true);
    const placed = document.entities.filter((e): e is CadInsert & CadEntity => e.type === "INSERT" && e.block === block);
    expect(placed.map((e) => [e.id, e.xref])).toEqual([
      ["x1", undefined],
      ["x2", undefined],
    ]);
  });
});

describe("limits when unpacking references (Phase 23a)", () => {
  it("more reference entries than references allowed is refused before unpacking", () => {
    const files: Record<string, Uint8Array> = { [PROJECT_ENTRY]: strToU8("{}") };
    for (let i = 1; i <= MAX_REFERENCES + 1; i++) files[`references/${i}.dxf`] = new Uint8Array([1]);
    expect(() => unpackProject(zipSync(files))).toThrow("外部参照の項目が多すぎます");
  });
});
