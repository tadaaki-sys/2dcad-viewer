// 外部参照(XREF。Phase 23)の決まり: 名前の付け方・中身の作り方・印。画面にもファイル形式にも依存しない純粋な処理。
// 外部参照は、外部の DXF(DWG は DXF に変換したもの)を読み込んだ図形を、読み取り専用の中身として持つ。
// 読み込みは、図面を開くときと同じ手順(ブロックは展開済み)。中身の図形の ID は、読み込んだときの ID のまま(置いた参照の中では「参照の ID/中身の ID」)。
import { MAX_BLOCK_LEAVES } from "../block/blockGeometry";
import { MAX_BLOCK_NAME_LENGTH, uniqueBlockName, validateBlockName } from "../block/blockRules";
import type { Checked } from "../block/blockRules";
import { importFingerprint } from "../project/importFingerprint";
import type { CadBlock, CadEntity, CadLayer, CadReference } from "../../types/cad";

/** 名前に使えない文字(ブロック名と同じ決まり)を置き換える文字 */
const REPLACEMENT = "_";
const FORBIDDEN_GLOBAL = /[<>/\\":;?*|=`]/g;
// eslint-disable-next-line no-control-regex
const CONTROL_GLOBAL = /[\u0000-\u001f\u007f]/g;

/** ファイル名から、拡張子とフォルダーを除いた部分 */
export function baseNameOf(fileName: string): string {
  const last = fileName.split(/[\\/]/).pop() ?? fileName;
  const dot = last.lastIndexOf(".");
  return dot > 0 ? last.slice(0, dot) : last;
}

/**
 * ファイル名から、外部参照の名前を作る(拡張子を除き、使えない文字を「_」にする)。taken(ほかの外部参照・ブロックの名前)と重なれば、
 * 名前_1・名前_2 … にする。空になる名前は「XREF」
 */
export function referenceNameFor(fileName: string, taken: ReadonlyArray<{ name: string }>): string {
  let base = baseNameOf(fileName).replace(CONTROL_GLOBAL, "").replace(FORBIDDEN_GLOBAL, REPLACEMENT).trim();
  while (base.startsWith("*")) base = base.slice(1);
  if (base === "") base = "XREF";
  base = base.slice(0, MAX_BLOCK_NAME_LENGTH);
  const keys = new Set(taken.map((item) => item.name.toUpperCase()));
  return keys.has(base.toUpperCase()) ? uniqueBlockName(base, keys) : base;
}

/** 外部参照の名前を確かめる(ブロック名と同じ決まり。ほかの外部参照・ブロックと重ならない) */
export function validateReferenceName(raw: string, taken: ReadonlyArray<{ name: string }>, except?: string): Checked<string> {
  const checked = validateBlockName(raw, taken, except);
  if (checked.ok) return checked;
  return { ok: false, error: checked.error.replace("ブロック名", "外部参照の名前").replace(/ブロック「(.*)」は、すでにあります/, "「$1」は、外部参照かブロックの名前に使われています") };
}

/** 中身の DXF の印(図形の数と、DXF のバイト列から作る。プロジェクトを開き直したとき、読み直した中身が同じかを確かめる) */
export function referenceFingerprint(entities: ReadonlyArray<Pick<CadEntity, "id" | "type">>, bytes: Uint8Array): string {
  return importFingerprint(entities, null, bytes);
}

/** 読み込んだ外部のファイル(図面を開くときと同じ手順で、図形にしたもの) */
export type LoadedReferenceFile = {
  fileName: string;
  fromDwg: boolean;
  /** 中身の DXF(DWG なら、変換したもの) */
  bytes: Uint8Array;
  entities: readonly CadEntity[];
  layers: readonly CadLayer[];
};

/**
 * 外部参照の定義を作る。中身は、表示するレイヤー(参照したファイルで、オンのレイヤー)の図形だけ(ブロックの参照は、読み込みで展開済みなので、来ない)。
 * 印は、読み込んだすべての図形から作る(開き直したときに、同じ読み込みの結果になったかを確かめるため)。
 * 中身が多すぎる(ブロックの中身の上限を超える)ときは、断る。
 */
export function buildReference(file: LoadedReferenceFile, name: string): Checked<CadReference> {
  const visible = new Set(file.layers.filter((layer) => layer.visible).map((layer) => layer.name));
  const contents = file.entities.filter((entity) => entity.type !== "INSERT" && visible.has(entity.layer));
  if (contents.length > MAX_BLOCK_LEAVES) return { ok: false, error: `図形が多すぎます(${contents.length} 個。${MAX_BLOCK_LEAVES} 個まで)` };
  const block: CadBlock = { name, basePoint: { x: 0, y: 0 }, entities: contents };
  return {
    ok: true,
    value: {
      name,
      fileName: file.fileName,
      fromDwg: file.fromDwg,
      bytes: file.bytes,
      fingerprint: referenceFingerprint(file.entities, file.bytes),
      block,
      layers: file.layers,
    },
  };
}

/** 図面の外部参照で、同じ中身(同じファイル名・同じ印)のもの。無ければ undefined(同じファイルを2回置くと、中身を共有する) */
export function sameReferenceIn(references: readonly CadReference[], fileName: string, fingerprint: string): CadReference | undefined {
  return references.find((reference) => reference.fileName === fileName && reference.fingerprint === fingerprint);
}
