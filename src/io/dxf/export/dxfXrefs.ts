// DXF の書き出し(Phase 22)での、外部参照(Phase 23)の扱い。書き出しの前に、図面を書き出す形に直す(書き方の本体 dxfPatch は、ほぼ変えない)。
//
// 外部参照ごとに、書き出しの画面で選ぶ:
// - external(外部参照として書く): 中身の無いブロック(70 = 4: 外部参照。1 = 参照するファイルの名前)と、それを置く INSERT を書く。
//   AutoCAD などは、書き出した DXF と同じフォルダーにあるファイルを読む。AutoCAD は DXF を外部参照として読めないので、DWG の参照の既定。
// - bind(図形を取り込んで書く): 中身を、ふつうのブロックとして書く。中身のレイヤーは「外部参照名$0$レイヤー名」(AutoCAD のバインドと同じ形)。
//   中身の色・線種・線の太さは、表示と同じく図形自身のもの(ByLayer にしない)。
//   DXF の参照の既定。
// 非表示にした参照は、書き出さない(DXF の INSERT には、表示・非表示の区別が無いため)。ロックも、DXF には書けない(知らせるだけ)。
import { createDocument } from "../../../core/model/document";
import type { CadDocument } from "../../../core/model/document";
import type { CadBlock, CadEntity, CadInsert, CadLayer, CadReference } from "../../../types/cad";

export type XrefExportMode = "external" | "bind";
/** 外部参照の名前 → 書き方。無い名前は、既定(defaultXrefMode) */
export type XrefExportChoices = Readonly<Record<string, XrefExportMode>>;

/** 既定の書き方: DWG の参照は外部参照として、DXF の参照は図形を取り込んで書く(AutoCAD は DXF を外部参照として読めないため) */
export function defaultXrefMode(reference: Pick<CadReference, "fromDwg">): XrefExportMode {
  return reference.fromDwg ? "external" : "bind";
}

export function xrefModeOf(reference: Pick<CadReference, "name" | "fromDwg">, choices: XrefExportChoices): XrefExportMode {
  return choices[reference.name] ?? defaultXrefMode(reference);
}

/** バインドしたときの、中身のレイヤーの名前(AutoCAD のバインドと同じ形) */
export function boundLayerName(referenceName: string, layerName: string): string {
  return `${referenceName}$0$${layerName}`;
}

function isXrefInsert(entity: CadEntity): entity is CadInsert & { xref: NonNullable<CadInsert["xref"]> } {
  return entity.type === "INSERT" && entity.xref !== undefined;
}

/** 書き出しの画面に出す、外部参照の注意(選んだ書き方ごと) */
export function xrefExportWarnings(document: CadDocument, choices: XrefExportChoices): string[] {
  const warnings: string[] = [];
  const placements = document.entities.filter(isXrefInsert);
  for (const reference of document.references) {
    const mode = xrefModeOf(reference, choices);
    if (mode === "external") {
      warnings.push(
        reference.fromDwg
          ? `外部参照「${reference.name}」は、ファイル「${reference.fileName}」を参照する形で書きます。開くときは、書き出す DXF と同じフォルダーに、そのファイルを置いてください`
          : `外部参照「${reference.name}」は DXF のファイル(${reference.fileName})です。AutoCAD は、DXF を外部参照として読めません(読めるのは DWG だけ)。「図形を取り込んで書く」をお勧めします`,
      );
    } else {
      warnings.push(`外部参照「${reference.name}」は、中身を、ブロックとして書き込みます(レイヤーは「${boundLayerName(reference.name, "…")}」)。元のファイルとのつながりは無くなります`);
    }
  }
  const hidden = placements.filter((entity) => entity.xref.hidden).length;
  if (hidden > 0) warnings.push(`非表示にした外部参照 ${hidden} 個は、書き出しません(DXF には、表示・非表示を書けないため)`);
  const locked = placements.filter((entity) => entity.xref.locked && !entity.xref.hidden).length;
  if (locked > 0) warnings.push(`外部参照のロック(${locked} 個)は、DXF には書けません(ロックの無い参照として書きます)`);
  return warnings;
}

/**
 * 書き出す形にした図面。external = 外部参照として書くブロック(中身を書かず、参照するファイルの名前を書く)。
 * notes = 書き出しの知らせ
 */
export type PreparedXrefs = { document: CadDocument; external: ReadonlyMap<CadBlock, string>; notes: string[] };

