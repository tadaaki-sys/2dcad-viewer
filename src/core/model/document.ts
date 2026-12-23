// ドキュメントモデル(編集の正本)。React・DOM・DXFパーサーに依存しない(src/core/boundary.test.ts で確認している)。
// Phase 1a では、読み取りの関数だけを持つ。変更(追加・削除・移動)は、コマンドとUndoの Phase で足す。
import type { CadBlock, CadConstraint, CadEntity, CadGroup, CadLayer, CadLayout, CadMachine, PrintStyle, CadLineType, CadModelStats, CadPointStyle, CadReference, CadRevision, EquipmentListSettings, ProjectInfo } from "../../types/cad";
import { EMPTY_EQUIPMENT_LIST } from "../equipment/equipmentList";
import { EMPTY_PROJECT_INFO } from "../project/projectInfo";
import { buildLineTypeTable } from "../style/lineTypes";
import { newEntityId } from "./ids";
import type { EntityId } from "./ids";

/**
 * 内部のスキーマ番号。Phase 21 で、ファイルへの保存(プロジェクトファイル)を始めたので 1 にした。
 * ファイルの形式の版は、別に projectVersion(core/project/projectFormat.ts の PROJECT_VERSION)で管理する。
 * ドキュメントの形を変えたら、両方を見直し、古い版のファイルの移行(core/project/projectMigration.ts)を足す
 */
export const DOCUMENT_SCHEMA_VERSION = 1;

export const DEFAULT_POINT_STYLE: CadPointStyle = { mode: 0, size: 0 };

export type CadDocument = {
  readonly schemaVersion: number;
  /** 単位はmm固定 */
  readonly units: "mm";
  readonly layers: readonly CadLayer[];
  /** 図形の一覧。配列の順が描画順(前にあるほど下に描く) */
  readonly entities: readonly CadEntity[];
  /** 図形ID → entities内の位置。ドキュメント作成時に1度だけ作り、読み取り専用で共有する */
  readonly indexById: ReadonlyMap<EntityId, number>;
  readonly layerIndexByName: ReadonlyMap<string, number>;
  /** 線種表(実線・取り込んだ線種・標準の線種)。Phase 17 では、図面の中では変えない */
  readonly lineTypes: readonly CadLineType[];
  /** 全体の線種尺度($LTSCALE)。破線の長さは、線種の要素にこの値と図形ごとの尺度を掛けたもの */
  readonly ltScale: number;
  /** グループ表(Phase 19)。どのグループの ID も、図面にある図形を指す(適用のたびに確かめる) */
  readonly groups: readonly CadGroup[];
  /**
   * ブロック表(Phase 20)。名前は、大文字小文字を区別せずに重ならない。図面のどの参照(INSERT)も、ここにある定義そのもの(同じオブジェクト)を指す。
   * 定義の中の参照(入れ子)も、ここにある定義を指す(適用のたびに確かめる)。
   */
  readonly blocks: readonly CadBlock[];
  /**
   * 外部参照の表(Phase 23)。名前は、大文字小文字を区別せずに、ほかの外部参照・ブロックと重ならない。
   * 図面に置いた外部参照(xref のある INSERT)は、どれも、ここにある定義の中身(block。同じオブジェクト)を指す(適用のたびに確かめる)
   */
  readonly references: readonly CadReference[];
  /** レイアウトの表(Phase 24)。名前は、大文字小文字を区別せずに重ならない。ビューポートの ID は、レイアウトの中で重ならない */
  readonly layouts: readonly CadLayout[];
  /** 印刷スタイルの表(Phase 25)。内蔵のスタイル(core/print の BUILTIN_PRINT_STYLES)は入れない。名前は、大文字小文字を区別せずに重ならない */
  readonly printStyles: readonly PrintStyle[];
  /** 案件情報(Phase 26。要件 58)。表題欄・PDF のファイル名に使う */
  readonly projectInfo: ProjectInfo;
  /** 機械の表(Phase 28)。どの機械の図の ID も、図面にあるブロックの参照を指す(適用のたびに確かめる) */
  readonly machines: readonly CadMachine[];
  /** 設備一覧の設定(Phase 31)。一覧そのものは、図面からそのたびに作る */
  readonly equipmentList: EquipmentListSettings;
  /** 改訂の表(Phase 32。要件 83)。並びは古い順(最後が最新) */
  readonly revisions: readonly CadRevision[];
  /** 拘束の表(Phase 34。要件 35)。どの拘束の線も、図面にある線(LINE)を指す(適用のたびに確かめる) */
  readonly constraints: readonly CadConstraint[];
  readonly pointStyle: CadPointStyle;
  /** 取り込み時の統計(未対応の図形の件数など)。新規に作ったドキュメントでは null */
  readonly importStats: CadModelStats | null;
  /** 新しい図形のIDを払い出すための番号 */
  readonly nextNewId: number;
};

