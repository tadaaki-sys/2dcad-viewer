// TrueType フォント(glyf の形の .ttf)の読み取りと、PDF に埋め込むための部分フォントの作成(Phase 25)。
// 使う文字だけの PDF にするため、使わないグリフの形を空にした(グリフの番号は変えない)フォントを作る。
// 番号を変えないので、PDF の CIDToGIDMap(文字の番号 → グリフの番号)には、元のフォントの番号をそのまま書ける。
// ライブラリは使わない(読むのは、埋め込みに要る表だけ)。外から来たデータなので、範囲を確かめながら読む。

export class FontFormatError extends Error {}

type TableEntry = { offset: number; length: number };

/** 読み取ったフォント */
export type TrueTypeFont = {
  readonly bytes: Uint8Array;
  readonly unitsPerEm: number;
  readonly ascender: number;
  readonly descender: number;
  readonly numGlyphs: number;
  readonly bbox: readonly [number, number, number, number];
  /** PostScript 名(name 表の 6 番。無ければ "Font") */
  readonly postScriptName: string;
  /** 文字(Unicode のコードポイント)→ グリフの番号。無ければ 0(.notdef) */
  glyphOf: (codePoint: number) => number;
  /** グリフの送り幅(フォントの単位) */
  advanceOf: (glyph: number) => number;
};

const tag = (bytes: Uint8Array, at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);

export function parseTrueType(bytes: Uint8Array): TrueTypeFont {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const need = (offset: number, length: number, what: string) => {
    if (!(offset >= 0 && length >= 0 && offset + length <= bytes.byteLength)) throw new FontFormatError(`フォントの ${what} が壊れています`);
  };
  need(0, 12, "見出し");
  const version = view.getUint32(0);
  if (version !== 0x00010000 && version !== 0x74727565) throw new FontFormatError("TrueType のフォントではありません");
  const numTables = view.getUint16(4);
  need(12, numTables * 16, "表の一覧");
  const tables = new Map<string, TableEntry>();
  for (let i = 0; i < numTables; i++) {
    const at = 12 + i * 16;
    const entry = { offset: view.getUint32(at + 8), length: view.getUint32(at + 12) };
    need(entry.offset, entry.length, tag(bytes, at));
    tables.set(tag(bytes, at), entry);
  }
  const table = (name: string): TableEntry => {
    const entry = tables.get(name);
    if (entry === undefined) throw new FontFormatError(`フォントに ${name} の表がありません`);
    return entry;
  };
  for (const name of ["head", "hhea", "maxp", "hmtx", "loca", "glyf", "cmap"]) table(name);

  const head = table("head").offset;
  need(head, 54, "head");
  const unitsPerEm = view.getUint16(head + 18);
  if (!(unitsPerEm >= 16 && unitsPerEm <= 16384)) throw new FontFormatError("フォントの unitsPerEm が正しくありません");
  const bbox = [view.getInt16(head + 36), view.getInt16(head + 38), view.getInt16(head + 40), view.getInt16(head + 42)] as const;
  const longLoca = view.getInt16(head + 50) === 1;
  const hhea = table("hhea").offset;
  need(hhea, 36, "hhea");
  const ascender = view.getInt16(hhea + 4);
  const descender = view.getInt16(hhea + 6);
  const numberOfHMetrics = view.getUint16(hhea + 34);
  const maxp = table("maxp").offset;
  need(maxp, 6, "maxp");
  const numGlyphs = view.getUint16(maxp + 4);
  if (numGlyphs === 0 || numberOfHMetrics === 0 || numberOfHMetrics > numGlyphs) throw new FontFormatError("フォントのグリフの数が正しくありません");
  const hmtx = table("hmtx");
  if (hmtx.length < numberOfHMetrics * 4) throw new FontFormatError("フォントの hmtx が短すぎます");
  const loca = table("loca");
  if (loca.length < (numGlyphs + 1) * (longLoca ? 4 : 2)) throw new FontFormatError("フォントの loca が短すぎます");

  const advanceOf = (glyph: number): number => {
    const index = Math.min(Math.max(0, glyph), numberOfHMetrics - 1);
    return view.getUint16(hmtx.offset + index * 4);
  };

  return {
    bytes,
    unitsPerEm,
    ascender,
    descender,
    numGlyphs,
    bbox,
    postScriptName: readPostScriptName(bytes, view, tables.get("name")) ?? "Font",
    glyphOf: createCmapLookup(view, table("cmap"), numGlyphs),
    advanceOf,
  };
}

