// DXF の書き出し(Phase 22)の入口。ワーカーの中で動く(画面には依存しない)。
//
// 1. 書き方を決める:
//    - 取り込んだ図面で、元の DXF を読み直すと取り込んだときと同じ図形になり、版が 2000 以降なら「書き換え」(触っていない記録は元のまま)。
//    - 取り込んだ図面でも、版が古い・読み直した図形が違うときは「作り直し」(空の DXF に、図面の図形をすべて新しく書く。未対応の図形は失われる)。
//    - 新しい図面は、空の DXF に書く。
// 2. 書き込む(dxfPatch.ts)。
// 3. 版を変えるときは、文字コードを変換し、版の印($ACADVER)を書き換える。
// 4. 書いた DXF を読み直して、書くつもりの図形・レイヤーと同じかを確かめる。違えば、書き出さない(例外)。
import type { ProjectContent } from "../../../core/project/projectFormat";
import { DEFAULT_DIMENSION_STYLE, dimensionValuesOf } from "../../../core/dimension/dimensionStyle";
import { DEFAULT_TEXT_STYLE } from "../../../core/text/textStyle";
import { lineTypeKeyOf } from "../../../core/style/lineTypes";
import type { CadDimensionValues } from "../../../types/cad";
import { convertDxfBytes, parserEntityRefsOf } from "../convertDxfBytes";
import { detectDxfTextEncoding } from "../dxfEncoding";
import { indexDxf } from "../rawIndex";
import { buildDxfSource } from "../source";
import { sourceFingerprint } from "../../project/sourceFingerprint";
import { colorAsWritten, dxfColorOf, isAciColor, TRUE_COLOR_MIN_VERSION } from "./dxfColor";
import { dxfVersionOf, newerRecordTypes, PATCHABLE_VERSIONS } from "./dxfExportPrecheck";
import { patchDrawing } from "./dxfPatch";
import type { ExpectedEntity, ImportedDrawing, PatchResult } from "./dxfPatch";
import { danglingReferences } from "./dxfReferences";
import { headerValue, scanDxfStructure } from "./dxfStructure";
import { fontFileOf } from "./dxfTables";
import { templateDxfBytes, VERSION_NUMBER } from "./dxfTemplate";
import type { DxfExportVersion } from "./dxfTemplate";
import { createDxfStringEncoder } from "./dxfTextEncoding";
import { entityMismatch } from "./entityCompare";
import { prepareXrefsForExport } from "./dxfXrefs";
import { prepareParametricForExport } from "./dxfParametric";
import { prepareMachinesForExport } from "./dxfMachines";
import type { XrefExportChoices } from "./dxfXrefs";
import type { ColorsMatch } from "./entityCompare";

/** 版の文字コード(2007 以降は UTF-8。それより前は、日本語の Shift_JIS) */
export const VERSION_ENCODING: Readonly<Record<DxfExportVersion, string>> = { AC1015: "shift-jis", AC1024: "utf-8" };

export type DxfExportRequest = {
  /** 書き出しの画面で示した書き方。実際の書き方が違えば、書き出さない(利用者が読んだ注意と違う結果にしない) */
  expectedMode?: DxfExportMode;
  content: ProjectContent;
  /** 取り込んだ元の DXF(DWG なら変換後)。新しい図面なら null */
  sourceBytes: Uint8Array | null;
  version: DxfExportVersion;
  /** 外部参照(Phase 23)ごとの書き方(書き出しの画面で選んだもの)。無い名前は、既定の書き方 */
  xrefModes?: XrefExportChoices;
};

export type DxfExportMode = "patch" | "rebuild" | "new";

export type DxfExportResult = {
  bytes: Uint8Array;
  mode: DxfExportMode;
  /** 書き出しの知らせ(画面の状態欄に出す) */
  notes: string[];
  counts: PatchResult["counts"];
  /** 元の DXF の版(取り込んだ図面だけ) */
  sourceVersion: string | null;
};

