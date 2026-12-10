// DXF の書き出しの前の確かめ(Phase 22)。画面の側で、書き出しの画面に出す注意を決める(図面を書き出す前に、利用者が読めるように)。
// ファイルの先頭(版の印)と、取り込んだときの情報だけを見る(重い処理はしない。書き出しそのものは、ワーカー)。
import type { DxfExportVersion } from "./dxfTemplate";
import { VERSION_NUMBER } from "./dxfTemplate";

/** 書き換えで扱える、元の DXF の版(2000〜2018) */
export const PATCHABLE_VERSIONS: ReadonlySet<string> = new Set(["AC1015", "AC1018", "AC1021", "AC1024", "AC1027", "AC1032"]);

/** DXF の版の印($ACADVER)を読む。無ければ null */
export function dxfVersionOf(bytes: Uint8Array): string | null {
  const probe = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 8192)));
  const match = /\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*(AC\d{4})/.exec(probe);
  return match === null ? null : match[1];
}

/** 新しい版にしかない記録の種類(古い版へ書き出すとき、開くソフトが読めない可能性がある)。数 = その種類ができた版 */
const NEWER_RECORD_TYPES: ReadonlyArray<readonly [string, number]> = [
  ["MLEADER", 1021],
  ["MESH", 1024],
  ["SURFACE", 1021],
  ["PLANESURFACE", 1021],
  ["SECTION", 1021],
  ["SUN", 1021],
  ["GEOPOSITIONMARKER", 1027],
  ["UNDERLAY", 1018],
  ["DGNUNDERLAY", 1021],
  ["DWFUNDERLAY", 1018],
  ["PDFUNDERLAY", 1021],
  ["TABLE", 1018],
];

/** 元の DXF にある、書き出す版より新しい版の記録の種類 */
export function newerRecordTypes(typeNames: readonly string[], targetVersionNumber: number): string[] {
  const present = new Set(typeNames);
  return NEWER_RECORD_TYPES.filter(([type, version]) => version > targetVersionNumber && present.has(type)).map(([type]) => type);
}

export type DxfExportPrecheckInput = {
  /** 取り込んだ図面か(DXF・DWG から開いた図面、またはそれを保存したプロジェクト) */
  imported: boolean;
  /** 取り込んだ元の DXF(DWG なら変換後)。無ければ null */
  sourceBytes: Uint8Array | null;
  /** DWG から変換した DXF か */
  fromDwg: boolean;
  /** 取り込んだ図形と、元の DXF の記録の対応づけができているか */
  mapped: boolean;
  /** 元の DXF の図形の記録の種類(索引の種類の名前) */
  typeNames: readonly string[];
  groupCount: number;
  /** 取り込んだときの、表示できない図形の数 */
  unsupportedCount: number;
  version: DxfExportVersion;
};

export type DxfExportPrecheck = {
  /** patch = 元の DXF に変更を書き込む、rebuild = 図形を新しく書き直す、new = 新しい図面 */
  mode: "patch" | "rebuild" | "new";
  sourceVersion: string | null;
  warnings: string[];
};

const VERSION_NAMES: Readonly<Record<string, string>> = {
  AC1009: "R12",
  AC1012: "R13",
  AC1014: "R14",
  AC1015: "2000",
  AC1018: "2004",
  AC1021: "2007",
  AC1024: "2010",
  AC1027: "2013",
  AC1032: "2018",
};

/** 版の表示(例: 2010(AC1024)) */
export function versionLabel(version: string | null): string {
  if (version === null) return "不明";
  const name = VERSION_NAMES[version];
  return name === undefined ? version : `${name}(${version})`;
}

/** 書き出しの前の注意 */
export function precheckDxfExport(input: DxfExportPrecheckInput): DxfExportPrecheck {
  const warnings: string[] = [];
  if (!input.imported) return { mode: "new", sourceVersion: null, warnings };
  const sourceVersion = input.sourceBytes === null ? null : dxfVersionOf(input.sourceBytes);
  let mode: DxfExportPrecheck["mode"] = "patch";
  if (input.sourceBytes === null) {
    mode = "rebuild";
    warnings.push("元の DXF がありません。図面の図形を、新しく書き直します(表示できない図形・図面の設定の一部は、書き出せません)");
  } else if (sourceVersion === null || !PATCHABLE_VERSIONS.has(sourceVersion)) {
    mode = "rebuild";
    warnings.push(`元の DXF の版(${versionLabel(sourceVersion)})は 2000 より古いため、図面の図形を新しく書き直します。表示できない図形 ${input.unsupportedCount} 個・図面の設定の一部は、書き出せません`);
  } else if (!input.mapped) {
    mode = "rebuild";
    warnings.push(`取り込んだ図形と元の DXF の対応づけができていないため、図面の図形を新しく書き直します。表示できない図形 ${input.unsupportedCount} 個・図面の設定の一部は、書き出せません`);
  }
  if (mode === "patch" && sourceVersion !== input.version) {
    warnings.push(
      `元の DXF の版(${versionLabel(sourceVersion)})と違う版(${versionLabel(input.version)})で書き出します。文字コードを変えるため、触っていない図形の記録も、バイトとしては変わります`,
    );
    const newer = newerRecordTypes(input.typeNames, VERSION_NUMBER[input.version]);
    if (newer.length > 0) warnings.push(`${versionLabel(input.version)} より新しい版の図形(${newer.join("、")})が含まれています。開くソフトによっては読めません`);
  }
  if (input.fromDwg) {
    warnings.push("DWG から変換した図面です。変換のとき、図面の付加情報(OBJECTS セクション。レイアウト・グループなど)は取り除かれているため、書き出す DXF にも含まれません");
    if (input.groupCount > 0 && mode === "patch") warnings.push(`グループ ${input.groupCount} 個は、書き出せません(DXF のグループは OBJECTS セクションに入るため)`);
  }
  return { mode, sourceVersion, warnings };
}
