// 設備一覧(ブロックの属性の一覧。Phase 20d で CSV の書き出し、Phase 31 で設備一覧に広げた。要件 47・86)の表を作る。React にも画面にも依存しない。
//
// 対象は、図面(または選択)の最上位の参照(入れ子の参照は数えない)。列は、固定の列(No・ブロック名・レイヤー・挿入点・回転・倍率・機械名)と、
// 属性のタグ・パラメトリックなブロックのパラメータ(L・W など。対象の参照のブロックにある順。最初に出てきた順)から選ぶ。
// 機械(Phase 28)は、1 台を 1 行に数える(平面図、無ければ正面図、無ければ側面図の参照だけを対象にする。3 つの図を 3 台と数えないため)。
// まとめる(grouped)と、選んだ列(No・挿入点・回転を除く)の値がすべて同じ参照を1行にし、「数量」の列に数を出す。
// 並べ替え(sort)は、数として読める値どうしは数の大きさで、ほかは文字の順(数字の部分は数として。例: A2 < A10)。空欄は、向きによらず最後。
// 列の並び・表示・見出し・まとめる・並べ替えは、図面に保存する設定(core/equipment/equipmentList.ts)から決める。
import { attributeDefinitionsOf, attributeValueOf } from "../../core/block/blockAttributes";
import { parameterValues } from "../../core/block/parametric";
import { MACHINE_VIEW_KINDS } from "../../core/machine/machineRules";
import { MAX_EQUIPMENT_COLUMNS, QUANTITY_COLUMN_KEY } from "../../core/equipment/equipmentList";
import type { CadEntity, CadInsert, CadMachine, EquipmentColumnSetting, EquipmentListSettings } from "../../types/cad";

/** 表の列 */
export type ExportColumn =
  | { kind: "no" }
  | { kind: "block" }
  | { kind: "layer" }
  | { kind: "x" }
  | { kind: "y" }
  | { kind: "rotation" }
  | { kind: "scale" }
  | { kind: "machine" }
  | { kind: "attribute"; tag: string }
  | { kind: "parameter"; name: string };

/** 列の識別子(画面の選択・順番の入れ替え・図面に保存する設定に使う) */
export function columnKey(column: ExportColumn): string {
  if (column.kind === "attribute") return `attribute:${column.tag}`;
  if (column.kind === "parameter") return `parameter:${column.name}`;
  return column.kind;
}

/** 列の識別子から列にする(知らない識別子なら null) */
export function columnFromKey(key: string): ExportColumn | null {
  if (key.startsWith("attribute:") && key.length > "attribute:".length) return { kind: "attribute", tag: key.slice("attribute:".length) };
  if (key.startsWith("parameter:") && key.length > "parameter:".length) return { kind: "parameter", name: key.slice("parameter:".length) };
  return key in FIXED_LABELS ? ({ kind: key } as ExportColumn) : null;
}

const FIXED_LABELS: Record<Exclude<ExportColumn["kind"], "attribute" | "parameter">, string> = {
  no: "No",
  block: "ブロック名",
  layer: "レイヤー",
  x: "挿入点X",
  y: "挿入点Y",
  rotation: "回転(度)",
  scale: "倍率",
  machine: "機械名",
};

/** 「数量」の列(まとめたときに足す)の識別子。並べ替えに使う */
export const QUANTITY_KEY = QUANTITY_COLUMN_KEY;
const QUANTITY_LABEL = "数量";

/** 既定の見出し(属性はタグ、パラメータは名前) */
export function columnLabel(column: ExportColumn): string {
  if (column.kind === "attribute") return column.tag;
  if (column.kind === "parameter") return column.name;
  return FIXED_LABELS[column.kind];
}

/** パネルの列の一覧に出す説明(属性・パラメータの区別が分かるように) */
export function columnDescription(column: ExportColumn): string {
  if (column.kind === "attribute") return `属性 ${column.tag}`;
  if (column.kind === "parameter") return `パラメータ ${column.name}`;
  return FIXED_LABELS[column.kind];
}

/** まとめたときに、意味を持たない列(参照ごとに違う値) */
export function isPerInstanceColumn(column: ExportColumn): boolean {
  return column.kind === "no" || column.kind === "x" || column.kind === "y" || column.kind === "rotation";
}

/** 値が数の列(XLSX で数値のセルにする。空欄は空のセル) */
function isNumericColumn(column: ExportColumn): boolean {
  return column.kind === "no" || column.kind === "x" || column.kind === "y" || column.kind === "rotation" || column.kind === "scale" || column.kind === "parameter";
}