/** 書き出しを断るときの例外(読み直した結果が、書くつもりのものと違う) */
export class DxfExportVerificationError extends Error {}

/** 書き換えで扱えない理由(扱えるなら null) */
function patchRefusal(content: ProjectContent, sourceBytes: Uint8Array | null): string | null {
  if (content.source === null || sourceBytes === null) return null;
  const version = dxfVersionOf(sourceBytes);
  if (version === null || !PATCHABLE_VERSIONS.has(version)) return `元の DXF の版(${version ?? "不明"})は 2000 より古いため`;
  return null;
}

function bufferOf(bytes: Uint8Array): ArrayBuffer {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : (bytes.slice().buffer as ArrayBuffer);
}

/** 元の DXF を、取り込んだときと同じ手順で読み直す。取り込んだときと同じ図形にならなければ、理由(文字列) */
function reimport(content: ProjectContent, sourceBytes: Uint8Array): ImportedDrawing | string {
  const info = content.source!;
  const converted = convertDxfBytes(bufferOf(sourceBytes), { fromDwg: info.fromDwg });
  const source = buildDxfSource(sourceBytes, parserEntityRefsOf(converted.raw), converted.origin);
  if (sourceFingerprint(converted.model.entities, source, sourceBytes) !== info.fingerprint) return "元の DXF を読み直すと、取り込んだときと違う図形になったため";
  if (source === null || source.recordOfParserEntity === null || source.index.malformed !== null) return "元の DXF の記録の索引を作れなかったため";
  return {
    index: source.index,
    entities: converted.model.entities,
    origin: converted.origin,
    recordOfParserEntity: source.recordOfParserEntity,
    layers: converted.model.layers,
    ltScale: converted.model.ltScale ?? 1,
    pointStyle: converted.model.pointStyle ?? { mode: 0, size: 0 },
  };
}

/**
 * 版を変える: 文字コードを変換し($DWGCODEPAGE を合わせる)、$ACADVER を書き換える。
 * 書き出す文字コードで書けない文字は、\U+XXXX(AutoCAD と同じ書き方)にする
 */
export function convertDxfVersion(bytes: Uint8Array, fromLabel: string, target: DxfExportVersion): { bytes: Uint8Array; removedGroups: number } {
  let text = new TextDecoder(fromLabel).decode(bytes);
  let removedGroups = 0;
  if (target === "AC1015") {
    const stripped = stripNewerColorGroups(text);
    text = stripped.text;
    removedGroups = stripped.count;
  }
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const versionPattern = /(\$ACADVER[ \t]*\r?\n[ \t]*1[ \t]*\r?\n)[^\r\n]*/;
  if (!versionPattern.test(text)) throw new Error("DXF に版の印($ACADVER)がありません");
  text = text.replace(versionPattern, `$1${target}`);
  const codepagePattern = /(\$DWGCODEPAGE[ \t]*\r?\n[ \t]*3[ \t]*\r?\n)[^\r\n]*/;
  if (target === "AC1015") {
    // 2000版は、文字コードを $DWGCODEPAGE で決める(日本語の Shift_JIS)
    if (codepagePattern.test(text)) text = text.replace(codepagePattern, "$1ANSI_932");
    else text = text.replace(/(\$ACADVER[ \t]*\r?\n[ \t]*1[ \t]*\r?\n[^\r\n]*\r?\n)/, `$1  9${eol}$DWGCODEPAGE${eol}  3${eol}ANSI_932${eol}`);
  }
  return { bytes: createDxfStringEncoder(VERSION_ENCODING[target])(text), removedGroups };
}

/** 2000 版に無いグループ(420〜449: true color・色の名前・透明度)を取り除く範囲 */
const NEWER_COLOR_SECTIONS: ReadonlySet<string> = new Set(["TABLES", "BLOCKS", "ENTITIES"]);

/**
 * 2004 版以降のグループ(420〜449: true color・色の名前・透明度)を、表・ブロック・図形から取り除く(2000 版へ変えるとき)。
 * 色は、同じ記録の色番号(62)になる。OBJECTS は、2000 版に無い種類の中身なので、触らない
 */
