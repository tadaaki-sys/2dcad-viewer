// DXF のバイト列の、セクションごとの構造(どこに何があるか)を調べる(Phase 22。書き出しのときだけ使う)。
// ヘッダー変数・表(TABLES)の記録・ブロック(BLOCKS)・オブジェクト(OBJECTS)の、バイト列の範囲を求める。
// 図形(ENTITIES)の記録の範囲は、元データの索引(rawIndex.ts)を使う。
// 文字コードに依存しないよう、バイトのまま扱う(グループコードと種類の行は ASCII)。

const NEWLINE = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const SPACE = 0x20;
const TAB = 0x09;
const MINUS = 0x2d;

/** 記録(「0 / 種類」から、次の「0」の行の前まで) */
export type DxfRecordRange = {
  type: string;
  start: number;
  end: number;
  /** グループコード 5(DIMSTYLE は 105)のハンドル。無ければ null */
  handle: number | null;
  /** グループコード 2 の値(表の記録の名前・ブロックの名前。latin1 で読んだもの)。無ければ null */
  name: string | null;
};

export type DxfTable = {
  /** 表の名前(LAYER・LTYPE など) */
  name: string;
  /** 「0 / TABLE」の記録 */
  head: DxfRecordRange;
  entries: DxfRecordRange[];
  /** 「0 / ENDTAB」の行の先頭(表に記録を足す位置) */
  endTab: number;
};

export type DxfBlock = {
  /** 「0 / BLOCK」の記録 */
  block: DxfRecordRange;
  /** 「0 / ENDBLK」の記録の末尾(ブロック全体の終わり) */
  end: number;
  /** ブロックの中身の記録の種類と範囲 */
  entities: DxfRecordRange[];
};

export type DxfHeaderVariable = { name: string; start: number; end: number };

export type DxfSectionInfo = { name: string; start: number; end: number; bodyStart: number; endSec: number };

export type DxfStructure = {
  eol: "\r\n" | "\n";
  sections: DxfSectionInfo[];
  header: DxfHeaderVariable[];
  tables: DxfTable[];
  blocks: DxfBlock[];
  objects: DxfRecordRange[];
  /** ファイルの中の、いちばん大きいハンドル(5・105 の値)。無ければ 0 */
  maxHandle: number;
  /** 「0 / EOF」の行の先頭。無ければ null */
  eof: number | null;
};

type Line = { code: number; lineStart: number; valueStart: number; valueEnd: number; next: number };

function trimmed(bytes: Uint8Array, start: number, end: number): [number, number] {
  let s = start;
  let e = end;
  while (s < e && (bytes[s] === SPACE || bytes[s] === TAB)) s++;
  while (e > s && (bytes[e - 1] === SPACE || bytes[e - 1] === TAB || bytes[e - 1] === CARRIAGE_RETURN)) e--;
  return [s, e];
}

function asciiOf(bytes: Uint8Array, start: number, end: number): string {
  let text = "";
  for (let i = start; i < end; i++) text += String.fromCharCode(bytes[i]);
  return text;
}

function hexOf(text: string): number | null {
  const t = text.trim();
  if (t.length === 0 || t.length > 13 || !/^[0-9a-fA-F]+$/.test(t)) return null;
  return parseInt(t, 16);
}

/** 1つのグループ(コードの行と値の行)を読む。読めなければ null */
function readLine(bytes: Uint8Array, position: number): Line | null {
  if (position >= bytes.length) return null;
  const codeEnd = bytes.indexOf(NEWLINE, position);
  if (codeEnd === -1) return null;
  const [cs, ce] = trimmed(bytes, position, codeEnd);
  let i = cs;
  let negative = false;
  if (i < ce && bytes[i] === MINUS) {
    negative = true;
    i++;
  }
  if (i >= ce || ce - i > 6) return null;
  let code = 0;
  for (; i < ce; i++) {
    const c = bytes[i];
    if (c < 0x30 || c > 0x39) return null;
    code = code * 10 + (c - 0x30);
  }
  const valueStart = codeEnd + 1;
  let valueEnd = bytes.indexOf(NEWLINE, valueStart);
  const next = valueEnd === -1 ? bytes.length : valueEnd + 1;
  if (valueEnd === -1) valueEnd = bytes.length;
  const [vs, ve] = trimmed(bytes, valueStart, valueEnd);
  return { code: negative ? -code : code, lineStart: position, valueStart: vs, valueEnd: ve, next };
}

/**
 * 構造を調べる。構造が読めない(行が壊れている・セクションが閉じていない)ときは、例外
 * (書き出しは、構造に問題が無い図面だけを対象にする)。
 */
