// ほかのプロジェクトファイル(.cadproj)から、印刷スタイル(Phase 25)だけを読む。
// 図形・外部参照は読まない(大きな図面でも、すぐ読める)。今の図面に無いレイヤーの上書きは、除く(除いた数を返す)。
import { asObject, JsonFormatError } from "../../core/model/entityJson";
import { readPrintStyles } from "../../core/project/projectFormat";
import { migrateProject } from "../../core/project/projectMigration";
import type { PrintStyle } from "../../types/cad";
import { ProjectPackageError, unpackProject } from "./projectPackage";

export type ImportedPrintStyles = { styles: PrintStyle[]; droppedLayerRules: number };

/** 読めなければ、理由の付いた Error */
export function readPrintStylesFromProject(bytes: Uint8Array, layerNames: ReadonlySet<string>): ImportedPrintStyles {
  try {
    const unpacked = unpackProject(bytes);
    let json: unknown;
    try {
      json = JSON.parse(unpacked.projectJson);
    } catch {
      throw new Error("project.json が、JSON として読めません");
    }
    const migrated = migrateProject(json).raw;
    const dropped = { dropped: 0 };
    const styles = readPrintStyles(asObject(migrated, "project").printStyles, "project.printStyles", layerNames, dropped);
    return { styles, droppedLayerRules: dropped.dropped };
  } catch (error) {
    if (error instanceof JsonFormatError || error instanceof ProjectPackageError) throw new Error(error.message);
    throw error;
  }
}
