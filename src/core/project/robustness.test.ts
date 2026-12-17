// 壊れた入力への耐性(Phase 29): プロジェクトファイル・ブロックライブラリ・テンプレートを、種を固定した乱数で壊して読み込む。
// 守ること: 読めないときは、決まった種類のエラー(JsonFormatError・ProjectReadError)か {ok:false} で断る。
//           それ以外の例外・無限ループは起こさない。読めたときは、保存し直して読み直しても同じ(受け入れた内容が、自己矛盾していない)。
import { describe, expect, it } from "vitest";
import { builtinTemplateContent } from "../../app/document/builtinTemplates";
import { entryFromDocument, parseLibraryFile, serializeLibraryFile } from "../block/blockLibrary";
import { JsonFormatError } from "../model/entityJson";
import { buildProjectFile, ProjectReadError, readProjectFile } from "../../io/project/projectFile";
import { buildTemplateFile, readTemplateFile } from "../../io/project/templateFile";
import { parseProject, projectToJson, serializeProject } from "./projectFormat";
import { richContent } from "./projectTestData";

/** 種つきの乱数(mulberry32)。同じ種なら、いつも同じ壊し方になる */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Slot = { parent: Json[] | { [key: string]: Json }; key: string | number };

/** 木のすべての枝(親と鍵)を集める */
function collectSlots(root: Json, out: Slot[] = []): Slot[] {
  if (Array.isArray(root)) {
    root.forEach((child, i) => {
      out.push({ parent: root, key: i });
      collectSlots(child, out);
    });
  } else if (root !== null && typeof root === "object") {
    for (const key of Object.keys(root)) {
      out.push({ parent: root, key });
      collectSlots(root[key], out);
    }
  }
  return out;
}

const REPLACEMENTS: readonly (() => Json)[] = [
  () => null,
  () => "x",
  () => "",
  () => -1,
  () => 0,
  () => 1e308,
  () => -1e308,
  () => 1e-320,
  () => 2 ** 53,
  () => 0.5,
  () => [],
  () => ({}),
  () => true,
  () => "A".repeat(10_000),
];

/** 1か所を壊す(削除・置き換え・兄弟との入れ替え・複製) */
function mutate(root: Json, random: () => number): Json {
  const clone = JSON.parse(JSON.stringify(root)) as Json;
  const slots = collectSlots(clone);
  if (slots.length === 0) return clone;
  const slot = slots[Math.floor(random() * slots.length)];
  const kind = Math.floor(random() * 5);
  const { parent, key } = slot;
  if (kind === 0) {
    if (Array.isArray(parent)) parent.splice(key as number, 1);
    else delete (parent as { [key: string]: Json })[key as string];
  } else if (kind === 1 || kind === 2) {
    const value = REPLACEMENTS[Math.floor(random() * REPLACEMENTS.length)]();
    if (Array.isArray(parent)) parent[key as number] = value;
    else (parent as { [key: string]: Json })[key as string] = value;
  } else if (kind === 3 && Array.isArray(parent) && parent.length > 1) {
    const other = Math.floor(random() * parent.length);
    const keep = parent[key as number];
    parent[key as number] = parent[other];
    parent[other] = keep;
  } else if (Array.isArray(parent)) {
    parent.push(JSON.parse(JSON.stringify(parent[key as number] ?? null)) as Json);
  } else {
    const keys = Object.keys(parent);
    const other = keys[Math.floor(random() * keys.length)];
    (parent as { [key: string]: Json })[key as string] = (parent as { [key: string]: Json })[other];
  }
  return clone;
}

const sources = [
  { label: "rich drawing", content: () => ({ ...richContent(), source: null }) },
  { label: "conveyor template", content: () => builtinTemplateContent("conveyor3view") },
  { label: "factory template", content: () => builtinTemplateContent("factory") },
];

