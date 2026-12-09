// DXF のバイト列(DWG なら変換後の DXF)を、内部モデルまで変換する。ワーカー(図面を開く・プロジェクトを開く)と、
// 実図面の回帰テストが、同じ手順を使う(プロジェクトを開くとき、埋め込んだ DXF から、保存したときと同じ図形を作り直すため)。
import DxfParser from "dxf-parser";
import type { IDxf } from "dxf-parser";
import { convertToCadModelWithOrigin } from "./DxfParserAdapter";
import { decodeDxfBuffer } from "./dxfEncoding";
import { extractLayerStyles } from "./layerStyles";
import type { EntityOrigin } from "./origin";
import type { ParserEntityRef } from "./originMap";
import type { CadModel } from "../../types/cad";

export type ConvertedDxf = { raw: IDxf; model: CadModel; origin: EntityOrigin; parseMs: number; convertMs: number };

/**
 * fromDwg = DWG から変換した DXF か(DWG の変換では、レイヤーのオフの印が正しく出ないため、読まない)。
 * onParsed = 解析が終わって、変換を始める前に呼ぶ(進み具合の表示のため)
 */
export function convertDxfBytes(dxfBuffer: ArrayBuffer, options: { fromDwg: boolean; onParsed?: (rawEntityCount: number | null) => void }): ConvertedDxf {
  const text = decodeDxfBuffer(dxfBuffer);
  const parseStarted = performance.now();
  const raw = new DxfParser().parseSync(text);
  if (!raw) throw new Error("DXFの解析結果が空です");
  const parseMs = performance.now() - parseStarted;
  options.onParsed?.(raw.entities?.length ?? null);
  const convertStarted = performance.now();
  const { model, origin } = convertToCadModelWithOrigin(raw, { layerStyles: extractLayerStyles(text), ignoreLayerOffFlag: options.fromDwg });
  return { raw, model, origin, parseMs, convertMs: performance.now() - convertStarted };
}

/** 元データの索引づくり(buildDxfSource)に渡す、解析器の図形の種類とハンドル */
export function parserEntityRefsOf(raw: IDxf): ParserEntityRef[] {
  return (raw.entities ?? []).map((entity) => ({ type: entity.type, handle: entity.handle === undefined ? undefined : String(entity.handle) }));
}