/** 機械の図の参照の ID → 機械。representative = 一覧で 1 台を表す図(平面図 → 正面図 → 側面図の、最初にある図) */
export type MachineIndex = ReadonlyMap<string, { machine: CadMachine; representative: string }>;

export function machineIndexOf(machines: readonly CadMachine[]): MachineIndex {
  const index = new Map<string, { machine: CadMachine; representative: string }>();
  for (const machine of machines) {
    const ids = MACHINE_VIEW_KINDS.map((kind) => machine.views[kind]).filter((id): id is string => id !== undefined);
    if (ids.length === 0) continue;
    for (const id of ids) index.set(id, { machine, representative: ids[0] });
  }
  return index;
}

const NO_MACHINES: MachineIndex = new Map();

/**
 * 対象の参照を集める(図面の順)。onlyWithAttributes なら、属性のあるブロックの参照だけ(機械は、どれかの図に属性があれば対象)。
 * 機械の図は、1 台を表す図だけを対象にする(ほかの図は、その機械の行にまとまる)
 */
export function exportTargets(entities: readonly CadEntity[], onlyWithAttributes: boolean, machines: MachineIndex = NO_MACHINES, byId?: ReadonlyMap<string, CadEntity>): CadInsert[] {
  const inserts: CadInsert[] = [];
  // 対象の図形の ID(機械の図があるときだけ、1 回だけ作る。図ごとに対象を走査すると、図形数 × 機械の数の時間になるため)
  let present: Set<string> | null = null;
  for (const entity of entities) {
    if (entity.type !== "INSERT") continue;
    const owner = machines.get(entity.id);
    if (owner !== undefined && owner.representative !== entity.id) {
      // 1 台を表す図が対象の外(選択の外)にあるときは、対象の図のうち最初の図(平面図 → 正面図 → 側面図)が代わりに表す
      present ??= new Set(entities.map((item) => item.id));
      const ids = present;
      const first = MACHINE_VIEW_KINDS.map((kind) => owner.machine.views[kind]).find((id) => id !== undefined && ids.has(id));
      if (first !== entity.id) continue;
    }
    if (onlyWithAttributes && !hasAttributes(entity, owner, byId)) continue;
    inserts.push(entity);
  }
  return inserts;
}

function hasAttributes(insert: CadInsert, owner: { machine: CadMachine } | undefined, byId: ReadonlyMap<string, CadEntity> | undefined): boolean {
  if (attributeDefinitionsOf(insert.block).length > 0) return true;
  if (owner === undefined || byId === undefined) return false;
  return machineViews(owner.machine, byId).some((view) => attributeDefinitionsOf(view.block).length > 0);
}

/** 機械の図の参照(平面図 → 正面図 → 側面図の順。図面に無い図は除く) */
function machineViews(machine: CadMachine, byId: ReadonlyMap<string, CadEntity>): CadInsert[] {
  const views: CadInsert[] = [];
  for (const kind of MACHINE_VIEW_KINDS) {
    const id = machine.views[kind];
    const entity = id === undefined ? undefined : byId.get(id);
    if (entity !== undefined && entity.type === "INSERT") views.push(entity);
  }
  return views;
}

/** 表を作るための、図面の情報(機械の表と、ID で図形を引く表)。無ければ、機械は無いものとして扱う */
export type EquipmentContext = { machines: MachineIndex; byId: ReadonlyMap<string, CadEntity> };

export function equipmentContextOf(entities: readonly CadEntity[], machines: readonly CadMachine[]): EquipmentContext {
  if (machines.length === 0) return { machines: NO_MACHINES, byId: new Map() };
  const index = machineIndexOf(machines);
  const byId = new Map<string, CadEntity>();
  for (const entity of entities) if (index.has(entity.id)) byId.set(entity.id, entity);
  return { machines: index, byId };
}

/**
 * 対象の参照が持つ「行の元」: 参照と、機械なら全部の図(平面図 → 正面図 → 側面図の順。列の順はこの順で決める)。
 * lookup = 属性・パラメータの値を探す順(行を表す図が先、ほかの図があと)
 */
type Source = { insert: CadInsert; views: readonly CadInsert[]; lookup: readonly CadInsert[]; machine: CadMachine | null };

