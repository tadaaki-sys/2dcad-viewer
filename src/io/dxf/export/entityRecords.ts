// 図面の図形(CadEntity)から、DXF の記録(グループの並び)を作る(Phase 22)。2000版(AC1015)以降の書き方(サブクラスの印 100 を付ける)。
// 色・線種・線の太さは、ByLayer の印(byLayer)に従い、レイヤーに従う属性は書かない。
// ブロックの定義の中では、レイヤー "0" の図形の ByLayer の属性を ByBlock にする(参照の色などを受け継ぐ。この アプリの描き方と同じ見た目にするため)。
import { BYLAYER_COLOR, BYLAYER_LINETYPE, BYLAYER_LINEWEIGHT, byLayerMaskOf } from "../../../core/style/byLayer";
import { attributeDefinitionsOf, attributeValueOf, isAttributeDefinition } from "../../../core/block/blockAttributes";
import { insertMatrix } from "../../../core/block/blockGeometry";
import { transformEntityGeometry } from "../../../core/geometry/transform";
import { dimensionTextEntity, layoutDimension } from "../../../core/dimension/dimensionGeometry";
import type { DimensionLayout } from "../../../core/dimension/dimensionGeometry";
import type { CadBlock, CadDimension, CadEntity, CadInsert, CadText, EntityExtras, Point2D } from "../../../types/cad";
import { lineDashOf, lineWeightOf } from "./entityCompare";
import { dxfColorOf } from "./dxfColor";
import { checkSingleLine, group } from "./dxfGroups";
import type { DxfGroup } from "./dxfGroups";

const RAD_TO_DEG = 180 / Math.PI;

/** 線種の書き方。name = 6 の値(null なら書かない = ByLayer)、scale = 48 の値(null なら書かない) */
export type LineTypeChoice = { name: string | null; scale: number | null };

/** 書き出しの中で、図形を書くときに使う決まり(表の名前・ハンドルの払い出し・知らせ) */
export type EntityWriteContext = {
  /** 版の数(1015・1024 など) */
  readonly versionNumber: number;
  /** 新しいハンドル(16進数の大文字) */
  allocateHandle(): string;
  /** 図形の線種(ByLayer でないとき)。線種の表に足す必要があれば、ここで足す */
  lineTypeOf(entity: CadEntity): LineTypeChoice;
  /** 文字のスタイル名(STYLE の表に足す必要があれば、ここで足す) */
  textStyleOf(text: CadText): string;
  /** 寸法のスタイル名(DIMSTYLE の表に足す) */
  dimensionStyleOf(dimension: CadDimension): string;
  /** ブロックの、DXF に書く名前(BLOCKS に定義を足す) */
  blockNameOf(block: CadBlock): string;
  /** 寸法の表示用のブロック(*D…)を定義し、その名前を返す */
  defineDimensionBlock(dimension: CadDimension, layout: DimensionLayout | null): string;
  /** 色番号で表せず、近い色番号にした数(2000版) */
  noteApproximatedColor(): void;
};

/** どこに書く図形か。model = 図面、block = ブロックの定義の中、dimensionBlock = 寸法の表示用のブロックの中 */
export type EntityPlace = "model" | "block" | "dimensionBlock";

const point3 = (codeX: number, p: Point2D): DxfGroup[] => [group(codeX, p.x), group(codeX + 10, p.y), group(codeX + 20, 0)];

/** 数値が有限か(書けない値は、図形ごとに理由を付けて断る) */
function assertFinite(entity: CadEntity, values: readonly number[]): void {
  if (!values.every((value) => Number.isFinite(value))) throw new Error(`座標が有限でない図形(${entity.type})は、DXF に書けません`);
}