/** name 表の PostScript 名(6 番。Windows の UTF-16 か、Mac の 1 バイト)。PDF の名前に使えない文字は除く */
function readPostScriptName(bytes: Uint8Array, view: DataView, entry: TableEntry | undefined): string | null {
  if (entry === undefined || entry.length < 6) return null;
  const count = view.getUint16(entry.offset + 2);
  const strings = entry.offset + view.getUint16(entry.offset + 4);
  for (let i = 0; i < count; i++) {
    const at = entry.offset + 6 + i * 12;
    if (at + 12 > entry.offset + entry.length) break;
    if (view.getUint16(at + 6) !== 6) continue;
    const platform = view.getUint16(at);
    const length = view.getUint16(at + 8);
    const start = strings + view.getUint16(at + 10);
    if (start + length > bytes.byteLength) continue;
    let text = "";
    if (platform === 3 || platform === 0) for (let k = 0; k + 1 < length; k += 2) text += String.fromCharCode(view.getUint16(start + k));
    else for (let k = 0; k < length; k++) text += String.fromCharCode(bytes[start + k]);
    const cleaned = text.replace(/[^A-Za-z0-9\-_.]/g, "").slice(0, 63);
    if (cleaned !== "") return cleaned;
  }
  return null;
}

/** cmap(形式 12 か 4)から、文字 → グリフの番号を引く関数を作る */
function createCmapLookup(view: DataView, entry: TableEntry, numGlyphs: number): (codePoint: number) => number {
  const base = entry.offset;
  const count = view.getUint16(base + 2);
  let format12 = -1;
  let format4 = -1;
  for (let i = 0; i < count; i++) {
    const at = base + 4 + i * 8;
    if (at + 8 > base + entry.length) break;
    const platform = view.getUint16(at);
    const encoding = view.getUint16(at + 2);
    const sub = base + view.getUint32(at + 4);
    if (sub + 4 > view.byteLength) continue;
    const format = view.getUint16(sub);
    if (format === 12 && ((platform === 3 && encoding === 10) || (platform === 0 && (encoding === 4 || encoding === 6)))) format12 = sub;
    if (format === 4 && ((platform === 3 && encoding === 1) || (platform === 0 && encoding <= 3)) && format4 < 0) format4 = sub;
  }
  const valid = (glyph: number) => (glyph > 0 && glyph < numGlyphs ? glyph : 0);
  if (format12 >= 0) {
    const groups = view.getUint32(format12 + 12);
    if (format12 + 16 + groups * 12 > view.byteLength) throw new FontFormatError("フォントの cmap が壊れています");
    return (codePoint) => {
      let low = 0;
      let high = groups - 1;
      while (low <= high) {
        const mid = (low + high) >> 1;
        const at = format12 + 16 + mid * 12;
        const start = view.getUint32(at);
        const end = view.getUint32(at + 4);
        if (codePoint < start) high = mid - 1;
        else if (codePoint > end) low = mid + 1;
        else return valid(view.getUint32(at + 8) + (codePoint - start));
      }
      return 0;
    };
  }
  if (format4 >= 0) {
    const segCount = view.getUint16(format4 + 6) / 2;
    const ends = format4 + 14;
    const starts = ends + segCount * 2 + 2;
    const deltas = starts + segCount * 2;
    const ranges = deltas + segCount * 2;
    if (ranges + segCount * 2 > view.byteLength) throw new FontFormatError("フォントの cmap が壊れています");
    return (codePoint) => {
      if (codePoint > 0xffff) return 0;
      for (let i = 0; i < segCount; i++) {
        if (codePoint > view.getUint16(ends + i * 2)) continue;
        const start = view.getUint16(starts + i * 2);
        if (codePoint < start) return 0;
        const delta = view.getInt16(deltas + i * 2);
        const rangeOffset = view.getUint16(ranges + i * 2);
        if (rangeOffset === 0) return valid((codePoint + delta) & 0xffff);
        const at = ranges + i * 2 + rangeOffset + (codePoint - start) * 2;
        if (at + 2 > view.byteLength) return 0;
        const glyph = view.getUint16(at);
        return glyph === 0 ? 0 : valid((glyph + delta) & 0xffff);
      }
      return 0;
    };
  }
  throw new FontFormatError("フォントに、使える cmap(形式 4・12)がありません");
}