function sourceOf(insert: CadInsert, context: EquipmentContext | undefined): Source {
  const owner = context?.machines.get(insert.id);
  if (owner === undefined || context === undefined) return { insert, views: [insert], lookup: [insert], machine: null };
  const views = machineViews(owner.machine, context.byId);
  return { insert, views, lookup: [insert, ...views.filter((view) => view !== insert)], machine: owner.machine };
}

/** 選べる列: 固定の列と、対象の参照のブロックにあるパラメータ・属性のタグ(最初に出てきた順)。機械が無ければ、機械名の列は出さない */
export function availableColumns(inserts: readonly CadInsert[], context?: EquipmentContext): ExportColumn[] {
  const columns: ExportColumn[] = [{ kind: "no" }, { kind: "block" }, { kind: "layer" }, { kind: "x" }, { kind: "y" }, { kind: "rotation" }, { kind: "scale" }];
  const sources = inserts.map((insert) => sourceOf(insert, context));
  if (sources.some((source) => source.machine !== null)) columns.push({ kind: "machine" });
  const parameters = new Set<string>();
  const tags = new Set<string>();
  const attributeColumns: ExportColumn[] = [];
  for (const source of sources) {
    for (const view of source.views) {
      for (const parameter of view.block.parametric?.parameters ?? []) {
        if (parameters.has(parameter.name)) continue;
        parameters.add(parameter.name);
        columns.push({ kind: "parameter", name: parameter.name });
      }
      for (const definition of attributeDefinitionsOf(view.block)) {
        if (tags.has(definition.tag)) continue;
        tags.add(definition.tag);
        attributeColumns.push({ kind: "attribute", tag: definition.tag });
      }
    }
  }
  return [...columns, ...attributeColumns];
}

/** 数値の表示(小数3桁まで。末尾の0は付けない。-0 は 0) */
function number(value: number): string {
  const rounded = Number(value.toFixed(3));
  return String(rounded === 0 ? 0 : rounded);
}

function cellOf(source: Source, column: ExportColumn): string {
  const insert = source.insert;
  switch (column.kind) {
    case "no":
      return "";
    case "block":
      return insert.block.name;
    case "layer":
      return insert.layer;
    case "x":
      return number(insert.position.x);
    case "y":
      return number(insert.position.y);
    case "rotation": {
      const degrees = (((insert.rotation * 180) / Math.PI) % 360 + 360) % 360;
      return number(degrees >= 359.9995 ? 0 : degrees);
    }
    case "scale":
      return number(insert.scale);
    case "machine":
      return source.machine?.name ?? "";
    case "parameter": {
      // そのブロックに無いパラメータは、空欄(機械なら、ほかの図の値)
      for (const view of source.lookup) {
        const value = parameterValues(view)[column.name];
        if (value !== undefined) return number(value);
      }
      return "";
    }
    case "attribute": {
      // そのブロックに無いタグは、空欄(機械なら、ほかの図の値)
      for (const view of source.lookup) {
        const definition = attributeDefinitionsOf(view.block).find((item) => item.tag === column.tag);
        if (definition !== undefined) return attributeValueOf(view, definition);
      }
      return "";
    }
  }
}

/** 表の 1 行。ids = この行の参照の ID(まとめた行は、まとめた参照のすべて。機械は、すべての図) */
export type EquipmentRow = { cells: string[]; ids: string[] };

/**
 * 設備一覧の表。keys = 列の識別子(数量の列は QUANTITY_KEY)。numeric = 列ごとに、値が数か(XLSX で数値のセルにする)。
 * 属性の列は、値が数の形(先頭の 0 が無い 15 桁までの数で、表記が変わらないもの)なら数のセルにする(isPlainNumber)
 */
export type EquipmentTable = { header: string[]; keys: string[]; numeric: boolean[]; rows: EquipmentRow[] };

/** 表に出す列(設定から決めたもの)。label が無ければ既定の見出し */
export type TableColumn = { column: ExportColumn; label?: string };

export type TableOptions = { grouped: boolean; sort: EquipmentListSettings["sort"] };

/**
 * 表を作る。grouped なら、参照ごとの列(No 以外)を除いた列の値で、同じ参照を1行にまとめ、最後に「数量」の列を足す(行は、最初に出てきた順)。
 * sort があれば、その列で並べ替える(同じ値は、もとの順)。No の列は、並べ替えたあとの行の番号(1から)
 */