export function stripNewerColorGroups(text: string): { text: string; count: number } {
  const lines = text.split("\n");
  const out: string[] = [];
  const valueOf = (line: string): string => line.replace(/\r$/, "").trim();
  let section: string | null = null;
  let count = 0;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    const value = valueOf(lines[i + 1]);
    if (code === 0 && value === "ENDSEC") section = null;
    else if (code === 2 && out.length >= 2 && Number(out[out.length - 2].trim()) === 0 && valueOf(out[out.length - 1]) === "SECTION") section = value;
    if (section !== null && NEWER_COLOR_SECTIONS.has(section) && code >= 420 && code <= 449) {
      count++;
      continue;
    }
    out.push(lines[i], lines[i + 1]);
  }
  // 行の数が奇数(最後の改行の後ろの空の行など)のときは、最後の行をそのまま残す
  if (lines.length % 2 === 1) out.push(lines[lines.length - 1]);
  return { text: out.join("\n"), count };
}

/** レイヤーの線種名の比べ方(無ければ実線) */
const lineTypeKey = (name: string | undefined): string => lineTypeKeyOf(name ?? "CONTINUOUS");

/**
 * 書いた DXF を読み直して確かめる。違えば DxfExportVerificationError。
 * checkKeptBytes = 元のまま残した記録が、1バイトも変わっていないかも確かめる(版を変えたときは、文字コードの変換で変わるので確かめない)
 */