/** 共通の属性(AcDbEntity)のグループ: 8 レイヤー、6 線種、62・420 色、370 線の太さ、48 線種尺度 */
export function attributeGroups(entity: CadEntity, context: EntityWriteContext, place: EntityPlace): DxfGroup[] {
  checkSingleLine(entity.layer, "レイヤー名");
  const groups: DxfGroup[] = [group(8, entity.layer)];
  const bits = byLayerMaskOf(entity);
  // 寸法の表示用ブロックの中身は、寸法の色・線種を受け継ぐ(ByBlock)。線の太さは細線(既定値)
  if (place === "dimensionBlock") {
    groups.push(group(6, "BYBLOCK"), group(62, 0), group(370, -3));
    return groups;
  }
  const inheritsFromInsert = place === "block" && entity.layer === "0";
  const hasLineStyle = entity.type !== "TEXT" && entity.type !== "POINT";

  if (hasLineStyle) {
    if ((bits & BYLAYER_LINETYPE) !== 0) {
      if (inheritsFromInsert) groups.push(group(6, "BYBLOCK"));
    } else {
      const choice = context.lineTypeOf(entity);
      if (choice.name !== null) groups.push(group(6, choice.name));
    }
  }
  if ((bits & BYLAYER_COLOR) !== 0) {
    if (inheritsFromInsert) groups.push(group(62, 0));
  } else {
    const color = dxfColorOf(entity.color, context.versionNumber);
    if (color.approximated) context.noteApproximatedColor();
    groups.push(group(62, color.index));
    if (color.trueColor !== null) groups.push(group(420, color.trueColor));
  }
  if (hasLineStyle && entity.type !== "DIMENSION") {
    if ((bits & BYLAYER_LINEWEIGHT) !== 0) {
      if (inheritsFromInsert) groups.push(group(370, -2));
    } else {
      groups.push(group(370, lineWeightOf(entity) ?? -3));
    }
  }
  if (hasLineStyle) {
    const scale = (bits & BYLAYER_LINETYPE) !== 0 || lineDashOf(entity) === undefined ? entity.lineTypeScale : context.lineTypeOf(entity).scale;
    if (scale !== undefined && scale !== null && scale !== 1) groups.push(group(48, scale));
  }
  return groups;
}

function head(type: string, handle: string, owner: string | null): DxfGroup[] {
  const groups: DxfGroup[] = [group(0, type), group(5, handle)];
  if (owner !== null) groups.push(group(330, owner));
  groups.push(group(100, "AcDbEntity"));
  return groups;
}

/** MTEXT の本文の書き方(\ → \\、{ } → \{ \}、改行 → \P) */
export function mtextContent(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/\r?\n/g, "\\P");
}

/** MTEXT の本文を、250 文字ずつのグループ(3 を続け、最後を 1)に分ける。書式の \ の直後では分けない */
export function mtextChunks(content: string): DxfGroup[] {
  const chars = [...content];
  const groups: DxfGroup[] = [];
  let start = 0;
  while (chars.length - start > 250) {
    let end = start + 250;
    // \ で終わる区切りにしない(\\ の組の途中・\P の途中で分けない)
    let backslashes = 0;
    for (let i = end - 1; i >= start && chars[i] === "\\"; i--) backslashes++;
    if (backslashes % 2 === 1) end--;
    groups.push(group(3, chars.slice(start, end).join("")));
    start = end;
  }
  groups.push(group(1, chars.slice(start).join("")));
  return groups;
}

const H_ALIGN: Readonly<Record<CadText["horizontalAlign"], number>> = { left: 0, center: 1, right: 2 };
const V_ALIGN: Readonly<Record<CadText["verticalAlign"], number>> = { baseline: 0, bottom: 1, middle: 2, top: 3 };

/** MTEXT の配置の番号(1〜9。左上から右下)。基準線(baseline)は、下にする(MTEXT に基準線の配置は無い) */
export function mtextAttachment(text: Pick<CadText, "horizontalAlign" | "verticalAlign">): number {
  const row = text.verticalAlign === "top" ? 0 : text.verticalAlign === "middle" ? 1 : 2;
  return row * 3 + H_ALIGN[text.horizontalAlign] + 1;
}

/** 文字を MTEXT で書くか(複数行文字・改行を含む文字) */
export function writesAsMText(text: CadText): boolean {
  return text.isMText === true || text.text.includes("\n");
}