/**
 * 図面の外部参照を、書き出す形に直す。外部参照が無ければ、図面をそのまま返す。
 * バインドする参照は、ふつうのブロックの参照にし、中身のレイヤー(「名前$0$レイヤー名」)を、レイヤーの表に足す。非表示の参照は取り除く
 */
export function prepareXrefsForExport(document: CadDocument, choices: XrefExportChoices): PreparedXrefs {
  const external = new Map<CadBlock, string>();
  if (document.references.length === 0) return { document, external, notes: [] };
  const notes: string[] = [];
  const takenLayers = new Set(document.layers.map((layer) => layer.name.toUpperCase()));
  const knownLineTypes = new Set(document.lineTypes.map((lineType) => lineType.name.trim().toUpperCase()));
  const addedLayers: CadLayer[] = [];
  const bound = new Map<CadBlock, CadBlock>();
  const boundNames: string[] = [];
  for (const reference of document.references) {
    if (xrefModeOf(reference, choices) === "external") {
      external.set(reference.block, reference.fileName);
      continue;
    }
    // 中身のレイヤーを、「名前$0$レイヤー名」にする(図面のレイヤーと重なれば、後ろに番号)
    const layerNames = new Map<string, string>();
    const layerFor = (name: string): string => {
      const known = layerNames.get(name);
      if (known !== undefined) return known;
      const base = boundLayerName(reference.name, name);
      let candidate = base;
      for (let n = 2; takenLayers.has(candidate.toUpperCase()); n++) candidate = `${base}_${n}`;
      takenLayers.add(candidate.toUpperCase());
      layerNames.set(name, candidate);
      const original = reference.layers.find((layer) => layer.name === name);
      addedLayers.push({
        name: candidate,
        color: original?.color ?? "#ffffff",
        visible: true,
        // レイヤーの線種は、図面の線種の表にあるときだけ写す(無い線種は、DXF に書けない)
        ...(original?.lineType === undefined || !knownLineTypes.has(original.lineType.trim().toUpperCase()) ? {} : { lineType: original.lineType }),
        ...(original?.lineWeight === undefined ? {} : { lineWeight: original.lineWeight }),
      });
      return candidate;
    };
    // 中身は、このアプリの表示と同じく、色・線種・線の太さを図形自身のものにする(ByLayer の印を外す)。
    // 参照したファイルの線種は、図面の線種の表に無いことがあり、ByLayer のままだと、読み直すと別の線種になるため
    const entities = reference.block.entities.map((entity) => {
      const next = { ...entity, layer: layerFor(entity.layer) } as CadEntity & { byLayer?: number };
      delete next.byLayer;
      return next as CadEntity;
    });
    bound.set(reference.block, { name: reference.name, basePoint: reference.block.basePoint, entities });
    boundNames.push(reference.name);
  }

  const removed = new Set<string>();
  const entities: CadEntity[] = [];
  for (const entity of document.entities) {
    if (!isXrefInsert(entity)) {
      entities.push(entity);
      continue;
    }
    if (entity.xref.hidden) {
      removed.add(entity.id);
      continue;
    }
    const block = bound.get(entity.block);
    if (block === undefined) {
      entities.push(entity);
      continue;
    }
    const { xref: _xref, ...rest } = entity;
    void _xref;
    entities.push({ ...rest, block });
  }
  const groups =
    removed.size === 0
      ? document.groups
      : document.groups.map((group) => ({ ...group, ids: group.ids.filter((id) => !removed.has(id)) })).filter((group) => group.ids.length > 0);
  if (removed.size > 0) notes.push(`非表示にした外部参照 ${removed.size} 個は、書き出していません`);
  if (boundNames.length > 0) notes.push(`外部参照 ${boundNames.length} 個(${boundNames.join("・")})の中身を、ブロックとして書き込みました`);
  if (external.size > 0) notes.push(`外部参照 ${external.size} 個を、ファイル(${[...external.values()].join("・")})を参照する形で書きました。書き出した DXF と同じフォルダーに、そのファイルを置いてください`);
  const references = document.references.filter((reference) => external.has(reference.block));
  // 図形・レイヤーの索引を作り直す(図形を取り除き、レイヤーを足したため)。lineTypes は、すでに表になっているもの(作り直しても同じ)
  const prepared = createDocument({
    layers: [...document.layers, ...addedLayers],
    entities,
    lineTypes: document.lineTypes,
    ltScale: document.ltScale,
    groups,
    blocks: [...document.blocks, ...bound.values()],
    references,
    pointStyle: document.pointStyle,
    importStats: document.importStats,
  });
  return { document: { ...prepared, nextNewId: document.nextNewId }, external, notes };
}