export function verifyExport(params: {
  bytes: Uint8Array;
  fromDwg: boolean;
  expected: readonly ExpectedEntity[];
  keptRecords: PatchResult["keptRecords"];
  checkKeptBytes: boolean;
  content: ProjectContent;
  versionNumber: number;
  /** 新しい版から 2000 版へ変えた(元の記録の true color を取り除いたので、色番号でちょうど表せない色は、記録の色番号の色になる) */
  downgraded?: boolean;
  /** 元の DXF(書き換えのとき)。元から先の無い参照は、問題にしない */
  baseBytes?: Uint8Array | null;
  /** 参照の先を調べるバイト列(版を変えたときは、変える前の、元の DXF と同じ文字コードのもの)。無ければ bytes */
  referenceBytes?: Uint8Array;
}): void {
  const { bytes, expected, content, versionNumber } = params;
  const fail = (message: string): never => {
    throw new DxfExportVerificationError(`書き出した DXF を読み直して確かめたところ、${message}。DXF は書き出していません`);
  };
  const index = indexDxf(bytes);
  if (index.malformed !== null) fail(`構造に問題がありました(${index.malformed})`);
  if (params.checkKeptBytes && params.keptRecords.length > 0) {
    const positionOf = new Map<number, number>();
    for (let i = 0; i < index.recordCount; i++) {
      const handle = index.recordHandles[i];
      if (!Number.isNaN(handle) && !positionOf.has(handle)) positionOf.set(handle, i);
    }
    for (const kept of params.keptRecords) {
      const position = positionOf.get(kept.handle);
      if (position === undefined) fail(`元のまま残すはずの記録(ハンドル ${kept.handle.toString(16).toUpperCase()})がありませんでした`);
      const actual = bytes.subarray(index.recordStarts[position!], index.recordEnds[position!]);
      if (actual.length !== kept.bytes.length || !actual.every((value, i) => value === kept.bytes[i])) {
        fail(`元のまま残すはずの記録(ハンドル ${kept.handle.toString(16).toUpperCase()})が変わっていました`);
      }
    }
  }
  const converted = convertDxfBytes(bufferOf(bytes.slice()), { fromDwg: params.fromDwg });
  const actual = converted.model.entities;
  // 2000版では、色番号で表せない色は、近い色番号の色になる
  const colorsMatch: ColorsMatch =
    versionNumber >= TRUE_COLOR_MIN_VERSION
      ? (e, a) => e.toLowerCase() === a.toLowerCase()
      : (e, a) =>
          e.toLowerCase() === a.toLowerCase() ||
          colorAsWritten(e, versionNumber) === a.toLowerCase() ||
          // 版を下げたときの元の記録は、元のファイルの色番号(書いたソフトが選んだ近い色)になる
          (params.downgraded === true && dxfColorOf(e, versionNumber).approximated && isAciColor(a));
  const count = Math.min(actual.length, expected.length);
  for (let i = 0; i < count; i++) {
    const reason = entityMismatch(expected[i].entity, actual[i], expected[i].mode, colorsMatch);
    if (reason !== null) fail(`${i + 1} 番目の図形(${expected[i].what})の${reason}が違いました`);
  }
  if (actual.length !== expected.length) fail(`図形の数が違いました(書くつもり ${expected.length} 個、読み直し ${actual.length} 個)`);

  const document = content.document;
  const layers = new Map(converted.model.layers.map((layer) => [layer.name, layer]));
  for (const layer of document.layers) {
    const read = layers.get(layer.name);
    if (read === undefined) fail(`レイヤー「${layer.name}」がありませんでした`);
    const same =
      colorsMatch(layer.color, read!.color) &&
      (params.fromDwg || layer.visible === read!.visible) &&
      lineTypeKey(layer.lineType) === lineTypeKey(read!.lineType) &&
      (layer.lineWeight ?? null) === (read!.lineWeight ?? null) &&
      (layer.locked === true) === (read!.locked === true);
    if (!same) fail(`レイヤー「${layer.name}」の設定が違いました`);
  }
  const ltScale = converted.model.ltScale ?? 1;
  if (Math.abs(ltScale - document.ltScale) > 1e-12 * Math.max(1, Math.abs(document.ltScale))) fail("線種尺度($LTSCALE)が違いました");
  const point = converted.model.pointStyle ?? { mode: 0, size: 0 };
  if (point.mode !== document.pointStyle.mode || point.size !== document.pointStyle.size) fail("点の表示の設定($PDMODE・$PDSIZE)が違いました");

  // 参照の先(ブロック・寸法スタイル・グループと描画順の表の図形)が有るか。元の DXF に、もともと無かったものだけを問題にする
  const dangling = danglingReferences(params.referenceBytes ?? bytes);
  if (dangling.size > 0) {
    const before = params.baseBytes ? danglingReferences(params.baseBytes) : new Set<string>();
    const added = [...dangling].filter((issue) => !before.has(issue));
    if (added.length > 0) fail(`参照の先が見つかりませんでした(${added.slice(0, 3).join("、")}${added.length > 3 ? ` ほか ${added.length - 3} 件` : ""})`);
  }
}

/** 空の DXF の寸法スタイル Standard の値(図面の寸法スタイルの表の Standard。無ければ既定値) */
function standardDimensionValues(content: ProjectContent): CadDimensionValues {
  const style = content.styles.dimension.styles.find((item) => item.name.toUpperCase() === "STANDARD") ?? DEFAULT_DIMENSION_STYLE;
  return dimensionValuesOf(style);
}

function standardTextFont(content: ProjectContent): string {
  const style = content.styles.text.styles.find((item) => item.name.toUpperCase() === "STANDARD") ?? DEFAULT_TEXT_STYLE;
  return fontFileOf(style.fontFamily);
}