/** TEXT の本体(AcDbText)のグループ。attribute = ATTRIB・ATTDEF の本体として使う(2つ目の AcDbText の後に、呼び出し側が続ける) */
function textBodyGroups(text: CadText, context: EntityWriteContext, value: string): { first: DxfGroup[]; valign: DxfGroup[] } {
  checkSingleLine(value, "文字");
  const halign = H_ALIGN[text.horizontalAlign];
  const valign = V_ALIGN[text.verticalAlign];
  const first: DxfGroup[] = [group(100, "AcDbText"), ...point3(10, text.position), group(40, text.height), group(1, value)];
  const degrees = text.rotation * RAD_TO_DEG;
  if (degrees !== 0) first.push(group(50, degrees));
  const widthFactor = text.widthFactor ?? 1;
  if (widthFactor !== 1) first.push(group(41, widthFactor));
  if (text.italic === true) first.push(group(51, 15));
  first.push(group(7, context.textStyleOf(text)));
  if (halign !== 0) first.push(group(72, halign));
  if (halign !== 0 || valign !== 0) first.push(...point3(11, text.position));
  return { first, valign: valign !== 0 ? [group(73, valign)] : [] };
}

function textGroups(text: CadText, context: EntityWriteContext, handle: string, owner: string | null, place: EntityPlace, forceMText: boolean): DxfGroup[] {
  assertFinite(text, [text.position.x, text.position.y, text.height, text.rotation]);
  if (forceMText || writesAsMText(text)) {
    // 斜体(\Q)・幅係数(\W)は、MTEXT の書式のコードで書く
    const widthFactor = text.widthFactor ?? 1;
    const content = (text.italic === true ? "\\Q15;" : "") + (widthFactor !== 1 ? `\\W${widthFactor};` : "") + mtextContent(text.text);
    return [
      ...head("MTEXT", handle, owner),
      ...attributeGroups(text, context, place),
      group(100, "AcDbMText"),
      ...point3(10, text.position),
      group(40, text.height),
      group(41, text.boxWidth ?? 0),
      group(71, mtextAttachment(text)),
      group(72, 1),
      ...mtextChunks(content),
      group(7, context.textStyleOf(text)),
      ...point3(11, { x: Math.cos(text.rotation), y: Math.sin(text.rotation) }),
    ];
  }
  const body = textBodyGroups(text, context, text.text);
  return [...head("TEXT", handle, owner), ...attributeGroups(text, context, place), ...body.first, group(100, "AcDbText"), ...body.valign];
}

/** 属性定義(ATTDEF)。ブロックの定義の中だけ */
function attdefGroups(text: CadText & { attribute: NonNullable<CadText["attribute"]> }, context: EntityWriteContext, handle: string, owner: string | null, place: EntityPlace): DxfGroup[] {
  assertFinite(text, [text.position.x, text.position.y, text.height, text.rotation]);
  checkSingleLine(text.attribute.prompt, "属性の問い");
  const body = textBodyGroups(text, context, text.attribute.defaultValue);
  return [
    ...head("ATTDEF", handle, owner),
    ...attributeGroups(text, context, place),
    ...body.first,
    group(100, "AcDbAttributeDefinition"),
    group(3, text.attribute.prompt),
    group(2, text.text.toUpperCase()),
    group(70, text.attribute.invisible === true ? 1 : 0),
    ...body.valign.map((item) => group(74, Number(item.value))),
  ];
}

