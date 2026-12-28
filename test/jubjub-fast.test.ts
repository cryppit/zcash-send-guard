// The faster Sapling check must give exactly the answers of the 2.6.0 code (test/jubjub-reference.ts), on valid keys,
// keys with a small-order part, pure small-order points, random encodings and random diversifiers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { saplingReceiverValid, jubjubDecode, saplingDiversifyHash, groupHashOutputValid } from "../src/curves.ts";
import { unhex } from "../src/primitives.ts";
import {
  jAdd, jMul, jIsIdentity, J_IDENTITY, R_J, Q, refJubjubDecode, refJubjubEncode, refNeg, refSaplingDiversifyHash,
  refSaplingReceiverValid, type JPoint,
} from "./jubjub-reference.ts";

// Deterministic randomness (xorshift128+), so a failure can be replayed.
let s0 = 0x9e3779b97f4a7c15n, s1 = 0xbf58476d1ce4e5b9n;
const M64 = (1n << 64n) - 1n;
function next64(): bigint {
  let x = s0; const y = s1; s0 = y;
  x ^= (x << 23n) & M64; s1 = x ^ y ^ (x >> 17n) ^ (y >> 26n);
  return (s1 + y) & M64;
}
const randBytes = (n: number): Uint8Array => Uint8Array.from({ length: n }, () => Number(next64() & 0xffn));
const cat = (a: Uint8Array, b: Uint8Array) => Uint8Array.from([...a, ...b]);

const vectors = (JSON.parse(readFileSync(new URL("./fixtures/unified_address.json", import.meta.url), "utf8")) as (string | null)[][])
  .slice(2).map((r) => r[2]).filter((x): x is string => !!x).map(unhex);
const bases = vectors.slice(0, 6).map((v) => refJubjubDecode(v.subarray(11)) as JPoint); // prime-order points
const goodD = vectors[0]!.subarray(0, 11);

// A point of order 8 (from a random curve point times r) and its multiples: the small-order subgroup.
function torsion(): JPoint[] {
  for (;;) {
    const p = refJubjubDecode(randBytes(32));
    if (!p) continue;
    const t = jMul(p, R_J);
    if (!jIsIdentity(jMul(t, 4n))) {
      const out: JPoint[] = [t];
      for (let i = 2; i <= 7; i++) out.push(jAdd(out[out.length - 1]!, t));
      return out; // orders 8, 4, 8, 2, 8, 4, 8
    }
  }
}
const T = torsion();

test("keys built as [k]B from prime-order points, and their negations, are valid", () => {
  let n = 0;
  for (const b of bases) for (let i = 0; i < 6; i++) {
    const k = (next64() & 0xffffn) + 1n;
    const p = jMul(b, k);
    for (const q of [p, refNeg(p)]) { assert.equal(saplingReceiverValid(cat(goodD, refJubjubEncode(q))), true, `k=${k}`); n++; }
  }
  assert.equal(n, 72);
  // the construction itself is right: the 2.6.0 code agrees on a few
  assert.equal(refSaplingReceiverValid(cat(goodD, refJubjubEncode(jMul(bases[0]!, 77n)))), true);
});

test("a valid key plus any small-order point, and every small-order point alone, are rejected", () => {
  for (const b of bases.slice(0, 3)) for (const t of T) {
    assert.equal(saplingReceiverValid(cat(goodD, refJubjubEncode(jAdd(b, t)))), false);
  }
  for (const t of [...T, J_IDENTITY]) assert.equal(saplingReceiverValid(cat(goodD, refJubjubEncode(t))), false);
  // the 2.6.0 code agrees on one mixed key and one pure small-order point
  assert.equal(refSaplingReceiverValid(cat(goodD, refJubjubEncode(jAdd(bases[0]!, T[3]!)))), false);
  assert.equal(refSaplingReceiverValid(cat(goodD, refJubjubEncode(T[0]!))), false);
});

test("u = 0 with the sign bit set is non-canonical and rejected (identity and the order-2 point)", () => {
  for (const v of [1n, Q - 1n]) {
    const e = refJubjubEncode({ u: 0n, v }); e[31] = (e[31] as number) | 0x80;
    assert.equal(saplingReceiverValid(cat(goodD, e)), false);
    assert.equal(jubjubDecode(e), null);
  }
});

test("random diversifiers with a valid key: valid exactly when the 2.6.0 DiversifyHash is not ⊥", () => {
  const pk = vectors[0]!.subarray(11);
  let valid = 0;
  for (let i = 0; i < 150; i++) {
    const d = randBytes(11);
    const want = refSaplingDiversifyHash(d) !== null;
    assert.equal(saplingReceiverValid(cat(d, pk)), want);
    if (want) valid++;
  }
  assert.ok(valid > 40 && valid < 110, `${valid} of 150 valid`); // about half of diversifiers are valid
});

test("decoding and DiversifyHash return exactly the 2.6.0 points (sign included) on random input", () => {
  for (let i = 0; i < 300; i++) {
    const e = randBytes(32);
    assert.deepEqual(jubjubDecode(e), refJubjubDecode(e));
  }
  for (let i = 0; i < 100; i++) {
    const d = randBytes(11);
    assert.deepEqual(saplingDiversifyHash(d), refSaplingDiversifyHash(d));
  }
});

test("random 43-byte strings agree with the 2.6.0 code", () => {
  for (let i = 0; i < 25; i++) {
    const raw = randBytes(43);
    assert.equal(saplingReceiverValid(raw), refSaplingReceiverValid(raw));
  }
});

test("GroupHash output: every small-order point is rejected, a prime-order point is accepted, as in 2.6.0", () => {
  for (const t of [...T, J_IDENTITY]) {
    const e = refJubjubEncode(t);
    assert.equal(groupHashOutputValid(e), false);
    assert.equal(jIsIdentity(jMul(refJubjubDecode(e)!, 8n)), true); // the 2.6.0 code calls it ⊥ too
  }
  assert.equal(groupHashOutputValid(refJubjubEncode(bases[0]!)), true);
  assert.equal(groupHashOutputValid(refJubjubEncode(jAdd(bases[0]!, T[0]!))), true); // [8] clears the small part
});
