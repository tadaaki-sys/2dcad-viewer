// DXF に書く文字列の符号化(Phase 22)。2007版(AC1021)以降は UTF-8、それより前は $DWGCODEPAGE の文字コード。
// UTF-8 以外の文字コードは、ブラウザの TextDecoder(読み込みと同じ解読表)から逆引きの表を作って符号化する(ライブラリを足さない)。
// 表に無い文字は、AutoCAD の書き方 \U+XXXX(UTF-16 の単位ごと)で書く。読み込み側(dxfEncoding.ts)も、この書き方を解読する。
import type { DxfStringEncoder } from "./dxfGroups";

const utf8 = new TextEncoder();
const tableCache = new Map<string, Map<string, Uint8Array>>();

/** 符号化できない文字の書き方(AutoCAD と同じ。16進数は大文字4桁) */
export function unicodeEscape(char: string): string {
  let out = "";
  for (let i = 0; i < char.length; i++) out += `\\U+${char.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0")}`;
  return out;
}

/**
 * 1バイト・2バイトの並びを、すべて解読して、文字 → バイト列の表を作る。同じ文字になる並びが複数あるときは、最初に見つかったもの
 * (Shift_JIS では、NEC 選定 IBM 拡張文字[先頭 0xED・0xEE]より、IBM 拡張文字[0xFA〜0xFC]を優先する。WHATWG の符号化と同じ)。
 */
function buildTable(label: string): Map<string, Uint8Array> {
  const decoder = new TextDecoder(label);
  const table = new Map<string, Uint8Array>();
  const put = (bytes: number[]): void => {
    const text = decoder.decode(Uint8Array.from(bytes));
    // 1文字(サロゲートペアを含む)に解読され、置き換え文字でないものだけ
    if (text.length === 0 || text.includes("�") || [...text].length !== 1) return;
    if (!table.has(text)) table.set(text, Uint8Array.from(bytes));
  };
  for (let b = 0; b < 0x100; b++) put([b]);
  const leads: number[] = [];
  for (let lead = 0x81; lead <= 0xfe; lead++) if (lead !== 0xed && lead !== 0xee) leads.push(lead);
  leads.push(0xed, 0xee);
  for (const lead of leads) {
    // 1バイトで1文字になる先頭(半角カナなど)は、2バイトの先頭ではない
    if (table.has(decoder.decode(Uint8Array.of(lead)))) continue;
    for (let trail = 0x40; trail <= 0xfe; trail++) put([lead, trail]);
  }
  return table;
}

function tableFor(label: string): Map<string, Uint8Array> {
  let table = tableCache.get(label);
  if (table === undefined) {
    table = buildTable(label);
    tableCache.set(label, table);
  }
  return table;
}

/** 文字コード(TextDecoder の名前。"utf-8"・"shift-jis" など)で、文字列を符号化する関数を作る */
export function createDxfStringEncoder(label: string): DxfStringEncoder {
  const normalized = label.toLowerCase();
  if (normalized === "utf-8" || normalized === "utf8") return (text) => utf8.encode(text);
  const table = tableFor(normalized);
  return (text) => {
    const bytes: number[] = [];
    for (const char of text) {
      const code = char.codePointAt(0) ?? 0;
      // ASCII は、どの文字コードでも同じ(\U+ の書き方そのものも含む)
      if (code < 0x80) {
        bytes.push(code);
        continue;
      }
      const mapped = table.get(char);
      if (mapped !== undefined) for (const b of mapped) bytes.push(b);
      else for (const b of utf8.encode(unicodeEscape(char))) bytes.push(b);
    }
    return Uint8Array.from(bytes);
  };
}

/** 文字列が、その文字コードで、\U+ を使わずに書けるか(書けない文字があれば false) */
export function isEncodable(label: string, text: string): boolean {
  const normalized = label.toLowerCase();
  if (normalized === "utf-8" || normalized === "utf8") return true;
  const table = tableFor(normalized);
  for (const char of text) if ((char.codePointAt(0) ?? 0) >= 0x80 && !table.has(char)) return false;
  return true;
}