export function scanDxfStructure(bytes: Uint8Array): DxfStructure {
  const firstNewline = bytes.indexOf(NEWLINE);
  const eol: "\r\n" | "\n" = firstNewline > 0 && bytes[firstNewline - 1] === CARRIAGE_RETURN ? "\r\n" : "\n";
  const structure: DxfStructure = { eol, sections: [], header: [], tables: [], blocks: [], objects: [], maxHandle: 0, eof: null };

  let position = 0;
  let section: { name: string; start: number; bodyStart: number } | null = null;
  let awaitingName = false;
  let sectionStart = 0;
  // 開いている記録
  let record: DxfRecordRange | null = null;
  let table: DxfTable | null = null;
  let block: DxfBlock | null = null;
  let header: DxfHeaderVariable | null = null;
  // ENDBLK の記録の終わり(次の「0」の行)が決まってから、ブロックの終わりを埋める
  const pendingBlockEnds: Array<{ block: DxfBlock; record: DxfRecordRange }> = [];

  const closeRecord = (end: number): void => {
    if (record === null) return;
    record.end = end;
    record = null;
  };

  while (position < bytes.length) {
    const line = readLine(bytes, position);
    if (line === null) {
      const [s, e] = trimmed(bytes, position, bytes.length);
      if (e > s) throw new Error(`DXF の行を読めません(${position} バイト目)`);
      break;
    }
    position = line.next;
    const value = (): string => asciiOf(bytes, line.valueStart, line.valueEnd);

    if (awaitingName) {
      if (line.code !== 2) throw new Error("SECTION の直後に、セクション名がありません");
      section = { name: value(), start: sectionStart, bodyStart: line.next };
      awaitingName = false;
      continue;
    }

    // ヘッダー変数の値($HANDSEED の 5 など)は、記録のハンドルではない
    if ((line.code === 5 || line.code === 105) && section !== null && section.name !== "HEADER") {
      const handle = hexOf(value());
      if (handle !== null) {
        if (handle > structure.maxHandle) structure.maxHandle = handle;
        if (record !== null && record.handle === null && (line.code === 5 || record.type === "DIMSTYLE")) record.handle = handle;
      }
    }

    if (line.code === 0) {
      const type = value();
      if (type === "SECTION") {
        if (section !== null) throw new Error("セクションが閉じられる前に、次のセクションが始まっています");
        sectionStart = line.lineStart;
        awaitingName = true;
        continue;
      }
      if (type === "EOF") {
        closeRecord(line.lineStart);
        structure.eof = line.lineStart;
        break;
      }
      if (section === null) throw new Error("セクションの外に、記録があります");
      if (type === "ENDSEC") {
        closeRecord(line.lineStart);
        if (header !== null) {
          header.end = line.lineStart;
          header = null;
        }
        structure.sections.push({ name: section.name, start: section.start, end: line.next, bodyStart: section.bodyStart, endSec: line.lineStart });
        section = null;
        table = null;
        block = null;
        continue;
      }
      closeRecord(line.lineStart);
      if (section.name === "TABLES") {
        if (type === "TABLE") {
          record = { type, start: line.lineStart, end: line.lineStart, handle: null, name: null };
          table = { name: "", head: record, entries: [], endTab: -1 };
          structure.tables.push(table);
        } else if (type === "ENDTAB") {
          if (table === null) throw new Error("TABLE の無い ENDTAB があります");
          table.endTab = line.lineStart;
          table = null;
        } else {
          if (table === null) throw new Error(`表の外に、${type} の記録があります`);
          record = { type, start: line.lineStart, end: line.lineStart, handle: null, name: null };
          table.entries.push(record);
        }
      } else if (section.name === "BLOCKS") {
        if (type === "BLOCK") {
          record = { type, start: line.lineStart, end: line.lineStart, handle: null, name: null };
          block = { block: record, end: -1, entities: [] };
          structure.blocks.push(block);
        } else if (type === "ENDBLK") {
          if (block === null) throw new Error("BLOCK の無い ENDBLK があります");
          // ENDBLK の記録の終わりは、次の「0」の行(closeRecord で決まる)。ブロックの終わりも、そこ
          const endBlock: DxfRecordRange = { type, start: line.lineStart, end: line.lineStart, handle: null, name: null };
          record = endBlock;
          const owner = block;
          block = null;
          pendingBlockEnds.push({ block: owner, record: endBlock });
        } else if (block !== null) {
          record = { type, start: line.lineStart, end: line.lineStart, handle: null, name: null };
          block.entities.push(record);
        } else {
          throw new Error(`ブロックの外に、${type} の記録があります`);
        }
      } else if (section.name === "OBJECTS") {
        record = { type, start: line.lineStart, end: line.lineStart, handle: null, name: null };
        structure.objects.push(record);
      }
      continue;
    }

    if (section === null) {
      if (line.code === 999) continue;
      throw new Error("セクションの外に、データがあります");
    }

    if (line.code === 2 && record !== null && record.name === null) {
      record.name = value();
      if (table !== null && record === table.head) table.name = record.name;
    }
    if (section.name === "HEADER" && line.code === 9) {
      if (header !== null) header.end = line.lineStart;
      header = { name: value(), start: line.lineStart, end: line.next };
      structure.header.push(header);
    }
  }

  if (section !== null || awaitingName) throw new Error("セクションが ENDSEC で閉じられていません");
  for (const pending of pendingBlockEnds) pending.block.end = pending.record.end;
  for (const t of structure.tables) if (t.endTab < 0) throw new Error(`表 ${t.name} が ENDTAB で閉じられていません`);
  for (const b of structure.blocks) if (b.end < 0) throw new Error(`ブロック ${b.block.name ?? ""} が ENDBLK で閉じられていません`);
  return structure;
}

export function findSection(structure: DxfStructure, name: string): DxfSectionInfo | undefined {
  return structure.sections.find((section) => section.name === name);
}

export function findTable(structure: DxfStructure, name: string): DxfTable | undefined {
  return structure.tables.find((table) => table.name.toUpperCase() === name.toUpperCase());
}

export function findHeaderVariable(structure: DxfStructure, name: string): DxfHeaderVariable | undefined {
  return structure.header.find((variable) => variable.name === name);
}

/** ヘッダー変数の最初の値(9 の行の次のグループの値)を読む。無ければ null */
export function headerValue(bytes: Uint8Array, structure: DxfStructure, name: string): string | null {
  const variable = findHeaderVariable(structure, name);
  if (variable === undefined) return null;
  const nameLine = readLine(bytes, variable.start);
  if (nameLine === null) return null;
  const valueLine = readLine(bytes, nameLine.next);
  if (valueLine === null || valueLine.lineStart >= variable.end) return null;
  return asciiOf(bytes, valueLine.valueStart, valueLine.valueEnd);
}
