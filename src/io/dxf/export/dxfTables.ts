// 表(TABLES)の記録・ブロック(BLOCKS)の記録・グループ(OBJECTS)の記録を作る(Phase 22)。2000版(AC1015)以降の書き方。
import type { CadDimensionValues, CadLayer, Point2D } from "../../../types/cad";
import { UNIT_DIVISOR } from "../../../core/dimension/dimensionFormat";
import { dxfColorOf } from "./dxfColor";
import { checkSingleLine, group } from "./dxfGroups";
import type { DxfGroup } from "./dxfGroups";

const point3 = (codeX: number, p: Point2D): DxfGroup[] => [group(codeX, p.x), group(codeX + 10, p.y), group(codeX + 20, 0)];

/** 表の記録の頭(0 種類・5 ハンドル・330 表の頭・100 AcDbSymbolTableRecord・100 subclass) */
function tableRecordHead(type: string, handle: string, owner: string, subclass: string, handleCode = 5): DxfGroup[] {
  return [group(0, type), group(handleCode, handle), group(330, owner), group(100, "AcDbSymbolTableRecord"), group(100, subclass)];
}

/** DXF の名前(表の記録の名前)として使えるか。使えない文字: < > / \ " : ; ? * | = ` と改行・制御文字 */
export function isValidSymbolName(name: string): boolean {
  // eslint-disable-next-line no-control-regex
  return name.trim() !== "" && name.length <= 255 && !/[<>/\\":;?*|=`\u0000-\u001f]/.test(name);
}

export type LayerRecordOptions = {
  versionNumber: number;
  /** 線種名(無ければ CONTINUOUS) */
  lineType: string;
  /** 印刷スタイル(390)のハンドル。無ければ書かない */
  plotStyleHandle: string | null;
  /** 色番号で表せず、近い色番号にした */
  onApproximated: () => void;
};

/** レイヤー(LAYER)の記録。非表示は色番号を負にする。ロックは 70 のビット 4 */
export function layerRecord(layer: CadLayer, handle: string, owner: string, options: LayerRecordOptions): DxfGroup[] {
  checkSingleLine(layer.name, "レイヤー名");
  const color = dxfColorOf(layer.color, options.versionNumber);
  if (color.approximated) options.onApproximated();
  // 色番号 0(ByBlock)・256(ByLayer)は、レイヤーの色に使えない。完全に一致した色番号だけ。近い色はもう 1〜255
  const index = Math.min(255, Math.max(1, color.index));
  const groups = [...tableRecordHead("LAYER", handle, owner, "AcDbLayerTableRecord"), group(2, layer.name), group(70, layer.locked === true ? 4 : 0), group(62, layer.visible ? index : -index)];
  if (color.trueColor !== null) groups.push(group(420, color.trueColor));
  groups.push(group(6, options.lineType), group(370, layer.lineWeight ?? -3));
  if (options.plotStyleHandle !== null) groups.push(group(390, options.plotStyleHandle));
  return groups;
}

/** 線種(LTYPE)の記録。elements = 正=線、負=空き、0=点(図面の単位) */
export function lineTypeRecord(name: string, elements: readonly number[], handle: string, owner: string, description = ""): DxfGroup[] {
  checkSingleLine(name, "線種名");
  const total = elements.reduce((sum, value) => sum + Math.abs(value), 0);
  const groups = [...tableRecordHead("LTYPE", handle, owner, "AcDbLinetypeTableRecord"), group(2, name), group(70, 0), group(3, description), group(72, 65), group(73, elements.length), group(40, total)];
  for (const element of elements) groups.push(group(49, element), group(74, 0));
  return groups;
}

export type TextStyleRecord = { name: string; fontFile: string; widthFactor?: number; oblique?: number };

/** 文字スタイル(STYLE)の記録。高さは固定しない(0) */
export function textStyleRecord(style: TextStyleRecord, handle: string, owner: string): DxfGroup[] {
  checkSingleLine(style.name, "文字スタイル名");
  return [
    ...tableRecordHead("STYLE", handle, owner, "AcDbTextStyleTableRecord"),
    group(2, style.name),
    group(70, 0),
    group(40, 0),
    group(41, style.widthFactor ?? 1),
    group(50, style.oblique ?? 0),
    group(71, 0),
    group(42, 2.5),
    group(3, style.fontFile),
    group(4, ""),
  ];
}

/** フォント名(CSS のフォント名)から、DXF の文字スタイルに書くフォントのファイル名 */
export function fontFileOf(fontFamily: string | undefined): string {
  const name = (fontFamily ?? "").trim().toLowerCase();
  if (name === "serif" || name === "ms 明朝" || name === "ｍｓ 明朝" || name === "ms mincho") return "msmincho.ttc";
  if (name === "メイリオ" || name === "meiryo") return "meiryo.ttc";
  if (name === "游ゴシック" || name === "yu gothic") return "YuGothM.ttc";
  if (name === "游明朝" || name === "yu mincho") return "yumin.ttf";
  return "msgothic.ttc";
}

/** 寸法スタイル(DIMSTYLE)の記録。handle は 105 に書く(DIMSTYLE の決まり)。textStyleHandle = 寸法の文字のスタイル(340) */
export function dimensionStyleRecord(name: string, values: CadDimensionValues, handle: string, owner: string, textStyleHandle: string | null): DxfGroup[] {
  checkSingleLine(name, "寸法スタイル名");
  const groups = [
    ...tableRecordHead("DIMSTYLE", handle, owner, "AcDbDimStyleTableRecord", 105),
    group(2, name),
    group(70, 0),
    group(3, values.showUnit ? `<> ${values.unit}` : ""),
    group(41, values.arrowSize),
    group(42, values.extensionOffset),
    group(73, 0),
    group(74, 0),
    group(77, 1),
    group(140, values.textHeight),
    group(144, 1 / UNIT_DIVISOR[values.unit]),
    group(179, Math.trunc(values.angleDecimals)),
    group(271, Math.trunc(values.decimals)),
  ];
  if (textStyleHandle !== null) groups.push(group(340, textStyleHandle));
  return groups;
}

/** ブロックの表の記録(BLOCK_RECORD) */
export function blockRecord(name: string, handle: string, owner: string, layoutHandle = "0"): DxfGroup[] {
  checkSingleLine(name, "ブロック名");
  return [...tableRecordHead("BLOCK_RECORD", handle, owner, "AcDbBlockTableRecord"), group(2, name), group(340, layoutHandle)];
}

/** ブロックの始まり(BLOCK)。flags: 1 = 名前の無いブロック(寸法の *D など) */
/** xrefPath = 外部参照(70 に 4)のときの、参照するファイルの名前(Phase 23) */
export function blockBegin(name: string, handle: string, recordHandle: string, basePoint: Point2D, flags: number, layer = "0", xrefPath = ""): DxfGroup[] {
  return [
    group(0, "BLOCK"),
    group(5, handle),
    group(330, recordHandle),
    group(100, "AcDbEntity"),
    group(8, layer),
    group(100, "AcDbBlockBegin"),
    group(2, name),
    group(70, flags),
    ...point3(10, basePoint),
    group(3, name),
    group(1, xrefPath),
  ];
}

/** ブロックの終わり(ENDBLK) */
export function blockEnd(handle: string, recordHandle: string, layer = "0"): DxfGroup[] {
  return [group(0, "ENDBLK"), group(5, handle), group(330, recordHandle), group(100, "AcDbEntity"), group(8, layer), group(100, "AcDbBlockEnd")];
}

/** グループ(GROUP)のオブジェクト。unnamed = 名前を付けずに作ったグループ(*A…) */
export function groupObject(handle: string, dictionaryHandle: string, unnamed: boolean, memberHandles: readonly string[]): DxfGroup[] {
  const groups = [
    group(0, "GROUP"),
    group(5, handle),
    group(102, "{ACAD_REACTORS"),
    group(330, dictionaryHandle),
    group(102, "}"),
    group(330, dictionaryHandle),
    group(100, "AcDbGroup"),
    group(300, ""),
    group(70, unnamed ? 1 : 0),
    group(71, 1),
  ];
  for (const member of memberHandles) groups.push(group(340, member));
  return groups;
}

/** 辞書(DICTIONARY)のオブジェクト。entries = 名前 → ハンドル */
export function dictionaryObject(handle: string, owner: string, entries: ReadonlyArray<readonly [string, string]>, hardOwner = false): DxfGroup[] {
  const groups = [group(0, "DICTIONARY"), group(5, handle), group(330, owner), group(100, "AcDbDictionary"), group(281, 1)];
  for (const [name, entry] of entries) groups.push(group(3, name), group(hardOwner ? 360 : 350, entry));
  return groups;
}