export function buildEquipmentTable(inserts: readonly CadInsert[], columns: readonly TableColumn[], options: TableOptions, context?: EquipmentContext): EquipmentTable {
  const kept = options.grouped ? columns.filter((item) => item.column.kind === "no" || !isPerInstanceColumn(item.column)) : columns.slice();
  const keys = kept.map((item) => columnKey(item.column));
  const header = kept.map((item) => item.label ?? columnLabel(item.column));
  const numeric = kept.map((item) => isNumericColumn(item.column));
  const idsOf = (source: Source): string[] => source.lookup.map((view) => view.id);
  let rows: EquipmentRow[];
  if (!options.grouped) {
    rows = inserts.map((insert) => {
      const source = sourceOf(insert, context);
      return { cells: kept.map((item) => cellOf(source, item.column)), ids: idsOf(source) };
    });
  } else {
    const groups = new Map<string, EquipmentRow & { count: number }>();
    for (const insert of inserts) {
      const source = sourceOf(insert, context);
      const cells = kept.map((item) => cellOf(source, item.column));
      const key = JSON.stringify(cells);
      const group = groups.get(key);
      if (group === undefined) groups.set(key, { cells, ids: idsOf(source), count: 1 });
      else {
        group.count++;
        group.ids.push(...idsOf(source));
      }
    }
    rows = [...groups.values()].map((group) => ({ cells: [...group.cells, String(group.count)], ids: group.ids }));
    keys.push(QUANTITY_KEY);
    header.push(QUANTITY_LABEL);
    numeric.push(true);
  }
  const sortIndex = options.sort === null ? -1 : keys.indexOf(options.sort.key);
  if (options.sort !== null && sortIndex >= 0 && keys[sortIndex] !== "no") {
    const direction = options.sort.descending ? -1 : 1;
    rows = rows.slice().sort((a, b) => compareCells(a.cells[sortIndex], b.cells[sortIndex], direction));
  }
  const noIndex = keys.indexOf("no");
  if (noIndex >= 0) rows.forEach((row, i) => (row.cells[noIndex] = String(i + 1)));
  return { header, keys, numeric, rows };
}

const COLLATOR = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });

