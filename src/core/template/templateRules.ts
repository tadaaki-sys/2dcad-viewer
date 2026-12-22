// テンプレート(Phase 28c。要件 59)の規則: 名前の決まり・登録する中身(図形・案件情報などを外す)。画面にも保存先にも依存しない。
//
// テンプレートは、プロジェクトファイル(拡張子 .cadtmpl)と同じ形。読み込みの検査・版の移行・読み戻しの確認が、そのまま効く。
// 登録する中身 = レイヤー・スタイル(文字・寸法・線種・点)・ブロック・レイアウト(図枠・表題欄・ビューポート)・印刷スタイル。
// 入れないもの = 図形・グループ・機械・外部参照・元の DXF・案件情報の値(顧客名などが、次の案件に残らないように)。
import { createDocument } from "../model/document";
import type { ProjectContent } from "../project/projectFormat";
import { EMPTY_PROJECT_INFO, isLinkedTag } from "../project/projectInfo";
import type { CadLayout, ProjectInfo } from "../../types/cad";

type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

export const TEMPLATE_FILE_EXTENSION = ".cadtmpl";
/** ブラウザに保存するユーザーテンプレートの上限(件数) */
export const MAX_TEMPLATES = 50;
export const MAX_TEMPLATE_NAME_LENGTH = 40;
/** 1つのテンプレートファイルの大きさの上限(バイト)。これを超えるものは、登録も取り込みもしない */
export const MAX_TEMPLATE_BYTES = 8 * 1024 * 1024;

export type BuiltinTemplateId = "blank" | "conveyor3view" | "factory";

export type BuiltinTemplateInfo = { id: BuiltinTemplateId; name: string; description: string };

/** 内蔵のテンプレート(画面の並びの順) */
export const BUILTIN_TEMPLATES: readonly BuiltinTemplateInfo[] = [
  { id: "blank", name: "空白", description: "レイヤー「0」だけの白紙の図面(NEW と同じ)" },
  { id: "conveyor3view", name: "コンベヤ 3 面図", description: "A3 横のレイアウト(図枠・表題欄)と、平面図・正面図・側面図の機械 1 台(L=3000・W=600)" },
  { id: "factory", name: "工場レイアウト", description: "A1 横のレイアウト(図枠・表題欄)と、工場向けのレイヤー(建屋・通り芯・設備・コンベヤ・配管・寸法・文字)" },
];

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const FORBIDDEN = /[<>/\\":;?*|=`]/;

/** ユーザーテンプレートの名前を確かめる(内蔵の名前・同じ名前[大文字小文字を区別しない]は使えない。except = 名前変更で、いまの名前) */
export function validateTemplateName(raw: string, existing: readonly string[], except?: string): Checked<string> {
  const name = raw.trim();
  if (name === "") return { ok: false, error: "テンプレートの名前を入力してください" };
  if (name.length > MAX_TEMPLATE_NAME_LENGTH) return { ok: false, error: `テンプレートの名前は ${MAX_TEMPLATE_NAME_LENGTH} 文字以内にしてください` };
  if (CONTROL.test(name)) return { ok: false, error: "テンプレートの名前に、制御文字は使えません" };
  if (FORBIDDEN.test(name)) return { ok: false, error: "テンプレートの名前に < > / \\ \" : ; ? * | = ` は使えません" };
  const key = name.toUpperCase();
  if (BUILTIN_TEMPLATES.some((template) => template.name.toUpperCase() === key)) return { ok: false, error: `「${name}」は、内蔵のテンプレートの名前なので使えません` };
  const exceptKey = except?.toUpperCase();
  if (existing.some((other) => other.toUpperCase() === key && other.toUpperCase() !== exceptKey)) return { ok: false, error: `テンプレート「${name}」は、すでにあります` };
  return { ok: true, value: name };
}

/** ファイルの大きさが上限を超えるときの知らせ(読み込む前に確かめる。超えなければ null) */
export function templateSizeProblem(byteLength: number): string | null {
  if (byteLength <= MAX_TEMPLATE_BYTES) return null;
  return `ファイルが大きすぎます(${(byteLength / 1024 / 1024).toFixed(1)}MB。上限 ${MAX_TEMPLATE_BYTES / 1024 / 1024}MB)`;
}

/** 書き出すファイルの名前(名前に使えない文字は、もう除いてある) */
export function templateFileName(name: string): string {
  return `${name}${TEMPLATE_FILE_EXTENSION}`;
}

export function isTemplateFileName(fileName: string): boolean {
  return fileName.toLowerCase().endsWith(TEMPLATE_FILE_EXTENSION);
}

/** ファイルの名前から、テンプレートの名前の案(拡張子を除く) */
export function templateNameFromFile(fileName: string): string {
  return isTemplateFileName(fileName) ? fileName.slice(0, fileName.length - TEMPLATE_FILE_EXTENSION.length) : fileName;
}

/** 案件情報から、値を空にしたもの(PDF のファイル名の形は、書式なので残す) */
function emptiedInfo(info: ProjectInfo): ProjectInfo {
  return { ...EMPTY_PROJECT_INFO, pdfNamePattern: info.pdfNamePattern };
}

/**
 * レイアウトから、このレイアウトだけの案件情報(sheetInfo)と、案件情報から入る属性の値を外す。
 * ふつうの操作では、案件情報から入る属性の値は、表題欄に保存されない(setTitleBlockValue が断る)。外から来たファイルに入っていても、残さない
 */
function withoutProjectValues(layout: CadLayout): CadLayout {
  let result = layout;
  if (result.sheetInfo !== undefined) {
    const { sheetInfo: _sheetInfo, ...rest } = result;
    void _sheetInfo;
    result = rest;
  }
  const titleBlock = result.titleBlock;
  if (titleBlock?.attributes !== undefined) {
    const kept = Object.fromEntries(Object.entries(titleBlock.attributes).filter(([tag]) => !isLinkedTag(tag)));
    const { attributes: _attributes, ...tbRest } = titleBlock;
    void _attributes;
    result = { ...result, titleBlock: Object.keys(kept).length === 0 ? tbRest : { ...tbRest, attributes: kept } };
  }
  return result;
}

/**
 * 登録するテンプレートの中身にする: 図形・グループ・機械・外部参照・元の DXF・案件情報の値(共通・レイアウトごと)を外す。
 * ブロック(表題欄の定義など)・レイヤー・線種・レイアウト・印刷スタイル・スタイル(文字・寸法)は、そのまま残す。
 * 元の content は変えない。文字・寸法スタイルの表は、そのまま使う
 */
export function templateContentOf(content: ProjectContent): ProjectContent {
  const source = content.document;
  const document = createDocument({
    layers: source.layers,
    entities: [],
    lineTypes: source.lineTypes,
    ltScale: source.ltScale,
    groups: [],
    blocks: source.blocks,
    references: [],
    layouts: source.layouts.map(withoutProjectValues),
    printStyles: source.printStyles,
    projectInfo: emptiedInfo(source.projectInfo),
    machines: [],
    // 設備一覧の設定(Phase 31)は、テンプレートに残す(会社の一覧の列の形を、新しい図面でも使えるように)
    equipmentList: source.equipmentList,
    // 改訂の表(Phase 32)は、図面ごとの履歴なので残さない(レイアウトの改訂表の置き場所は、残す)
    revisions: [],
    pointStyle: source.pointStyle,
    importStats: null,
  });
  return { document, styles: content.styles, source: null, savedAt: content.savedAt };
}
