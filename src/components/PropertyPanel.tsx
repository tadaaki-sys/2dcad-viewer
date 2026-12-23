import type { CadEntity, DimensionAnchor } from "../types/cad";
import { polylineLength, distance, normalizeArcSpan } from "../core/geometry/geometry";
import { formatMm } from "../utils/format";
import { getEntityPoints } from "../core/geometry/entityGeometry";
import { layoutDimension } from "../core/dimension/dimensionGeometry";
import { DIMENSION_KIND_LABELS } from "../core/dimension/dimensionStyle";
import { BYLAYER_COLOR, BYLAYER_LINETYPE, BYLAYER_LINEWEIGHT, followsLayer } from "../core/style/byLayer";
import { insertAttributesOf } from "../app/document/attributeEditing";
import { PropertyEditor } from "./PropertyEditor";
import { insertParametersOf } from "../app/document/parametric";
import { formatParameter } from "../core/block/parametric";
import type { PropertyEditorProps } from "./PropertyEditor";
import "./PropertyPanel.css";

type PropertyPanelProps = {
  entities: CadEntity[];
  /** 編集の入口(Phase 18)。渡さなければ、表示専用。editable は、選択のうち、編集できる図形 */
  editor?: Omit<PropertyEditorProps, "entities"> & { editable: readonly CadEntity[] };
  /** 外部参照(Phase 23)の名前から、参照したファイルの名前を引く(置いた外部参照の表示に使う) */
  referenceFileOf?: (name: string) => string | undefined;
  /** 図形に付いた拘束の説明(Phase 34。無ければ null) */
  constraintTextOf?: (id: string) => string | null;
};

type Row = { label: string; value: string };

function radiansToDegrees(radians: number): number {
  return (radians * 180) / Math.PI;
}

/** 参照の位置の表示 */
function anchorText(anchor: DimensionAnchor): string {
  return anchor.kind === "vertex" ? `vertex ${anchor.index}` : anchor.kind;
}

function entityLength(entity: CadEntity): number {
  if (entity.type === "LINE") return distance(entity.start, entity.end);
  if (entity.type === "CIRCLE") return 2 * Math.PI * entity.radius;
  if (entity.type === "ARC") return entity.radius * normalizeArcSpan(entity.startAngle, entity.endAngle);
  if (entity.type === "TEXT" || entity.type === "POINT" || entity.type === "DIMENSION" || entity.type === "INSERT") return 0;
  // 楕円(弧)の正確な弧長は楕円積分が必要なため、既存のテッセレーション点を使った近似で済ませる
  if (entity.type === "ELLIPSE") return polylineLength(getEntityPoints(entity), false);
  if (entity.type === "SPLINE") return polylineLength(entity.points, entity.closed);
  return polylineLength(entity.vertices, entity.closed);
}

