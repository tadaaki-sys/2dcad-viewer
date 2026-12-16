// DXF の書き出し(Phase 22)での、機械(Phase 28)の扱い。非表示にした機械の図は、書き出さない(DXF の INSERT には、表示・非表示の区別が無いため)。
// 機械の表そのものは DXF には書かない(3 つの図は、ふつうのブロックの参照として書く)。
import { pruneMachines } from "../../../core/machine/machineRules";
import type { CadDocument } from "../../../core/model/document";

/** 書き出しの画面に出す、機械の注意 */
export function machineExportWarnings(document: CadDocument): string[] {
  if (document.machines.length === 0) return [];
  const hidden = document.entities.filter((entity) => entity.type === "INSERT" && entity.machineHidden === true).length;
  const warnings = [`機械 ${document.machines.length} 個は、3 つの図が、ふつうのブロックの参照として書かれます(L・W の連動は、DXF には残りません)`];
  if (hidden > 0) warnings.push(`非表示にした機械の図 ${hidden} 個は、書き出しません(DXF には、表示・非表示を書けないため)`);
  return warnings;
}

export type PreparedMachines = { document: CadDocument; notes: string[] };

/** 非表示の機械の図を取り除いた図面(グループからも外す)。非表示の図が無ければ、図面をそのまま返す */
export function prepareMachinesForExport(document: CadDocument): PreparedMachines {
  if (document.machines.length === 0) return { document, notes: [] };
  const removed = new Set<string>();
  for (const entity of document.entities) if (entity.type === "INSERT" && entity.machineHidden === true) removed.add(entity.id);
  if (removed.size === 0) return { document, notes: [] };
  const entities = document.entities.filter((entity) => !removed.has(entity.id));
  const groups = document.groups.map((group) => ({ ...group, ids: group.ids.filter((id) => !removed.has(id)) })).filter((group) => group.ids.length > 0);
  const indexById = new Map<string, number>();
  entities.forEach((entity, i) => indexById.set(entity.id, i));
  return { document: { ...document, entities, groups, indexById, machines: pruneMachines(document.machines, removed) }, notes: [`非表示にした機械の図 ${removed.size} 個は、書き出していません`] };
}