/** DXF を書き出す。書き出せない・確かめで違いが見つかったときは、例外 */
export function exportDxf(request: DxfExportRequest): DxfExportResult {
  const { sourceBytes, version } = request;
  // 外部参照(Phase 23)を、書き出す形にする(バインドする参照はブロックに、非表示の参照は取り除く)。以降は、直した図面を書いて確かめる
  const xrefs = prepareXrefsForExport(request.content.document, request.xrefModes ?? {});
  // パラメトリックなブロック(Phase 27)は、寸法ごとのふつうのブロックにする(DXF にはパラメータを書けない)
  // 非表示にした機械の図(Phase 28)は、書き出さない
  const machines = prepareMachinesForExport(xrefs.document);
  const parametric = prepareParametricForExport(machines.document);
  const content: ProjectContent = parametric.document === request.content.document ? request.content : { ...request.content, document: parametric.document };
  const versionNumber = VERSION_NUMBER[version];
  const notes: string[] = [];
  let mode: DxfExportMode = "new";
  let imported: ImportedDrawing | null = null;
  const sourceVersion = sourceBytes === null ? null : dxfVersionOf(sourceBytes);

  if (content.source !== null && sourceBytes !== null) {
    const refusal = patchRefusal(content, sourceBytes);
    const result = refusal ?? reimport(content, sourceBytes);
    if (typeof result === "string") {
      mode = "rebuild";
      const lost = content.document.importStats?.unsupportedEntityCount ?? 0;
      notes.push(`${result}、図面の図形を新しく書き直しました(元の DXF の、表示できない図形 ${lost} 個・図面の設定の一部は、書き出していません)`);
    } else {
      mode = "patch";
      imported = result;
    }
  } else if (content.source !== null) {
    mode = "rebuild";
    notes.push("元の DXF が無いため、図面の図形を新しく書き直しました");
  }

  if (request.expectedMode !== undefined && request.expectedMode !== mode) {
    const labels: Record<DxfExportMode, string> = { patch: "元の DXF への書き込み", rebuild: "図形の書き直し", new: "新しい DXF" };
    throw new Error(`書き出しの画面で示した書き方(${labels[request.expectedMode]})と違う書き方(${labels[mode]})になるため、書き出していません${notes.length > 0 ? `(${notes[0]})` : ""}`);
  }
  const templateDimensionValues = standardDimensionValues(content);
  const templateTextFont = standardTextFont(content);
  const base = imported !== null ? sourceBytes! : templateDxfBytes(version, templateDimensionValues, templateTextFont);
  const encodingLabel = imported !== null ? detectDxfTextEncoding(bufferOf(base)) : VERSION_ENCODING[version];
  const patched = patchDrawing({
    base,
    encode: createDxfStringEncoder(encodingLabel),
    encodingLabel,
    versionNumber,
    document: content.document,
    styles: content.styles,
    imported,
    templateDimensionValues,
    templateTextFont,
    externalBlocks: xrefs.external,
  });
  notes.push(...xrefs.notes, ...machines.notes, ...parametric.notes, ...patched.notes);

  let bytes = patched.bytes;
  let converted = false;
  if (imported !== null && sourceVersion !== version) {
    const conversion = convertDxfVersion(bytes, encodingLabel, version);
    bytes = conversion.bytes;
    converted = true;
    if (conversion.removedGroups > 0) notes.push(`2000 版に無い true color・透明度のグループ ${conversion.removedGroups} 個を取り除きました(その図形・レイヤーの色は、近い色番号の色になります)`);
    const newer = newerRecordTypes(imported.index.typeNames, versionNumber);
    if (newer.length > 0) notes.push(`${version} より新しい版の図形(${newer.join("、")})が含まれています。開くソフトによっては読めません`);
  }
  // 書き出した後の確かめ(違えば、例外で書き出しを止める)
  verifyExport({
    bytes,
    fromDwg: content.source?.fromDwg ?? false,
    expected: patched.expected,
    keptRecords: patched.keptRecords,
    checkKeptBytes: !converted,
    content,
    versionNumber,
    downgraded: converted && versionNumber < TRUE_COLOR_MIN_VERSION,
    baseBytes: imported !== null ? sourceBytes : null,
    referenceBytes: patched.bytes,
  });
  // 構造の確かめ(セクション・表・ブロックが閉じているか)と、版の印
  if (headerValue(bytes, scanDxfStructure(bytes), "$ACADVER") !== version) throw new DxfExportVerificationError("書き出した DXF の版の印が、選んだ版と違いました。DXF は書き出していません");
  return { bytes, mode, notes, counts: patched.counts, sourceVersion };
}