function dimensionGroups(dimension: CadDimension & EntityExtras, context: EntityWriteContext, handle: string, owner: string | null, place: EntityPlace): DxfGroup[] {
  const points = [dimension.p1, dimension.p2, dimension.position, ...(dimension.p3 === undefined ? [] : [dimension.p3])];
  assertFinite(dimension, points.flatMap((p) => [p.x, p.y]));
  const layout = layoutDimension(dimension);
  const blockName = context.defineDimensionBlock(dimension, layout);
  const textPosition = layout?.text.position ?? dimension.position;
  const groups: DxfGroup[] = [...head("DIMENSION", handle, owner), ...attributeGroups(dimension, context, place), group(100, "AcDbDimension"), group(2, blockName)];
  const userText = 128;
  const ownBlock = 32;
  switch (dimension.kind) {
    case "linear":
    case "aligned": {
      const angle = dimension.kind === "linear" ? (dimension.rotation ?? 0) : Math.atan2(dimension.p2.y - dimension.p1.y, dimension.p2.x - dimension.p1.x);
      // 寸法線の上の点(2本目の補助線の起点を、寸法線へ写した点)
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      const t = (dimension.p2.x - dimension.position.x) * ux + (dimension.p2.y - dimension.position.y) * uy;
      const onLine = { x: dimension.position.x + ux * t, y: dimension.position.y + uy * t };
      groups.push(...point3(10, onLine), ...point3(11, textPosition), group(70, (dimension.kind === "linear" ? 0 : 1) | ownBlock | userText));
      if (layout !== null) groups.push(group(42, layout.value));
      groups.push(group(3, context.dimensionStyleOf(dimension)), group(100, "AcDbAlignedDimension"), ...point3(13, dimension.p1), ...point3(14, dimension.p2));
      if (dimension.kind === "linear") groups.push(group(50, angle * RAD_TO_DEG), group(100, "AcDbRotatedDimension"));
      return groups;
    }
    case "radius":
    case "diameter": {
      // 直径: 10 = 円周上の反対側の点、15 = 円周上の点。半径: 10 = 中心、15 = 円周上の点
      const far = { x: 2 * dimension.p1.x - dimension.p2.x, y: 2 * dimension.p1.y - dimension.p2.y };
      const isDiameter = dimension.kind === "diameter";
      groups.push(...point3(10, isDiameter ? far : dimension.p1), ...point3(11, textPosition), group(70, (isDiameter ? 3 : 4) | ownBlock | userText));
      if (layout !== null) groups.push(group(42, layout.value));
      groups.push(group(3, context.dimensionStyleOf(dimension)), group(100, isDiameter ? "AcDbDiametricDimension" : "AcDbRadialDimension"), ...point3(15, dimension.p2), group(40, 0));
      return groups;
    }
    case "angular": {
      const p3 = dimension.p3 ?? dimension.p2;
      groups.push(...point3(10, dimension.position), ...point3(11, textPosition), group(70, 5 | ownBlock | userText));
      if (layout !== null) groups.push(group(42, layout.value));
      groups.push(group(3, context.dimensionStyleOf(dimension)), group(100, "AcDb3PointAngularDimension"), ...point3(13, dimension.p2), ...point3(14, p3), ...point3(15, dimension.p1));
      return groups;
    }
  }
}

/** 参照(INSERT)と、属性があれば ATTRIB・SEQEND */
function insertGroups(insert: CadInsert & EntityExtras, context: EntityWriteContext, handle: string, owner: string | null, place: EntityPlace): DxfGroup[] {
  assertFinite(insert, [insert.position.x, insert.position.y, insert.scale, insert.rotation]);
  const definitions = attributeDefinitionsOf(insert.block);
  const name = context.blockNameOf(insert.block);
  const yScale = insert.mirrored === true ? -insert.scale : insert.scale;
  const groups: DxfGroup[] = [...head("INSERT", handle, owner), ...attributeGroups(insert, context, place), group(100, "AcDbBlockReference")];
  if (definitions.length > 0) groups.push(group(66, 1));
  groups.push(group(2, name), ...point3(10, insert.position));
  if (insert.scale !== 1 || yScale !== 1) groups.push(group(41, insert.scale), group(42, yScale), group(43, insert.scale));
  const degrees = insert.rotation * RAD_TO_DEG;
  if (degrees !== 0) groups.push(group(50, degrees));
  if (definitions.length === 0) return groups;

  // 属性の値(ATTRIB)。位置・向き・大きさは、定義の属性定義を、参照の変換で写したもの(この アプリの表示と同じ)
  const matrix = insertMatrix(insert);
  for (const child of insert.block.entities) {
    if (!isAttributeDefinition(child)) continue;
    const definition = definitions.find((item) => item.tag === child.text.toUpperCase());
    if (definition === undefined) continue;
    const placed = transformEntityGeometry({ ...child, layer: child.layer === "0" ? insert.layer : child.layer }, matrix) as CadText;
    const value = attributeValueOf(insert, definition);
    const body = textBodyGroups(placed, context, value);
    const attribute: CadEntity = child.layer === "0" ? { ...placed, color: insert.color, byLayer: insert.byLayer } : placed;
    groups.push(
      ...head("ATTRIB", context.allocateHandle(), handle),
      ...attributeGroups(attribute, context, "model"),
      ...body.first,
      group(100, "AcDbAttribute"),
      group(2, definition.tag),
      group(70, definition.invisible ? 1 : 0),
      ...body.valign.map((item) => group(74, Number(item.value))),
    );
  }
  groups.push(...head("SEQEND", context.allocateHandle(), handle), group(8, insert.layer));
  return groups;
}

