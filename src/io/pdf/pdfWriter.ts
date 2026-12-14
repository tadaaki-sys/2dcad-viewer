// PDF ファイルの組み立て(Phase 25)。オブジェクト・ストリーム(Flate で圧縮)・相互参照表・トレーラーを書く。
// ページの中身(描く命令)は plotSheet.ts が作る。日本語の文字は、部分フォント(trueType.ts)を Type0 / CIDFontType2 として埋め込む。
import { zlibSync } from "fflate";
import { subsetTrueType } from "./trueType";
import type { TrueTypeFont } from "./trueType";

const encoder = new TextEncoder();

/** PDF の数(小数 4 桁まで。指数の形にしない) */
export function pdfNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 10000) / 10000;
  if (Object.is(rounded, -0) || rounded === 0) return "0";
  let text = rounded.toFixed(4);
  text = text.replace(/\.?0+$/, "");
  return text;
}

/** 文字列を PDF の文字列にする(ASCII はそのまま・括弧などは逃がす。ほかは UTF-16BE の 16 進) */
export function pdfTextString(text: string): string {
  if (/^[\x20-\x7e]*$/.test(text)) return `(${text.replace(/([\\()])/g, "\\$1")})`;
  let hex = "FEFF";
  for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
  return `<${hex}>`;
}

/**
 * フォントに無い文字の、代わりに使う文字。⌀(直径。DXF の %%c)は BIZ UDゴシックに無いので、形の近い Ø(半角)で描く
 * (画面の字幅の見積もりでも、⌀ は半角の幅)
 */
const GLYPH_FALLBACKS: ReadonlyMap<number, number> = new Map([[0x2300, 0x00d8]]);

/** 埋め込むフォントと、使ったグリフ(グリフの番号 → その文字)。ページの中身を作りながら記録する */
/**
 * 使った文字と、PDF の中での文字の番号(CID)。CID は文字ごとに 1 から振る(0 = .notdef)。
 * グリフの番号をそのまま CID にすると、同じグリフを使う 2 つの文字(⌀ と Ø など)のコピー・検索が、片方の文字になるため
 */
export class PdfFontUsage {
  /** 文字 → CID */
  readonly cids = new Map<string, number>();
  /** CID → グリフの番号(0 番は .notdef) */
  readonly cidToGlyph: number[] = [0];
  /** 文字を 1 つでも書いたか(フォントに無い文字だけでも、フォントは要る) */
  used = false;
  readonly font: TrueTypeFont;
  constructor(font: TrueTypeFont) {
    this.font = font;
  }

  /** 文字のグリフの番号(無ければ代わりの文字のグリフ。それも無ければ 0 = .notdef) */
  glyphFor(char: string): number {
    const code = char.codePointAt(0) ?? 0;
    const glyph = this.font.glyphOf(code);
    if (glyph !== 0) return glyph;
    const fallback = GLYPH_FALLBACKS.get(code);
    return fallback === undefined ? 0 : this.font.glyphOf(fallback);
  }

  /** 文字列を、CID の 16 進(Identity-H の 2 バイト)にする。幅の合計(フォントの単位)も返す */
  encode(text: string): { hex: string; advance: number } {
    let hex = "";
    let advance = 0;
    for (const char of text) {
      this.used = true;
      const glyph = this.glyphFor(char);
      let cid = 0;
      if (glyph !== 0) {
        const known = this.cids.get(char);
        if (known !== undefined) cid = known;
        else if (this.cidToGlyph.length <= 0xffff) {
          cid = this.cidToGlyph.length;
          this.cids.set(char, cid);
          this.cidToGlyph.push(glyph);
        }
      }
      hex += cid.toString(16).padStart(4, "0");
      advance += this.font.advanceOf(cid === 0 ? 0 : glyph);
    }
    return { hex, advance };
  }

  /** 埋め込むグリフの数(.notdef を含む) */
  get glyphCount(): number {
    return new Set(this.cidToGlyph).size;
  }
}