export type CreateDocumentInput = {
  layers: readonly CadLayer[];
  entities: readonly CadEntity[];
  /** 取り込んだ図面の線種(標準の線種と合わせて、線種表にする)。省略すると標準の線種だけ */
  lineTypes?: readonly CadLineType[];
  /** 全体の線種尺度。省略・不正な値は 1 */
  ltScale?: number;
  /** グループ表。省略すると、グループなし */
  groups?: readonly CadGroup[];
  /** ブロック表。省略すると、ブロックなし */
  blocks?: readonly CadBlock[];
  /** 外部参照の表。省略すると、外部参照なし */
  references?: readonly CadReference[];
  /** レイアウトの表。省略すると、レイアウトなし */
  layouts?: readonly CadLayout[];
  /** 印刷スタイルの表。省略すると、内蔵のスタイルだけ */
  printStyles?: readonly PrintStyle[];
  /** 案件情報。省略すると、どの項目も空 */
  projectInfo?: ProjectInfo;
  /** 機械の表。省略すると、機械なし */
  machines?: readonly CadMachine[];
  /** 設備一覧の設定。省略すると、既定(EMPTY_EQUIPMENT_LIST) */
  equipmentList?: EquipmentListSettings;
  /** 改訂の表。省略すると、改訂なし */
  revisions?: readonly CadRevision[];
  /** 拘束の表。省略すると、拘束なし */
  constraints?: readonly CadConstraint[];
  pointStyle?: CadPointStyle;
  importStats?: CadModelStats | null;
};

/** ドキュメントを作る。図形IDやレイヤー名が重複していたら、データ破損を避けるためエラーにする */
export function createDocument(input: CreateDocumentInput): CadDocument {
  const indexById = new Map<EntityId, number>();
  input.entities.forEach((entity, index) => {
    if (indexById.has(entity.id)) throw new Error(`図形IDが重複しています: ${entity.id}`);
    indexById.set(entity.id, index);
  });

  const layerIndexByName = new Map<string, number>();
  input.layers.forEach((layer, index) => {
    if (layerIndexByName.has(layer.name)) throw new Error(`レイヤー名が重複しています: ${layer.name}`);
    layerIndexByName.set(layer.name, index);
  });

  return {
    schemaVersion: DOCUMENT_SCHEMA_VERSION,
    units: "mm",
    layers: input.layers,
    entities: input.entities,
    indexById,
    layerIndexByName,
    lineTypes: buildLineTypeTable(input.lineTypes),
    ltScale: typeof input.ltScale === "number" && input.ltScale > 0 && Number.isFinite(input.ltScale) ? input.ltScale : 1,
    groups: input.groups ?? [],
    blocks: input.blocks ?? [],
    references: input.references ?? [],
    layouts: input.layouts ?? [],
    printStyles: input.printStyles ?? [],
    projectInfo: input.projectInfo ?? EMPTY_PROJECT_INFO,
    machines: input.machines ?? [],
    equipmentList: input.equipmentList ?? EMPTY_EQUIPMENT_LIST,
    revisions: input.revisions ?? [],
    constraints: input.constraints ?? [],
    pointStyle: input.pointStyle ?? DEFAULT_POINT_STYLE,
    importStats: input.importStats ?? null,
    nextNewId: 0,
  };
}

export function entityCount(document: CadDocument): number {
  return document.entities.length;
}

export function hasEntity(document: CadDocument, id: EntityId): boolean {
  return document.indexById.has(id);
}

/** IDから図形を引く。無ければundefined */
export function getEntity(document: CadDocument, id: EntityId): CadEntity | undefined {
  const index = document.indexById.get(id);
  return index === undefined ? undefined : document.entities[index];
}

/** 図形の描画順での位置。無ければ-1 */
export function indexOfEntity(document: CadDocument, id: EntityId): number {
  return document.indexById.get(id) ?? -1;
}

/** 名前(大文字小文字を区別しない)でブロックの定義を引く。無ければ undefined */
export function getBlock(document: CadDocument, name: string): CadBlock | undefined {
  const key = name.toUpperCase();
  return document.blocks.find((block) => block.name.toUpperCase() === key);
}

/** 名前(大文字小文字を区別しない)でレイアウトを引く。無ければ undefined */
export function getLayout(document: CadDocument, name: string): CadLayout | undefined {
  const key = name.toUpperCase();
  return document.layouts.find((layout) => layout.name.toUpperCase() === key);
}

/** 名前(大文字小文字を区別しない)で外部参照の定義を引く。無ければ undefined */
export function getReference(document: CadDocument, name: string): CadReference | undefined {
  const key = name.toUpperCase();
  return document.references.find((reference) => reference.name.toUpperCase() === key);
}

export function getLayer(document: CadDocument, name: string): CadLayer | undefined {
  const index = document.layerIndexByName.get(name);
  return index === undefined ? undefined : document.layers[index];
}

/**
 * 新しい図形のIDを払い出す。戻り値の document は、払い出し番号を進めた新しいドキュメント(図形の配列などは共有する)。
 * 取り込んだ図形のIDと重ならないよう、使われているIDは飛ばす。
 */
export function allocateEntityId(document: CadDocument): { id: EntityId; document: CadDocument } {
  let counter = document.nextNewId;
  let id = newEntityId(counter);
  while (document.indexById.has(id)) {
    counter++;
    id = newEntityId(counter);
  }
  return { id, document: { ...document, nextNewId: counter + 1 } };
}