// ---- 部分フォント ----

/** 埋め込みに使う表(cmap・name などは、PDF の CIDFontType2 では使わないので入れない) */
const SUBSET_TABLES = ["cvt ", "fpgm", "glyf", "head", "hhea", "hmtx", "loca", "maxp", "prep"];

/**
 * 使うグリフ(と、複合グリフの部品)だけに形を残した、フォントのバイト列。グリフの番号は変えない(使わないグリフは、形の無い空のグリフ)。
 * 0 番(.notdef)は、いつも残す。
 */
export function subsetTrueType(font: TrueTypeFont, used: ReadonlySet<number>): Uint8Array {
  const { bytes } = font;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tables = new Map<string, TableEntry>();
  const numTables = view.getUint16(4);
  for (let i = 0; i < numTables; i++) {
    const at = 12 + i * 16;
    tables.set(tag(bytes, at), { offset: view.getUint32(at + 8), length: view.getUint32(at + 12) });
  }
  const head = tables.get("head") as TableEntry;
  const longLoca = view.getInt16(head.offset + 50) === 1;
  const loca = (tables.get("loca") as TableEntry).offset;
  const glyf = tables.get("glyf") as TableEntry;
  const glyphRange = (glyph: number): [number, number] => {
    const start = longLoca ? view.getUint32(loca + glyph * 4) : view.getUint16(loca + glyph * 2) * 2;
    const end = longLoca ? view.getUint32(loca + glyph * 4 + 4) : view.getUint16(loca + glyph * 2 + 2) * 2;
    if (!(start <= end && end <= glyf.length)) throw new FontFormatError(`フォントのグリフ ${glyph} の位置が壊れています`);
    return [glyf.offset + start, glyf.offset + end];
  };

  // 複合グリフの部品をたどって、残すグリフを決める
  // .notdef(0 番)は、いつも残す(複合グリフなら部品も)。たどったグリフは keep に入れるので、部品の循環でも止まる
  const keep = new Set<number>();
  const stack = [0, ...[...used].filter((glyph) => glyph >= 0 && glyph < font.numGlyphs)];
  while (stack.length > 0) {
    const glyph = stack.pop() as number;
    if (keep.has(glyph)) continue;
    keep.add(glyph);
    const [start, end] = glyphRange(glyph);
    if (end - start < 10 || view.getInt16(start) >= 0) continue;
    let at = start + 10;
    for (let guard = 0; guard < 1000 && at + 4 <= end; guard++) {
      const flags = view.getUint16(at);
      const component = view.getUint16(at + 2);
      if (component >= font.numGlyphs) throw new FontFormatError(`フォントのグリフ ${glyph} の部品の番号が正しくありません`);
      if (!keep.has(component)) stack.push(component);
      at += 4 + (flags & 0x0001 ? 4 : 2) + (flags & 0x0008 ? 2 : flags & 0x0040 ? 4 : flags & 0x0080 ? 8 : 0);
      if (!(flags & 0x0020)) break;
    }
  }

  // 新しい glyf と loca(長い形)
  const sorted = [...keep].sort((a, b) => a - b);
  let glyfLength = 0;
  for (const glyph of sorted) {
    const [start, end] = glyphRange(glyph);
    glyfLength += (end - start + 3) & ~3;
  }
  const newGlyf = new Uint8Array(glyfLength);
  const newLoca = new DataView(new ArrayBuffer((font.numGlyphs + 1) * 4));
  let cursor = 0;
  let next = 0;
  for (let glyph = 0; glyph < font.numGlyphs; glyph++) {
    newLoca.setUint32(glyph * 4, cursor);
    if (next < sorted.length && sorted[next] === glyph) {
      const [start, end] = glyphRange(glyph);
      newGlyf.set(bytes.subarray(start, end), cursor);
      cursor += (end - start + 3) & ~3;
      next++;
    }
  }
  newLoca.setUint32(font.numGlyphs * 4, cursor);

  const newHead = bytes.slice(head.offset, head.offset + head.length);
  const headView = new DataView(newHead.buffer);
  headView.setUint32(8, 0); // checkSumAdjustment(あとで入れる)
  headView.setInt16(50, 1); // loca は長い形

  const parts = new Map<string, Uint8Array>();
  for (const name of SUBSET_TABLES) {
    if (name === "glyf") parts.set(name, newGlyf);
    else if (name === "loca") parts.set(name, new Uint8Array(newLoca.buffer));
    else if (name === "head") parts.set(name, newHead);
    else {
      const entry = tables.get(name);
      if (entry !== undefined) parts.set(name, bytes.subarray(entry.offset, entry.offset + entry.length));
    }
  }
  return assembleFont(parts, headView);
}