function buildSingleEntityRows(entity: CadEntity, referenceFileOf?: (name: string) => string | undefined): Row[] {
  const rows: Row[] = [
    { label: "Entity Type", value: entity.type },
    { label: "Layer", value: entity.layer },
  ];
  // 色・線種・線の太さ: レイヤーの設定に従う属性(ByLayer)には、印を付けて見せる(Phase 17)
  rows.push({ label: "Color", value: `${entity.color}${followsLayer(entity, BYLAYER_COLOR) ? " (ByLayer)" : ""}` });
  if (entity.type !== "TEXT" && entity.type !== "POINT" && (entity.lineDash || followsLayer(entity, BYLAYER_LINETYPE))) {
    rows.push({ label: "Linetype", value: `${entity.lineDash?.name ?? "CONTINUOUS"}${followsLayer(entity, BYLAYER_LINETYPE) ? " (ByLayer)" : ""}` });
  }
  if (entity.type !== "TEXT" && entity.type !== "POINT" && (entity.lineWeight !== undefined || followsLayer(entity, BYLAYER_LINEWEIGHT))) {
    rows.push({ label: "Lineweight", value: `${entity.lineWeight === undefined ? "Default" : `${(entity.lineWeight / 100).toFixed(2)} mm`}${followsLayer(entity, BYLAYER_LINEWEIGHT) ? " (ByLayer)" : ""}` });
  }

  if (entity.type === "LINE") {
    rows.push(
      { label: "Start X/Y", value: `${formatMm(entity.start.x)}, ${formatMm(entity.start.y)}` },
      { label: "End X/Y", value: `${formatMm(entity.end.x)}, ${formatMm(entity.end.y)}` },
      { label: "Length", value: formatMm(entityLength(entity)) },
    );
  } else if (entity.type === "CIRCLE") {
    rows.push(
      { label: "Center X/Y", value: `${formatMm(entity.center.x)}, ${formatMm(entity.center.y)}` },
      { label: "Radius", value: formatMm(entity.radius) },
      { label: "Circumference", value: formatMm(entityLength(entity)) },
    );
  } else if (entity.type === "ARC") {
    rows.push(
      { label: "Center X/Y", value: `${formatMm(entity.center.x)}, ${formatMm(entity.center.y)}` },
      { label: "Radius", value: formatMm(entity.radius) },
      { label: "Start/End Angle", value: `${radiansToDegrees(entity.startAngle).toFixed(1)}°, ${radiansToDegrees(entity.endAngle).toFixed(1)}°` },
      { label: "Arc Length", value: formatMm(entityLength(entity)) },
    );
  } else if (entity.type === "POINT") {
    rows.push({ label: "Position X/Y", value: `${formatMm(entity.position.x)}, ${formatMm(entity.position.y)}` });
  } else if (entity.type === "TEXT") {
    rows.push(
      { label: "Position X/Y", value: `${formatMm(entity.position.x)}, ${formatMm(entity.position.y)}` },
      { label: "Text Height", value: formatMm(entity.height) },
      { label: "Content", value: entity.text.replace(/\n/g, " / ") },
    );
    // 新しく描いた文字だけが持つ属性(取り込んだ文字には、無い)
    if (entity.isMText === true) rows.push({ label: "Type", value: "MTEXT" });
    if (entity.boxWidth !== undefined) rows.push({ label: "Box Width", value: formatMm(entity.boxWidth) });
    if (entity.fontFamily !== undefined) rows.push({ label: "Font", value: entity.fontFamily });
    if (entity.italic === true) rows.push({ label: "Italic", value: "Yes" });
    if (entity.widthFactor !== undefined && entity.widthFactor !== 1) rows.push({ label: "Width Factor", value: String(entity.widthFactor) });
    if (entity.styleName !== undefined) rows.push({ label: "Text Style", value: entity.styleName });
    // 属性定義(Phase 20d。内容 = タグ)
    if (entity.attribute !== undefined) {
      rows.push(
        { label: "Attribute Tag", value: entity.text },
        { label: "Attribute Prompt", value: entity.attribute.prompt },
        { label: "Attribute Default", value: entity.attribute.defaultValue },
        { label: "Attribute Invisible", value: entity.attribute.invisible === true ? "Yes" : "No" },
      );
    }
  } else if (entity.type === "DIMENSION") {
    const layout = layoutDimension(entity);
    rows.push(
      { label: "Dimension Type", value: DIMENSION_KIND_LABELS[entity.kind] },
      { label: "Measurement", value: layout === null ? "(計算できません)" : layout.text.text },
      { label: "Text Height", value: formatMm(entity.values.textHeight) },
      { label: "Arrow Size", value: formatMm(entity.values.arrowSize) },
      { label: "Decimal Places", value: `${entity.values.decimals} / ${entity.values.angleDecimals}` },
      { label: "Units", value: entity.values.unit },
      { label: "Extension Offset", value: formatMm(entity.values.extensionOffset) },
    );
    if (entity.styleName !== undefined) rows.push({ label: "Dimension Style", value: entity.styleName });
    const refs = entity.refs ?? [];
    rows.push({ label: "Associativity", value: refs.length === 0 ? "None" : refs.some((ref) => ref.broken === true) ? "Broken Reference" : "Associated" });
    for (const ref of refs) rows.push({ label: `Reference ${ref.slot}`, value: `${ref.id} ${anchorText(ref.anchor)}${ref.broken === true ? " (broken)" : ""}` });
  } else if (entity.type === "SPLINE") {
    // 曲線を折れ線に近似した長さなので、実際の弧長とはわずかに異なる
    rows.push(
      { label: "Start X/Y", value: `${formatMm(entity.points[0].x)}, ${formatMm(entity.points[0].y)}` },
      { label: "End X/Y", value: `${formatMm(entity.points[entity.points.length - 1].x)}, ${formatMm(entity.points[entity.points.length - 1].y)}` },
      { label: "Length", value: formatMm(entityLength(entity)) },
    );
  } else if (entity.type === "INSERT") {
    // ブロックの参照(Phase 20)。外部参照(Phase 23)は、外部参照の名前・ファイル・表示・ロック
    const file = entity.xref === undefined ? undefined : referenceFileOf?.(entity.block.name);
    rows.push(
      ...(entity.xref === undefined
        ? [{ label: "Block Name", value: entity.block.name }]
        : [
            { label: "External Reference", value: entity.block.name },
            ...(file === undefined ? [] : [{ label: "Reference File", value: file }]),
            { label: "Xref State", value: `${entity.xref.hidden ? "Hidden" : "Visible"}${entity.xref.locked ? ", Locked" : ""}` },
          ]),
      { label: "Insertion Point X/Y", value: `${formatMm(entity.position.x)}, ${formatMm(entity.position.y)}` },
      { label: "Rotation", value: `${radiansToDegrees(entity.rotation).toFixed(1)}°` },
      { label: "Scale", value: String(entity.scale) },
      { label: "Entities in Block", value: String(entity.block.entities.length) },
    );
    if (entity.mirrored === true) rows.push({ label: "Mirrored", value: "Yes" });
    if (entity.block.category !== undefined) rows.push({ label: "Category", value: entity.block.category });
    // 名前付きの基準点(Phase 20b)
    const points = entity.block.basePoints ?? [];
    if (points.length > 0) rows.push({ label: "Base Points", value: `${points.length}(${points.map((point) => point.name).join(", ")})` });
    // パラメータ(Phase 27)
    for (const { parameter, value } of insertParametersOf(entity)) rows.push({ label: `Parameter ${parameter.name}`, value: formatParameter(value) });
    // 属性(Phase 20d)。非表示の属性も出す
    for (const attribute of insertAttributesOf(entity)) rows.push({ label: `Attribute ${attribute.tag}`, value: `${attribute.value}${attribute.invisible ? " (invisible)" : ""}` });
  } else if (entity.type === "ELLIPSE") {
    rows.push(
      { label: "Center X/Y", value: `${formatMm(entity.center.x)}, ${formatMm(entity.center.y)}` },
      { label: "Major/Minor Radius", value: `${formatMm(entity.majorRadius)}, ${formatMm(entity.minorRadius)}` },
      { label: "Length", value: formatMm(entityLength(entity)) },
    );
  } else {
    rows.push(
      { label: "Vertex Count", value: String(entity.vertices.length) },
      { label: "Total Length", value: formatMm(entityLength(entity)) },
    );
  }

  return rows;
}

