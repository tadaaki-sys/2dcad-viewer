// ブロック表の変更と整合(Phase 20): 適用・反転・原子性・参照の整合・入れ子の循環・レイヤー・高速な経路
import { describe, expect, it } from "vitest";
import type { CadBlock, CadEntity, CadInsert, CadLayer } from "../../types/cad";
import { createDocument } from "../model/document";
import type { CadDocument } from "../model/document";
import { applyChangeSet, applyChangeSetSequentially } from "./apply";
import { invertChangeSet } from "./changeSet";
import type { Change, ChangeSet } from "./changeSet";
import { makeLine, seededRandom } from "./testHelpers";

const layers: CadLayer[] = [
  { name: "0", color: "#ffffff", visible: true },
  { name: "W", color: "#ff0000", visible: true },
];
const block = (name: string, entities: CadEntity[] = [makeLine("a", 0)]): CadBlock => ({ name, basePoint: { x: 0, y: 0 }, entities });
const insertOf = (id: string, target: CadBlock): CadInsert => ({ id, type: "INSERT", layer: "0", color: "#fff", block: target, position: { x: 0, y: 0 }, rotation: 0, scale: 1 });
const doc = (entities: CadEntity[], blocks: CadBlock[] = []): CadDocument => createDocument({ layers, entities, blocks });
const apply = (document: CadDocument, changes: Change[]) => applyChangeSet(document, { label: "x", changes });

describe("block table changes", () => {
  it("adds, replaces and removes a definition; the inverse restores it", () => {
    const d = doc([]);
    const a = block("A");
    const added = apply(d, [{ kind: "blockAdd", block: a, index: 0 }]);
    expect(added.ok && added.document.blocks).toEqual([a]);
    if (!added.ok) return;
    const b = block("B");
    const change: ChangeSet = { label: "r", changes: [{ kind: "blockReplace", before: a, after: b, index: 0 }] };
    const replaced = applyChangeSet(added.document, change);
    expect(replaced.ok && replaced.document.blocks[0]).toBe(b);
    if (!replaced.ok) return;
    const back = applyChangeSet(replaced.document, invertChangeSet(change));
    expect(back.ok && back.document.blocks[0]).toBe(a);
    const removed = apply(added.document, [{ kind: "blockRemove", block: a, index: 0 }]);
    expect(removed.ok && removed.document.blocks).toEqual([]);
  });

  it("refuses a duplicate name (ignoring case), a stale definition (not the same object) and an index out of range", () => {
    const a = block("A");
    const d = doc([], [a]);
    const duplicate = apply(d, [{ kind: "blockAdd", block: block("a"), index: 1 }]);
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.error).toContain("すでに使われています");
    expect(apply(d, [{ kind: "blockRemove", block: block("A"), index: 0 }]).ok).toBe(false);
    expect(apply(d, [{ kind: "blockReplace", before: block("A"), after: block("A2"), index: 0 }]).ok).toBe(false);
    expect(apply(d, [{ kind: "blockAdd", block: block("B"), index: 5 }]).ok).toBe(false);
    expect(apply(d, [{ kind: "blockReplace", before: a, after: block("a"), index: 0 }]).ok).toBe(true);
  });
});