/** 数として読める値(前後の空白を除いて、有限の数)。空欄は数ではない */
function asNumber(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** 並べ替えの比べ方: 空欄は最後。数どうしは数の大きさ、数は文字より前、文字どうしは数字の部分を数として比べる */
export function compareCells(a: string, b: string, direction: 1 | -1 = 1): number {
  const aEmpty = a.trim() === "";
  const bEmpty = b.trim() === "";
  if (aEmpty || bEmpty) return aEmpty === bEmpty ? 0 : aEmpty ? 1 : -1;
  const x = asNumber(a);
  const y = asNumber(b);
  if (x !== null && y !== null) return x === y ? 0 : (x < y ? -1 : 1) * direction;
  if (x !== null) return -1 * direction;
  if (y !== null) return 1 * direction;
  return COLLATOR.compare(a, b) * direction;
}

/** 属性の値を、数のセルにしてよい形か(先頭の 0 が無い、15 桁までの 10 進の数で、数にしても表記が変わらないもの。部品番号の 007・1.50 などは文字のまま) */
export function isPlainNumber(text: string): boolean {
  if (!/^-?(0|[1-9]\d*)(\.\d+)?$/.test(text)) return false;
  if (text.replace(/[-.]/g, "").replace(/^0+(?=\d)/, "").length > 15) return false;
  // 数にしても、表記が変わらないこと(1.00・1.50・-0 は、桁や符号に意味があるかもしれないので、文字のまま。Codex の指摘)
  return String(Number(text)) === text;
}

// ---- 図面に保存する設定から、表に出す列を決める ----

/**
 * 最初に表示しておく列(設定に無い列): No・ブロック名・機械名と、パラメータ・属性のすべて。
 * ただし、パラメータと同じ名前の属性(パラメトリックなブロックの L・W の文字。値はパラメータと同じ)は、隠しておく(同じ見出しの列が 2 つ並ばないように)
 */
export function initiallyVisible(column: ExportColumn, parameterNames: ReadonlySet<string> = new Set()): boolean {
  if (column.kind === "attribute") return !parameterNames.has(column.tag.toUpperCase());
  return column.kind === "no" || column.kind === "block" || column.kind === "machine" || column.kind === "parameter";
}

/** 設定を当てた列(並び・表示・見出し)。設定に無い列は、末尾に既定の表示で足す。設定にあって図面に無い列は、出さない(設定には残る) */
export type ResolvedColumn = { column: ExportColumn; key: string; visible: boolean; label?: string };

export function resolveColumns(available: readonly ExportColumn[], settings: EquipmentListSettings): ResolvedColumn[] {
  const byKey = new Map(available.map((column) => [columnKey(column), column]));
  const parameterNames = new Set(available.flatMap((column) => (column.kind === "parameter" ? [column.name.toUpperCase()] : [])));
  const resolved: ResolvedColumn[] = [];
  const used = new Set<string>();
  for (const setting of settings.columns) {
    const column = byKey.get(setting.key);
    if (column === undefined || used.has(setting.key)) continue;
    used.add(setting.key);
    resolved.push({ column, key: setting.key, visible: setting.visible, ...(setting.label === undefined ? {} : { label: setting.label }) });
  }
  for (const column of available) {
    const key = columnKey(column);
    if (!used.has(key)) resolved.push({ column, key, visible: initiallyVisible(column, parameterNames) });
  }
  return resolved;
}

/**
 * 画面で変えた列(並び・表示・見出し)を、設定の列にする。図面に無いため画面に出ていない設定の列は、末尾に残す
 * (属性が一時的に無くなっても、戻したときに、並び・見出しが戻るように)
 */
export function columnsToSettings(resolved: readonly ResolvedColumn[], previous: readonly EquipmentColumnSetting[]): EquipmentColumnSetting[] {
  const shown = new Set(resolved.map((item) => item.key));
  const current = resolved.map((item): EquipmentColumnSetting => ({ key: item.key, visible: item.visible, ...(item.label === undefined ? {} : { label: item.label }) }));
  // 設定の列の数の上限を超えるなら、図面に無い列の設定から、古い(末尾の)ものを捨てる(列の設定を変えられなくならないように。Codex の指摘)
  const room = Math.max(0, MAX_EQUIPMENT_COLUMNS - current.length);
  return [...current, ...previous.filter((setting) => !shown.has(setting.key)).slice(0, room)];
}

/** 表に出す列(表示する列だけ。まとめるときに意味の無い列は、buildEquipmentTable が除く) */
export function tableColumnsOf(resolved: readonly ResolvedColumn[]): TableColumn[] {
  return resolved.filter((item) => item.visible).map((item) => ({ column: item.column, ...(item.label === undefined ? {} : { label: item.label }) }));
}

/**
 * 表計算のセルの行にする(XLSX の書き出しに使う。io/xlsx の XlsxCell と同じ形)。数の列の値と、属性の値のうち数の形のもの(isPlainNumber)は数、
 * ほかは文字、空欄は null。文字のセルは、式としては読まれない(XLSX では、= で始まる文字も文字のまま)
 */
export function toSheetRows(table: EquipmentTable): (string | number | null)[][] {
  const attribute = table.keys.map((key) => key.startsWith("attribute:"));
  return table.rows.map((row) =>
    row.cells.map((text, i) => {
      if (text === "") return null;
      if (table.numeric[i] || (attribute[i] && isPlainNumber(text))) {
        const value = Number(text);
        if (Number.isFinite(value)) return value;
      }
      return text;
    }),
  );
}

// ---- Phase 20d の形(CSV の書き出し) ----

export type AttributeTable = { header: string[]; rows: string[][] };

/** Phase 20d の表(並べ替え・見出しの変更なし)。テストと、互換のために残す */
export function buildAttributeTable(inserts: readonly CadInsert[], columns: readonly ExportColumn[], grouped: boolean): AttributeTable {
  const table = buildEquipmentTable(
    inserts,
    columns.map((column) => ({ column })),
    { grouped, sort: null },
  );
  return { header: table.header, rows: table.rows.map((row) => row.cells) };
}

/** 表計算ソフトが式として読む先頭の文字(前の空白を読み飛ばすソフトがあるので、空白のあとも見る。数値として読める値は除く) */
const FORMULA_START = /^[ \u3000]*[=+\-@\t\r]/;

/** CSV の1つの欄。式として読まれないよう、= + - @ タブ CR で始まる(空白のあとを含む。数値でない)値の先頭に ' を付ける。, " 改行を含めば "" で囲む */
function csvCell(value: string): string {
  let text = value;
  if (FORMULA_START.test(text) && !(text.trim() !== "" && Number.isFinite(Number(text)))) text = `'${text}`;
  return /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV(Excel でそのまま開けるように、BOM 付きの UTF-8 の文字列・改行は CRLF) */
export function toCsv(table: { header: readonly string[]; rows: readonly (readonly string[])[] }): string {
  const lines = [table.header, ...table.rows].map((row) => row.map(csvCell).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
