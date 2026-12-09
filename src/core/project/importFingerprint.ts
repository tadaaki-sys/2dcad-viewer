// 取り込んだ図形の並びの印(Phase 21)。プロジェクトに埋め込んだ元の DXF を、開くときに読み直したとき、
// 保存したときと同じ図形(同じ ID・同じ種類・同じ並び・同じ元の記録)が、同じ元の DXF からできたかを確かめる。
// 同じなら、図面の中の取り込んだ図形を、元データ(記録の分類)と対応づけ直せる。違えば(アプリの変更で読み方が変わったなど)、
// 取り込んだ図形は編集できないものとして開く(別の記録に、編集を書き戻さないため)。
import type { CadEntity } from "../../types/cad";

/** 32 ビットの FNV-1a を、2つの初期値で計算する(偶然の一致を、ほぼ無くすため) */
const OFFSET_A = 0x811c9dc5;
const OFFSET_B = 0x01000193 ^ 0x5bd1e995;
const PRIME = 0x01000193;

const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");

/**
 * 取り込んだ図形と元の DXF の印。形は「<図形の数>:<16 桁の 16 進数>」。
 * 図形ごとの ID・種類・元の記録の位置(records。元データが作れなかったときは null = すべて -1)と、元の DXF のバイト列から作る。
 * 記録の位置を含めるので、読み方が変わって図形と記録の対応がずれたときも、違う印になる。バイト列を含めるので、元の DXF が差し替わっても違う印になる
 */
export function importFingerprint(entities: ReadonlyArray<Pick<CadEntity, "id" | "type">>, records: ArrayLike<number> | null, bytes: Uint8Array): string {
  let a = OFFSET_A;
  let b = OFFSET_B;
  const add = (code: number) => {
    a = Math.imul(a ^ code, PRIME);
    b = Math.imul(b ^ code, PRIME);
    b ^= b >>> 15;
  };
  for (let index = 0; index < entities.length; index++) {
    const entity = entities[index];
    const text = `${entity.id}\t${entity.type}\t${records === null ? -1 : records[index]}\n`;
    for (let i = 0; i < text.length; i++) add(text.charCodeAt(i));
  }
  // 図形の並びと、バイト列の境目(バイト列が空でも、図形だけの印と同じにならないように)
  add(0x1d);
  const text = `${bytes.length}\n`;
  for (let i = 0; i < text.length; i++) add(text.charCodeAt(i));
  // 大きな DXF(数十 MB)を速く回すため、ここは関数を呼ばずに計算する
  for (let i = 0; i < bytes.length; i++) {
    const code = bytes[i];
    a = Math.imul(a ^ code, PRIME);
    b = Math.imul(b ^ code, PRIME);
    b ^= b >>> 15;
  }
  return `${entities.length}:${hex(a)}${hex(b)}`;
}