describe("project file robustness", () => {
  for (const source of sources) {
    it(`${source.label}: 1500 broken copies are refused with JsonFormatError or accepted as a self-consistent drawing`, () => {
      const base = projectToJson(source.content()) as Json;
      const random = rng(20261217);
      let accepted = 0;
      let refused = 0;
      const unexpected: string[] = [];
      for (let trial = 0; trial < 1500; trial++) {
        const broken = mutate(base, random);
        try {
          const parsed = parseProject(broken);
          accepted++;
          // 受け入れた内容は、保存して読み直しても同じ
          const text = serializeProject(parsed);
          const again = serializeProject(parseProject(JSON.parse(text)));
          if (again !== text) unexpected.push(`trial ${trial}: 受け入れた内容が、保存し直すと変わる`);
        } catch (error) {
          if (error instanceof JsonFormatError) refused++;
          else unexpected.push(`trial ${trial}: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
        }
      }
      expect(unexpected.slice(0, 5)).toEqual([]);
      // 壊し方が、読み込みの検査に届いている(どれも受け入れてしまう・どれも断る、にはなっていない)
      expect(refused).toBeGreaterThan(100);
      expect(accepted + refused).toBe(1500);
    }, 120_000);
  }
});

describe("project file bytes robustness", () => {
  it("random byte damage to a project file is refused with ProjectReadError (or reads back as the same drawing)", () => {
    const content = { ...richContent(), source: null };
    const bytes = buildProjectFile(content, null).bytes;
    const reference = serializeProject(readProjectFile(bytes).content);
    const random = rng(7);
    const unexpected: string[] = [];
    for (let trial = 0; trial < 300; trial++) {
      const damaged = bytes.slice();
      const flips = 1 + Math.floor(random() * 4);
      for (let i = 0; i < flips; i++) damaged[Math.floor(random() * damaged.length)] ^= 1 << Math.floor(random() * 8);
      const cut = random() < 0.2 ? damaged.slice(0, Math.floor(random() * damaged.length)) : damaged;
      try {
        const read = readProjectFile(cut);
        // 読めたなら、元と同じ内容(壊れた所が、内容に影響しない場所だった)
        if (serializeProject(read.content) !== reference) unexpected.push(`trial ${trial}: 壊れたファイルが、別の内容として読めた`);
      } catch (error) {
        if (!(error instanceof ProjectReadError)) unexpected.push(`trial ${trial}: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
      }
    }
    expect(unexpected.slice(0, 5)).toEqual([]);
  }, 120_000);

  it("the same for a template file", () => {
    const bytes = buildTemplateFile(builtinTemplateContent("conveyor3view"));
    const random = rng(11);
    const unexpected: string[] = [];
    for (let trial = 0; trial < 200; trial++) {
      const damaged = bytes.slice();
      for (let i = 0; i < 1 + Math.floor(random() * 3); i++) damaged[Math.floor(random() * damaged.length)] ^= 1 << Math.floor(random() * 8);
      try {
        readTemplateFile(damaged);
      } catch (error) {
        if (!(error instanceof ProjectReadError)) unexpected.push(`trial ${trial}: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
      }
    }
    expect(unexpected.slice(0, 5)).toEqual([]);
  }, 120_000);
});

describe("block library file robustness", () => {
  it("broken copies of a library file never throw: they are refused with ok:false or accepted and serialized again", () => {
    const content = richContent();
    const entry = entryFromDocument(content.document, "Conv", "2026-12-17T00:00:00.000Z");
    expect(entry).not.toBeNull();
    const text = serializeLibraryFile([entry!], "2026-12-17T00:00:00.000Z");
    const base = JSON.parse(text) as Json;
    const random = rng(99);
    const unexpected: string[] = [];
    let refused = 0;
    for (let trial = 0; trial < 1500; trial++) {
      const broken = JSON.stringify(mutate(base, random));
      try {
        const result = parseLibraryFile(broken);
        if (result.ok) {
          const again = parseLibraryFile(serializeLibraryFile(result.entries, "2026-12-17T00:00:00.000Z"));
          if (!again.ok) unexpected.push(`trial ${trial}: 受け入れた内容が、保存し直すと読めない(${again.error})`);
        } else refused++;
      } catch (error) {
        unexpected.push(`trial ${trial}: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
      }
    }
    expect(unexpected.slice(0, 5)).toEqual([]);
    expect(refused).toBeGreaterThan(50);
    // JSON ですらないもの
    for (const bad of ["", "{", "null", "[]", "123", "\u0000", "{\"format\":1}"]) expect(parseLibraryFile(bad).ok).toBe(false);
  }, 120_000);
});