describe("integrity of references", () => {
  const a = block("A");
  const d = doc([insertOf("n1", a), makeLine("e1", 10)], [a]);

  it("an insert must point at the definition in the table (the same object); adding one that points elsewhere is refused", () => {
    expect(apply(d, [{ kind: "add", entity: insertOf("n2", a), index: 2 }]).ok).toBe(true);
    const stale = apply(d, [{ kind: "add", entity: insertOf("n2", block("A")), index: 2 }]);
    expect(stale.ok).toBe(false);
    expect(apply(d, [{ kind: "add", entity: insertOf("n2", block("NOPE")), index: 2 }]).ok).toBe(false);
  });

  it("replacing a definition without repointing its inserts is refused; with the repoint it works and the inverse restores both", () => {
    const next = block("A", [makeLine("b", 5)]);
    expect(apply(d, [{ kind: "blockReplace", before: a, after: next, index: 0 }]).ok).toBe(false);
    const changes: Change[] = [{ kind: "blockReplace", before: a, after: next, index: 0 }, { kind: "replace", before: d.entities[0], after: { ...(d.entities[0] as CadInsert), block: next }, index: 0 }];
    const result = apply(d, changes);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect((result.document.entities[0] as CadInsert).block).toBe(next);
    const back = applyChangeSet(result.document, invertChangeSet({ label: "x", changes }));
    expect(back.ok && back.document.entities[0]).toBe(d.entities[0]);
    expect(back.ok && back.document.blocks[0]).toBe(a);
  });

  it("removing a definition in use is refused; a definition that would contain itself (directly or through another) is refused", () => {
    expect(apply(d, [{ kind: "blockRemove", block: a, index: 0 }]).ok).toBe(false);
    const b = block("B");
    const withB = doc([], [a, b]);
    // A の中に B、B の中に A(循環)
    const aWithB = block("A", [insertOf("i", b)]);
    const step1 = apply(withB, [{ kind: "blockReplace", before: a, after: aWithB, index: 0 }]);
    expect(step1.ok).toBe(true);
    if (!step1.ok) return;
    const bWithA = block("B", [insertOf("j", aWithB)]);
    expect(apply(step1.document, [{ kind: "blockReplace", before: b, after: bWithA, index: 1 }]).ok).toBe(false);
    // 直接、自分自身
    expect(apply(withB, [{ kind: "blockReplace", before: b, after: block("B", [insertOf("k", b)]), index: 1 }]).ok).toBe(false);
  });

  it("a definition object that reaches itself (built by mutation, so every pointer matches the table) is refused by the cycle check", () => {
    const b = block("B");
    const loop: CadBlock = { name: "B", basePoint: { x: 0, y: 0 }, entities: [] };
    (loop.entities as CadEntity[]).push(insertOf("i", loop));
    const result = apply(doc([], [b]), [{ kind: "blockReplace", before: b, after: loop, index: 0 }]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("自分自身");
  });

  it("a nested insert inside a definition must point at the table's definition", () => {
    const b = block("B");
    const withB = doc([], [a, b]);
    expect(apply(withB, [{ kind: "blockReplace", before: a, after: block("A", [insertOf("i", block("B"))]), index: 0 }]).ok).toBe(false);
  });

  it("the layers used inside definitions are protected (removing such a layer is refused)", () => {
    const onW = block("A", [{ ...makeLine("a", 0), layer: "W" }]);
    const withW = doc([], [onW]);
    expect(apply(withW, [{ kind: "layerRemove", layer: layers[1], index: 1 }]).ok).toBe(false);
    expect(apply(doc([], [a]), [{ kind: "layerRemove", layer: layers[1], index: 1 }]).ok).toBe(true);
    expect(apply(doc([]), [{ kind: "blockAdd", block: block("X", [{ ...makeLine("a", 0), layer: "NOPE" }]), index: 0 }]).ok).toBe(false);
  });
});

describe("fast paths with block changes", () => {
  it("block creation (many removes + one insert + blockAdd) and its inverse (blockRemove first) agree with one-by-one application, and are fast", () => {
    for (let seed = 1; seed <= 25; seed++) {
      const random = seededRandom(seed);
      const entities = Array.from({ length: 60 }, (_, i) => makeLine(`e${i}`, i));
      const base = doc(entities);
      const members = entities.filter(() => random() < 0.3);
      if (members.length === 0) continue;
      const indices = members.map((m) => entities.indexOf(m));
      const target = block("B", members);
      const at = indices[indices.length - 1] - (indices.length - 1);
      const changes: Change[] = [];
      for (let k = indices.length - 1; k >= 0; k--) changes.push({ kind: "remove", entity: members[k], index: indices[k] });
      changes.push({ kind: "add", entity: insertOf("n0", target), index: at }, { kind: "blockAdd", block: target, index: 0 });
      const changeSet: ChangeSet = { label: "b", changes };
      const fast = applyChangeSet(base, changeSet);
      const slow = applyChangeSetSequentially(base, changeSet);
      expect(fast.ok && slow.ok).toBe(true);
      if (!fast.ok || !slow.ok) return;
      expect(fast.document.entities).toEqual(slow.document.entities);
      const inverse = invertChangeSet(changeSet);
      const back = applyChangeSet(fast.document, inverse);
      const backSlow = applyChangeSetSequentially(fast.document, inverse);
      expect(back.ok && back.document.entities.every((e, i) => e === entities[i])).toBe(true);
      expect(backSlow.ok && backSlow.document.entities.length).toBe(entities.length);
      expect(back.ok && back.document.blocks).toEqual([]);
    }
  });

  it("making a block of 50,000 scattered figures out of 200,000 (and undoing it) is fast (one pass each, not one splice per figure)", () => {
    const entities = Array.from({ length: 200_000 }, (_, i) => makeLine(`e${i}`, i));
    const big = doc(entities);
    const members = entities.filter((_, i) => i % 4 === 0);
    const target = block("BIG", members);
    const changes: Change[] = [];
    for (let k = members.length - 1; k >= 0; k--) changes.push({ kind: "remove", entity: members[k], index: k * 4 });
    changes.push({ kind: "add", entity: insertOf("n0", target), index: 199_996 - (members.length - 1) }, { kind: "blockAdd", block: target, index: 0 });
    const started = Date.now();
    const made = applyChangeSet(big, { label: "b", changes });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const back = applyChangeSet(made.document, invertChangeSet({ label: "b", changes }));
    expect(back.ok).toBe(true);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("checking a long chain of nested definitions (each uses the one before) is linear: name lookups and the cycle check do not walk the chain again per definition", () => {
    const blocks: CadBlock[] = [block("C0")];
    for (let k = 1; k < 3000; k++) blocks.push(block(`C${k}`, [insertOf(`i${k}`, blocks[k - 1])]));
    const d = doc([insertOf("top", blocks[blocks.length - 1])], blocks);
    const started = performance.now();
    const added = apply(d, [{ kind: "blockAdd", block: block("NEW"), index: blocks.length }]);
    expect(added.ok).toBe(true);
    expect(performance.now() - started).toBeLessThan(1000);
    // 循環は、長い鎖でも見つける(鎖の先頭の定義の中身を、末尾の参照に書き換える。表の定義を指したままなので、指す先の検査は通り、循環の検査で断る)
    (blocks[0].entities as CadEntity[])[0] = insertOf("loop", blocks[blocks.length - 1]);
    const refused = apply(d, [{ kind: "blockAdd", block: block("NEW"), index: blocks.length }]);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toContain("自分自身");
  });
});