type PdfObject = { id: number; body: Uint8Array };

export type PdfPage = { widthPt: number; heightPt: number; content: string };

export type PdfBuildInput = {
  title: string;
  pages: readonly PdfPage[];
  font: PdfFontUsage | null;
  /** 作成日時(テストで固定するため。省略すると、いま) */
  date?: Date;
  /** 圧縮の強さ(0〜9。既定 6) */
  level?: number;
};

/** PDF のバイト列を作る */
export function buildPdf(input: PdfBuildInput): Uint8Array {
  const level = (input.level ?? 6) as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  const objects: PdfObject[] = [];
  let nextId = 1;
  const reserve = () => nextId++;
  const put = (id: number, body: string | Uint8Array) => objects.push({ id, body: typeof body === "string" ? encoder.encode(body) : body });
  const stream = (id: number, dict: string, data: Uint8Array, compress = true) => {
    const payload = compress ? zlibSync(data, { level }) : data;
    const head = encoder.encode(`<< ${dict}${compress ? " /Filter /FlateDecode" : ""} /Length ${payload.length} >>\nstream\n`);
    const tail = encoder.encode("\nendstream");
    const body = new Uint8Array(head.length + payload.length + tail.length);
    body.set(head, 0);
    body.set(payload, head.length);
    body.set(tail, head.length + payload.length);
    put(id, body);
  };

  const catalogId = reserve();
  const pagesId = reserve();
  const infoId = reserve();
  const usedFont = input.font !== null && input.font.used ? input.font : null;
  const fontId = usedFont === null ? 0 : reserve();

  const pageIds: number[] = [];
  for (const page of input.pages) {
    const pageId = reserve();
    const contentId = reserve();
    pageIds.push(pageId);
    const resources = fontId === 0 ? "<< >>" : `<< /Font << /F1 ${fontId} 0 R >> >>`;
    put(pageId, `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pdfNumber(page.widthPt)} ${pdfNumber(page.heightPt)}] /Resources ${resources} /Contents ${contentId} 0 R >>`);
    stream(contentId, "", encoder.encode(page.content));
  }
  put(catalogId, `<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  put(pagesId, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`);
  const date = input.date ?? new Date();
  const stamp = `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  put(infoId, `<< /Title ${pdfTextString(input.title)} /Producer (2D CAD Viewer) /Creator (2D CAD Viewer) /CreationDate (${stamp}) >>`);

  if (usedFont !== null) writeFont(usedFont, fontId, reserve, put, stream);

  return serialize(objects, nextId, catalogId, infoId);
}

const pad = (value: number) => String(value).padStart(2, "0");

/** 部分フォントの名前に付ける 6 文字の印(使ったグリフから決める。同じ中身なら同じ印) */
function subsetTag(glyphs: Iterable<number>): string {
  let hash = 2166136261;
  for (const glyph of glyphs) {
    hash ^= glyph;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  let tag = "";
  for (let i = 0; i < 6; i++) {
    tag += String.fromCharCode(65 + (hash % 26));
    hash = Math.floor(hash / 26) + i * 7919;
  }
  return tag;
}

function writeFont(
  usage: PdfFontUsage,
  fontId: number,
  reserve: () => number,
  put: (id: number, body: string | Uint8Array) => void,
  stream: (id: number, dict: string, data: Uint8Array, compress?: boolean) => void,
): void {
  const { font } = usage;
  const glyphs = [...new Set(usage.cidToGlyph)].sort((a, b) => a - b);
  const baseFont = `${subsetTag(usage.cidToGlyph)}+${font.postScriptName}`;
  const scale = 1000 / font.unitsPerEm;
  const cidFontId = reserve();
  const descriptorId = reserve();
  const fileId = reserve();
  const toUnicodeId = reserve();
  const cidToGidId = reserve();

  // 幅: [0 [CID 0, 1, 2 … の幅]](1000 分の 1 em)。CID は 0 から続いている
  const widths = `0 [${usage.cidToGlyph.map((glyph) => Math.round(font.advanceOf(glyph) * scale)).join(" ")}]`;
  put(fontId, `<< /Type /Font /Subtype /Type0 /BaseFont /${baseFont} /Encoding /Identity-H /DescendantFonts [${cidFontId} 0 R] /ToUnicode ${toUnicodeId} 0 R >>`);
  put(
    cidFontId,
    `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${baseFont} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptorId} 0 R /DW 1000 /W [${widths}] /CIDToGIDMap ${cidToGidId} 0 R >>`,
  );
  const [x0, y0, x1, y1] = font.bbox.map((value) => Math.round(value * scale));
  const ascent = Math.round(font.ascender * scale);
  const descent = Math.round(font.descender * scale);
  put(
    descriptorId,
    `<< /Type /FontDescriptor /FontName /${baseFont} /Flags 4 /FontBBox [${x0} ${y0} ${x1} ${y1}] /ItalicAngle 0 /Ascent ${ascent} /Descent ${descent} /CapHeight ${ascent} /StemV 80 /FontFile2 ${fileId} 0 R >>`,
  );
  const subset = subsetTrueType(font, new Set(glyphs));
  stream(fileId, `/Length1 ${subset.length}`, subset);
  // CID → グリフの番号(CID ごとに 2 バイト、大きい桁が先)
  const map = new Uint8Array(usage.cidToGlyph.length * 2);
  usage.cidToGlyph.forEach((glyph, cid) => {
    map[cid * 2] = glyph >> 8;
    map[cid * 2 + 1] = glyph & 0xff;
  });
  stream(cidToGidId, "", map);
  stream(toUnicodeId, "", encoder.encode(toUnicodeCMap(usage.cids)));
}

/** 文字のコピー・検索のための ToUnicode(CID → 文字) */
function toUnicodeCMap(cids: ReadonlyMap<string, number>): string {
  const entries = [...cids.entries()].map(([char, cid]): [number, string] => [cid, char]).sort((a, b) => a[0] - b[0]);
  const lines: string[] = [];
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100);
    lines.push(`${chunk.length} beginbfchar`);
    for (const [glyph, char] of chunk) {
      let utf16 = "";
      for (let k = 0; k < char.length; k++) utf16 += char.charCodeAt(k).toString(16).padStart(4, "0");
      lines.push(`<${glyph.toString(16).padStart(4, "0")}> <${utf16}>`);
    }
    lines.push("endbfchar");
  }
  return [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<0000> <FFFF>",
    "endcodespacerange",
    ...lines,
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
  ].join("\n");
}

/** オブジェクトを番号の順に並べ、相互参照表とトレーラーを付ける */
function serialize(objects: readonly PdfObject[], size: number, rootId: number, infoId: number): Uint8Array {
  const sorted = [...objects].sort((a, b) => a.id - b.id);
  // 2 行目は、バイナリを含む印(0x80 以上の 4 バイト)。TextEncoder は UTF-8 にするので、直接バイトで書く
  const head = new Uint8Array([...encoder.encode("%PDF-1.7\n%"), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
  const chunks: Uint8Array[] = [head];
  const offsets = new Array<number>(size).fill(0);
  let position = head.length;
  for (const object of sorted) {
    offsets[object.id] = position;
    const open = encoder.encode(`${object.id} 0 obj\n`);
    const close = encoder.encode("\nendobj\n");
    chunks.push(open, object.body, close);
    position += open.length + object.body.length + close.length;
  }
  const xref = [`xref\n0 ${size}\n`, "0000000000 65535 f \n"];
  for (let id = 1; id < size; id++) xref.push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  xref.push(`trailer\n<< /Size ${size} /Root ${rootId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${position}\n%%EOF\n`);
  chunks.push(encoder.encode(xref.join("")));
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