/**
 * 図形の記録のグループ。handle = この記録のハンドル、owner = 持ち主(モデル空間・ブロックの BLOCK_RECORD のハンドル。無ければ null)。
 * asMText = 文字を、必ず MTEXT で書く(元の記録が MTEXT のとき)
 */
export function entityRecordGroups(entity: CadEntity, context: EntityWriteContext, options: { handle: string; owner: string | null; place: EntityPlace; asMText?: boolean }): DxfGroup[] {
  const { handle, owner, place } = options;
  switch (entity.type) {
    case "LINE":
      assertFinite(entity, [entity.start.x, entity.start.y, entity.end.x, entity.end.y]);
      return [...head("LINE", handle, owner), ...attributeGroups(entity, context, place), group(100, "AcDbLine"), ...point3(10, entity.start), ...point3(11, entity.end)];
    case "CIRCLE":
      assertFinite(entity, [entity.center.x, entity.center.y, entity.radius]);
      return [...head("CIRCLE", handle, owner), ...attributeGroups(entity, context, place), group(100, "AcDbCircle"), ...point3(10, entity.center), group(40, entity.radius)];
    case "ARC":
      assertFinite(entity, [entity.center.x, entity.center.y, entity.radius, entity.startAngle, entity.endAngle]);
      return [
        ...head("ARC", handle, owner),
        ...attributeGroups(entity, context, place),
        group(100, "AcDbCircle"),
        ...point3(10, entity.center),
        group(40, entity.radius),
        group(100, "AcDbArc"),
        group(50, entity.startAngle * RAD_TO_DEG),
        group(51, entity.endAngle * RAD_TO_DEG),
      ];
    case "LWPOLYLINE":
    case "POLYLINE": {
      assertFinite(entity, entity.vertices.flatMap((p) => [p.x, p.y]));
      const groups = [...head("LWPOLYLINE", handle, owner), ...attributeGroups(entity, context, place), group(100, "AcDbPolyline"), group(90, entity.vertices.length), group(70, entity.closed ? 1 : 0)];
      for (const vertex of entity.vertices) groups.push(group(10, vertex.x), group(20, vertex.y));
      return groups;
    }
    case "ELLIPSE": {
      assertFinite(entity, [entity.center.x, entity.center.y, entity.majorRadius, entity.minorRadius, entity.rotation, entity.startParam, entity.endParam]);
      if (!(entity.majorRadius > 0) || !(entity.minorRadius > 0)) throw new Error("半径が 0 の楕円は、DXF に書けません");
      // DXF の楕円は、長軸が短軸以上(比が 1 以下)。長さが逆なら、軸を 90 度回し、角度をずらす
      const swap = entity.minorRadius > entity.majorRadius;
      const major = swap ? entity.minorRadius : entity.majorRadius;
      const ratio = swap ? entity.majorRadius / entity.minorRadius : entity.minorRadius / entity.majorRadius;
      const axisAngle = entity.rotation + (swap ? Math.PI / 2 : 0);
      const shift = swap ? -Math.PI / 2 : 0;
      const full = Math.abs(entity.endParam - entity.startParam) >= 2 * Math.PI - 1e-12;
      return [
        ...head("ELLIPSE", handle, owner),
        ...attributeGroups(entity, context, place),
        group(100, "AcDbEllipse"),
        ...point3(10, entity.center),
        ...point3(11, { x: major * Math.cos(axisAngle), y: major * Math.sin(axisAngle) }),
        group(40, ratio),
        group(41, full ? 0 : entity.startParam + shift),
        group(42, full ? 2 * Math.PI : entity.endParam + shift),
      ];
    }
    case "SPLINE": {
      // 折れ線に近似した点列だけを持つので、次数 1(折れ線と同じ形)のスプラインとして書く。閉じたものは、始点を最後に繰り返す
      const points = entity.closed && entity.points.length > 0 ? [...entity.points, entity.points[0]] : entity.points;
      assertFinite(entity, points.flatMap((p) => [p.x, p.y]));
      if (points.length < 2) throw new Error("点が 2 つ未満のスプラインは、DXF に書けません");
      const knots = [0, ...points.map((_, i) => i), points.length - 1];
      const groups = [
        ...head("SPLINE", handle, owner),
        ...attributeGroups(entity, context, place),
        group(100, "AcDbSpline"),
        group(70, 8),
        group(71, 1),
        group(72, knots.length),
        group(73, points.length),
        group(74, 0),
      ];
      for (const knot of knots) groups.push(group(40, knot));
      for (const p of points) groups.push(...point3(10, p));
      return groups;
    }
    case "POINT":
      assertFinite(entity, [entity.position.x, entity.position.y]);
      return [...head("POINT", handle, owner), ...attributeGroups(entity, context, place), group(100, "AcDbPoint"), ...point3(10, entity.position)];
    case "TEXT":
      if (place === "block" && isAttributeDefinition(entity)) return attdefGroups(entity, context, handle, owner, place);
      return textGroups(entity, context, handle, owner, place, options.asMText === true);
    case "DIMENSION":
      return dimensionGroups(entity, context, handle, owner, place);
    case "INSERT":
      return insertGroups(entity, context, handle, owner, place);
  }
}

