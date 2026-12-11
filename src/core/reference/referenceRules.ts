// 外部参照(XREF。Phase 23)の決まり: 名前の付け方・中身の作り方・印。画面にもファイル形式にも依存しない純粋な処理。
// 外部参照は、外部の DXF(DWG は DXF に変換したもの)を読み込んだ図形を、読み取り専用の中身として持つ。
// 読み込みは、図面を開くときと同じ手順(ブロックは展開済み)。中身の図形の ID は、読み込んだときの ID のまま(置いた参照の中では「参照の ID/中身の ID」)。
import { MAX_BLOCK_LEAVES } from "../block/blockGeometry";
import { MAX_BLOCK_NAME_LENGTH, uniqueBlockName, validateBlockName } from "../block/blockRules";
import type { Checked } from "../block/blockRules";
import { importFingerprint } from "../project/importFingerprint";
import { BYLAYER_COLOR, BYLAYER_LINETYPE, BYLAYER_LINEWEIGHT } from "../style/byLayer";
import { CONTINUOUS, lineTypeKeyOf } from "../style/lineTypes";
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

// ---- 取り込み(XBIND。Phase 23b)と、DXF の書き出しで取り込んで書くとき(Phase 23a)の、レイヤーの作り方 ----

/** 取り込んだ中身のレイヤーの名前(AutoCAD のバインドと同じ形: 外部参照名$0$レイヤー名) */
export function boundLayerName(referenceName: string, layerName: string): string {
  return `${referenceName}$0$${layerName}`;
}

/** 取り込んだ中身のレイヤーを作るもの。layerFor = 中身のレイヤー名 → 取り込んだ先のレイヤー。added = 新しく足すレイヤー(足す順) */
export type LayerBinder = { layerFor: (layerName: string) => CadLayer; added: CadLayer[] };

/**
 * 取り込んだ中身のレイヤーを作る。図面に同じ名前(大文字小文字を区別しない)のレイヤーがあれば、それを使う(前に一部を取り込んだときなど)。
 * 無ければ、参照したファイルのレイヤーの色・線の太さで足す(表示する。ロックしない)。線種は、図面の線種の表(knownLineTypes の鍵)にあるときだけ写す
 */
export function createLayerBinder(reference: Pick<CadReference, "name" | "layers">, existing: readonly CadLayer[], knownLineTypes: ReadonlySet<string>): LayerBinder {
  const byKey = new Map(existing.map((layer) => [layer.name.toUpperCase(), layer]));
  // 参照したファイルのレイヤー(同じ名前は最初のもの)。中身のレイヤーごとに探し直さない
  const originals = new Map<string, CadReference["layers"][number]>();
  for (const item of reference.layers) if (!originals.has(item.name)) originals.set(item.name, item);
  const done = new Map<string, CadLayer>();
  const added: CadLayer[] = [];
  const layerFor = (layerName: string): CadLayer => {
    const known = done.get(layerName);
    if (known !== undefined) return known;
    const name = boundLayerName(reference.name, layerName);
    let layer = byKey.get(name.toUpperCase());
    if (layer === undefined) {
      const original = originals.get(layerName);
      const lineType = original?.lineType;
      layer = {
        name,
        color: original?.color ?? "#ffffff",
        visible: true,
        ...(lineType === undefined || !knownLineTypes.has(lineTypeKeyOf(lineType)) ? {} : { lineType }),
        ...(original?.lineWeight === undefined ? {} : { lineWeight: original.lineWeight }),
      };
      byKey.set(name.toUpperCase(), layer);
      added.push(layer);
    }
    done.set(layerName, layer);
    return layer;
  };
  return { layerFor, added };
}

/**
 * 取り込んだ中身の図形を、取り込んだ先のレイヤーに置く。ByLayer の印は、取り込んだ先のレイヤーで見た目が確かに同じになるものだけ残す
 * (色・線の太さが違えば、図形自身の値にする。線種は、どちらも実線のときだけ残す)。見た目は、外部参照として表示していたときと同じ
 */
export function bindEntityToLayer(entity: CadEntity, layer: CadLayer): CadEntity {
  const next = { ...entity, layer: layer.name } as CadEntity & { byLayer?: number; sourceRecord?: unknown };
  delete next.sourceRecord;
  // 文字には、線種・線の太さが無い(無いものとして比べる)
  const stroke = entity as { lineDash?: { name: string }; lineWeight?: number };
  let bits = next.byLayer ?? 0;
  if ((bits & BYLAYER_COLOR) !== 0 && entity.color.toLowerCase() !== layer.color.toLowerCase()) bits &= ~BYLAYER_COLOR;
  if ((bits & BYLAYER_LINEWEIGHT) !== 0 && (stroke.lineWeight ?? null) !== (layer.lineWeight ?? null)) bits &= ~BYLAYER_LINEWEIGHT;
  // 線種は、どちらも実線のときだけ ByLayer のまま。破線などは、同じ名前でも、参照したファイルと図面とで、線の並びが違うことがある
  // (ByLayer のままだと、DXF の書き出しやレイヤーの線種の変更で、図面の側の並びになる)ので、図形自身の線種にする
  if ((bits & BYLAYER_LINETYPE) !== 0) {
    const entitySolid = stroke.lineDash === undefined || lineTypeKeyOf(stroke.lineDash.name) === CONTINUOUS;
    const layerSolid = layer.lineType === undefined || lineTypeKeyOf(layer.lineType) === CONTINUOUS;
    if (!(entitySolid && layerSolid)) bits &= ~BYLAYER_LINETYPE;
  }
  if (bits === 0) delete next.byLayer;
  else next.byLayer = bits;
  return next;
}