function buildLayerBreakdown(entities: CadEntity[]): Row[] {
  const counts = new Map<string, number>();
  for (const entity of entities) {
    counts.set(entity.layer, (counts.get(entity.layer) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([layer, count]) => ({ label: layer, value: String(count) }));
}

function Rows({ rows }: { rows: Row[] }) {
  return (
    <div className="property-panel__rows">
      {rows.map((row) => (
        <div key={row.label} className="property-panel__row">
          <span className="property-panel__row-label">{row.label}</span>
          <span className="property-panel__row-value">{row.value}</span>
        </div>
      ))}
    </div>
  );
}

export function PropertyPanel({ entities, editor, referenceFileOf, constraintTextOf }: PropertyPanelProps) {
  const constraintText = entities.length === 1 && constraintTextOf !== undefined ? constraintTextOf(entities[0].id) : null;
  return (
    <div className="property-panel">
      <div className="property-panel__title">Properties</div>
      {entities.length === 0 && <div className="property-panel__empty">選択なし</div>}
      {entities.length === 1 && <Rows rows={buildSingleEntityRows(entities[0], referenceFileOf)} />}
      {constraintText !== null && <Rows rows={[{ label: "Constraints", value: constraintText }]} />}
      {entities.length > 1 && (
        <>
          <div className="property-panel__summary-count">{entities.length} entities selected</div>
          <Rows
            rows={[
              { label: "Total Length", value: formatMm(entities.reduce((sum, e) => sum + entityLength(e), 0)) },
            ]}
          />
          <div className="property-panel__section-title">Layers</div>
          <Rows rows={buildLayerBreakdown(entities)} />
        </>
      )}
      {editor !== undefined && editor.editable.length > 0 && <PropertyEditor {...editor} entities={editor.editable} />}
    </div>
  );
}