/** 寸法の表示用ブロックの中身(寸法線・補助線 = LINE、角度の弧 = ARC、矢印 = SOLID、数値 = TEXT)。座標は図面の座標のまま(基準点 0,0) */
export function dimensionBlockGroups(dimension: CadDimension, layout: DimensionLayout | null, context: EntityWriteContext, owner: string): DxfGroup[][] {
  if (layout === null) return [];
  const base = { layer: "0", color: dimension.color } as const;
  const records: DxfGroup[][] = [];
  for (const [start, end] of layout.segments) {
    records.push(entityRecordGroups({ id: "", type: "LINE", ...base, start, end }, context, { handle: context.allocateHandle(), owner, place: "dimensionBlock" }));
  }
  if (layout.arc !== null) {
    const { center, radius, startAngle, sweep } = layout.arc;
    const from = sweep >= 0 ? startAngle : startAngle + sweep;
    const span = Math.abs(sweep);
    records.push(
      entityRecordGroups({ id: "", type: "ARC", ...base, center, radius, startAngle: from, endAngle: from + span }, context, { handle: context.allocateHandle(), owner, place: "dimensionBlock" }),
    );
  }
  for (const [p, q, r] of layout.arrows) {
    // 塗りつぶしの三角形。SOLID の4点目は3点目と同じ
    records.push([
      ...head("SOLID", context.allocateHandle(), owner),
      group(8, "0"),
      group(6, "BYBLOCK"),
      group(62, 0),
      group(370, -3),
      group(100, "AcDbTrace"),
      ...point3(10, p),
      ...point3(11, q),
      ...point3(12, r),
      ...point3(13, r),
    ]);
  }
  const text = dimensionTextEntity(dimension, layout);
  records.push(entityRecordGroups({ ...text, layer: "0" }, context, { handle: context.allocateHandle(), owner, place: "dimensionBlock" }));
  return records;
}