function checksum(data: Uint8Array): number {
  let sum = 0;
  const padded = (data.length + 3) & ~3;
  for (let i = 0; i < padded; i += 4) {
    const value = ((data[i] ?? 0) << 24) | ((data[i + 1] ?? 0) << 16) | ((data[i + 2] ?? 0) << 8) | (data[i + 3] ?? 0);
    sum = (sum + (value >>> 0)) >>> 0;
  }
  return sum;
}

/** 表を並べて、フォントのファイルにする(表は名前の順。各表は 4 バイト境界に揃える) */
function assembleFont(parts: Map<string, Uint8Array>, headView: DataView): Uint8Array {
  const names = [...parts.keys()].sort();
  const count = names.length;
  let size = 12 + count * 16;
  for (const name of names) size += ((parts.get(name) as Uint8Array).length + 3) & ~3;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let entrySelector = 0;
  while (1 << (entrySelector + 1) <= count) entrySelector++;
  const searchRange = (1 << entrySelector) * 16;
  view.setUint32(0, 0x00010000);
  view.setUint16(4, count);
  view.setUint16(6, searchRange);
  view.setUint16(8, entrySelector);
  view.setUint16(10, count * 16 - searchRange);
  let offset = 12 + count * 16;
  let headOffset = -1;
  names.forEach((name, i) => {
    const data = parts.get(name) as Uint8Array;
    const at = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[at + k] = name.charCodeAt(k);
    view.setUint32(at + 4, checksum(data));
    view.setUint32(at + 8, offset);
    view.setUint32(at + 12, data.length);
    out.set(data, offset);
    if (name === "head") headOffset = offset;
    offset += (data.length + 3) & ~3;
  });
  // フォント全体のチェックサムの調整値(head の checkSumAdjustment)
  if (headOffset >= 0) {
    const adjustment = (0xb1b0afba - checksum(out)) >>> 0;
    view.setUint32(headOffset + 8, adjustment);
    headView.setUint32(8, adjustment);
  }
  return out;
}
