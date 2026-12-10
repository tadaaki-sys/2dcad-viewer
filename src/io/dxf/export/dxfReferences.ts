// 書き出した DXF の、参照の先が有るかの確かめ(Phase 22。Codex レビューで追加)。
// 読み直し(dxf-parser)では見えない構造: 参照(INSERT)・寸法(DIMENSION)のブロック名、寸法スタイル名、
// グループ(GROUP)の図形、描画順の表(SORTENTSTABLE)の図形。先が無い参照は、開くソフトによっては図面を読めなくする。
// 元の DXF に、もともと先の無い参照があることもある(実図面で見られる)ので、呼び出し側は、元の DXF に無かったものだけを問題にする。
// 大きな図面(数十 MB)でも速いよう、文字列にせず、バイト列のまま読む。名前は、1 バイト = 1 文字として比べる
// (同じファイルの中の定義と参照を比べるので、文字コードによらない。元の DXF と比べるときは、同じ文字コードのバイト列を渡す)。

export type DxfReferenceIssue = string;

const LF = 0x0a;
const CR = 0x0d;
const SPACE = 0x20;
const TAB = 0x09;
const MINUS = 0x2d;

/** 値を残すグループコード(それ以外は、文字列にしない) */
const WANTED = new Set([0, 2, 3, 5, 105, 331, 340]);

function textOf(bytes: Uint8Array, start: number, end: number): string {
  while (start < end && (bytes[start] === SPACE || bytes[start] === TAB)) start++;
  while (end > start && (bytes[end - 1] === SPACE || bytes[end - 1] === TAB || bytes[end - 1] === CR)) end--;
  let text = "";
  for (let i = start; i < end; i += 4096) text += String.fromCharCode(...bytes.subarray(i, Math.min(end, i + 4096)));
  return text;
}

/** 行の対(グループコード・値)を、順にたどる。値は、WANTED のコードだけ文字列にする(ほかは "") */
function forEachPair(bytes: Uint8Array, visit: (code: number, value: string) => void): void {
  let position = 0;
  const length = bytes.length;
  while (position < length) {
    // グループコードの行
    let end = bytes.indexOf(LF, position);
    if (end < 0) end = length;
    let i = position;
    while (i < end && (bytes[i] === SPACE || bytes[i] === TAB)) i++;
    let negative = false;
    if (i < end && bytes[i] === MINUS) {
      negative = true;
      i++;
    }
    let code = 0;
    let digits = 0;
    while (i < end && bytes[i] >= 0x30 && bytes[i] <= 0x39) {
      code = code * 10 + (bytes[i] - 0x30);
      i++;
      digits++;
    }
    while (i < end && (bytes[i] === SPACE || bytes[i] === TAB || bytes[i] === CR)) i++;
    if (digits === 0 || i !== end) return;
    if (negative) code = -code;
    // 値の行
    const valueStart = end + 1;
    if (valueStart > length) return;
    let valueEnd = bytes.indexOf(LF, valueStart);
    if (valueEnd < 0) valueEnd = length;
    visit(code, WANTED.has(code) ? textOf(bytes, valueStart, valueEnd) : "");
    position = valueEnd + 1;
  }
}

const handleKey = (value: string): string => {
  const parsed = parseInt(value, 16);
  return Number.isNaN(parsed) ? value.toUpperCase() : parsed.toString(16).toUpperCase();
};

/** 先の無い参照の一覧(「種類: 名前・ハンドル」の文字列。同じものは1つ) */
export function danglingReferences(bytes: Uint8Array): Set<DxfReferenceIssue> {
  const blockNames = new Set<string>();
  const dimensionStyles = new Set<string>();
  const handles = new Set<string>();
  const blockRefs: Array<[string, string]> = [];
  const styleRefs: string[] = [];
  const handleRefs: Array<[string, string]> = [];
  let section: string | null = null;
  let previousWasSection = false;
  let record: string | null = null;
  forEachPair(bytes, (code, value) => {
    if (code === 0) {
      previousWasSection = value === "SECTION";
      if (value === "ENDSEC") section = null;
      record = value;
      return;
    }
    if (code === 2 && previousWasSection) {
      section = value;
      previousWasSection = false;
      return;
    }
    previousWasSection = false;
    if (code === 5 || (code === 105 && record === "DIMSTYLE")) handles.add(handleKey(value));
    else if (code === 2 && section === "BLOCKS" && record === "BLOCK") blockNames.add(value.toUpperCase());
    else if (code === 2 && section === "TABLES" && record === "DIMSTYLE") dimensionStyles.add(value.toUpperCase());
    else if (code === 2 && (section === "ENTITIES" || section === "BLOCKS") && (record === "INSERT" || record === "DIMENSION") && value !== "") blockRefs.push([record, value.toUpperCase()]);
    else if (code === 3 && (section === "ENTITIES" || section === "BLOCKS") && record === "DIMENSION" && value !== "") styleRefs.push(value.toUpperCase());
    else if (code === 340 && section === "OBJECTS" && record === "GROUP") handleRefs.push(["GROUP", handleKey(value)]);
    else if (code === 331 && section === "OBJECTS" && record === "SORTENTSTABLE") handleRefs.push(["SORTENTSTABLE", handleKey(value)]);
  });
  const issues = new Set<DxfReferenceIssue>();
  for (const [type, name] of blockRefs) if (!blockNames.has(name)) issues.add(`${type} のブロック「${name}」`);
  // 寸法スタイルの表が無い DXF(古い書き方)では、寸法スタイル名を調べない
  if (dimensionStyles.size > 0) for (const name of styleRefs) if (!dimensionStyles.has(name)) issues.add(`DIMENSION の寸法スタイル「${name}」`);
  for (const [type, handle] of handleRefs) if (!handles.has(handle)) issues.add(`${type} の図形(ハンドル ${handle})`);
  return issues;
}
