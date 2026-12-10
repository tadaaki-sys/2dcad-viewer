// DXF の記録(グループコードと値の行の対の並び)を、バイト列のまま読み書きする(Phase 22)。
// 元の記録を書き換えるときも、触らないグループは、元の行のバイト列(空白・改行の書き方を含む)をそのまま残す。
// 新しく作るグループは、値を文字列で持ち、書くときに図面の文字コードで符号化する。

const NEWLINE = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const SPACE = 0x20;
const TAB = 0x09;
const MINUS = 0x2d;

/** 1つのグループ。raw があれば、元のファイルの「コードの行+値の行」そのもの(改行を含む)。無ければ、value を書く */
export type DxfGroup = {
  readonly code: number;
  /** 値の文字列。元の行から読んだグループでは、値の行(前後の空白を除く)を latin1 で読んだもの(数値・ハンドルの読み取り用) */
  readonly value: string;
  /** 元のファイルの行のバイト列(コードの行の先頭から、値の行の改行の後まで)。新しいグループには無い */
  readonly raw?: Uint8Array;
};

/** 文字列を、図面の文字コードのバイト列にする */
export type DxfStringEncoder = (text: string) => Uint8Array;

function trimRange(bytes: Uint8Array, start: number, end: number): [number, number] {
  let s = start;
  let e = end;
  while (s < e && (bytes[s] === SPACE || bytes[s] === TAB)) s++;
  while (e > s && (bytes[e - 1] === SPACE || bytes[e - 1] === TAB || bytes[e - 1] === CARRIAGE_RETURN)) e--;
  return [s, e];
}

function latin1(bytes: Uint8Array, start: number, end: number): string {
  let text = "";
  for (let i = start; i < end; i++) text += String.fromCharCode(bytes[i]);
  return text;
}

/** グループコードの行を整数として読む(索引 rawIndex と同じ解釈)。整数でなければ NaN */
function codeOf(bytes: Uint8Array, start: number, end: number): number {
  const [s, e] = trimRange(bytes, start, end);
  let i = s;
  let negative = false;
  if (i < e && bytes[i] === MINUS) {
    negative = true;
    i++;
  }
  if (i >= e || e - i > 6) return Number.NaN;
  let value = 0;
  for (; i < e; i++) {
    const c = bytes[i];
    if (c < 0x30 || c > 0x39) return Number.NaN;
    value = value * 10 + (c - 0x30);
  }
  return negative ? -value : value;
}

/**
 * 記録のバイト列を、グループの並びにする。グループコードの行が整数でない・値の行が無いときは、例外
 * (書き出しは、構造に問題が無い図面だけを対象にするので、ここで見つかるのは、取り違えなどの異常)。
 */
export function parseGroups(bytes: Uint8Array): DxfGroup[] {
  const groups: DxfGroup[] = [];
  let position = 0;
  while (position < bytes.length) {
    const codeEnd = bytes.indexOf(NEWLINE, position);
    if (codeEnd === -1) {
      const [s, e] = trimRange(bytes, position, bytes.length);
      if (e > s) throw new Error("記録が、グループコードの行の途中で終わっています");
      break;
    }
    const code = codeOf(bytes, position, codeEnd);
    if (Number.isNaN(code)) throw new Error(`グループコードが整数ではありません: ${latin1(bytes, position, Math.min(codeEnd, position + 16))}`);
    const valueStart = codeEnd + 1;
    if (valueStart > bytes.length) throw new Error("グループコードに対応する値の行がありません");
    let valueEnd = bytes.indexOf(NEWLINE, valueStart);
    const next = valueEnd === -1 ? bytes.length : valueEnd + 1;
    if (valueEnd === -1) valueEnd = bytes.length;
    const [vs, ve] = trimRange(bytes, valueStart, valueEnd);
    groups.push({ code, value: latin1(bytes, vs, ve), raw: bytes.subarray(position, next) });
    position = next;
  }
  return groups;
}

/** 新しいグループ(値は文字列) */
export const group = (code: number, value: string | number): DxfGroup => ({ code, value: typeof value === "number" ? formatNumber(code, value) : value });

/** 整数のグループコードか(DXF のグループコードの範囲ごとの型) */
export function isIntegerCode(code: number): boolean {
  return (
    (code >= 60 && code <= 99) ||
    (code >= 160 && code <= 179) ||
    (code >= 270 && code <= 289) ||
    (code >= 370 && code <= 389) ||
    (code >= 400 && code <= 409) ||
    (code >= 420 && code <= 429) ||
    (code >= 440 && code <= 459) ||
    (code >= 1060 && code <= 1071)
  );
}

/** 実数を、DXF の値の文字列にする。往復で同じ値に戻る最短の表記(整数は「.0」を付ける)。-0 は 0 */
export function formatReal(value: number): string {
  if (!Number.isFinite(value)) throw new Error(`書き出せない数値です: ${value}`);
  if (Object.is(value, -0) || value === 0) return "0.0";
  const text = String(value);
  if (/^-?\d+$/.test(text)) return `${text}.0`;
  return text.replace("e", "E");
}

/** グループコードの型に合わせて、数値を文字列にする(整数のコードは整数、それ以外は実数) */
export function formatNumber(code: number, value: number): string {
  if (isIntegerCode(code)) {
    if (!Number.isInteger(value)) throw new Error(`グループコード ${code} には整数が必要です: ${value}`);
    return String(value);
  }
  return formatReal(value);
}

/** グループコードの行の書き方(AutoCAD と同じく、3 桁に右寄せ) */
function codeLine(code: number): string {
  const text = String(code);
  return text.length >= 3 ? text : " ".repeat(3 - text.length) + text;
}

/** 値の行に、改行が含まれていないかを確かめる(DXF の値は1行) */
export function checkSingleLine(value: string, what: string): void {
  if (/[\r\n]/.test(value)) throw new Error(`${what}に改行が含まれているため、DXF に書けません`);
}

/**
 * グループの並びを、バイト列にする。元のグループ(raw)は、元の行のまま。新しいグループは、eol の改行で、値を encode で符号化して書く。
 * 元の行の最後に改行が無い(ファイル末尾の記録)ときは、次の行とつながらないよう、改行を足す。
 */
export function serializeGroups(groups: readonly DxfGroup[], encode: DxfStringEncoder, eol: "\r\n" | "\n"): Uint8Array {
  const ascii = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const eolBytes = ascii.encode(eol);
  for (const item of groups) {
    if (item.raw !== undefined) {
      chunks.push(item.raw);
      if (item.raw.length === 0 || item.raw[item.raw.length - 1] !== NEWLINE) chunks.push(eolBytes);
      continue;
    }
    checkSingleLine(item.value, `グループコード ${item.code} の値`);
    chunks.push(ascii.encode(codeLine(item.code)), eolBytes, encode(item.value), eolBytes);
  }
  return concatBytes(chunks);
}

/** バイト列をつなげる */
export function concatBytes(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

/** 値を実数として読む(読めなければ NaN) */
export function realOf(item: DxfGroup): number {
  const text = item.value.trim();
  return text === "" ? Number.NaN : Number(text);
}

/** 記録の最初の子の記録(グループコード 0 の2つ目)の位置。無ければ、長さ */
export function mainPartEnd(groups: readonly DxfGroup[]): number {
  for (let i = 1; i < groups.length; i++) if (groups[i].code === 0) return i;
  return groups.length;
}
