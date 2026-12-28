// The Jubjub code of zcash-send-guard 2.6.0 (src/curves.ts at 44179c6), frozen as the reference that the faster code
// must agree with exactly. Slow on purpose: affine arithmetic, two inversions per addition. Test-only.
import { blake2s } from "../src/curves.ts";

// ---------- field helpers ----------

export const leInt = (b: Uint8Array): bigint => b.reduceRight((a, x) => (a << 8n) | BigInt(x), 0n);

export function modPow(base: bigint, exp: bigint, m: bigint): bigint {
  let r = 1n;
  let b = ((base % m) + m) % m;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return r;
}

const isSquare = (x: bigint, m: bigint): boolean => x % m === 0n || modPow(x, (m - 1n) / 2n, m) === 1n;

/** Square root mod a prime m (Tonelli–Shanks), or null if x is not a square. */
export function sqrtMod(x: bigint, m: bigint): bigint | null {
  const a = ((x % m) + m) % m;
  if (a === 0n) return 0n;
  if (!isSquare(a, m)) return null;
  let s = 0n;
  let t = m - 1n;
  while ((t & 1n) === 0n) {
    t >>= 1n;
    s++;
  }
  let z = 2n;
  while (isSquare(z, m)) z++;
  let c = modPow(z, t, m);
  let r = modPow(a, (t + 1n) / 2n, m);
  let tt = modPow(a, t, m);
  let k = s;
  while (tt !== 1n) {
    let i = 0n;
    let t2 = tt;
    while (t2 !== 1n) {
      t2 = (t2 * t2) % m;
      i++;
    }
    const b = modPow(c, 1n << (k - i - 1n), m);
    r = (r * b) % m;
    c = (b * b) % m;
    tt = (tt * c) % m;
    k = i;
  }
  return r;
}

// ---------- Jubjub (twisted Edwards, a = -1, over the BLS12-381 scalar field) ----------

export const Q = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;
export const R_J = 0x0e7db4ea6533afa906673b0101343b00a6682093ccc81082d0970e5ed6f72cb7n;
export const modq = (x: bigint): bigint => ((x % Q) + Q) % Q;
export const invq = (x: bigint): bigint => modPow(x, Q - 2n, Q);
export const D_J = modq(-10240n * invq(10241n));

export interface JPoint {
  u: bigint;
  v: bigint;
}
export const J_IDENTITY: JPoint = { u: 0n, v: 1n };

export function jAdd(p: JPoint, q: JPoint): JPoint {
  const t = modq(D_J * p.u * q.u * p.v * q.v);
  return {
    u: modq((p.u * q.v + p.v * q.u) * invq(modq(1n + t))),
    v: modq((p.v * q.v + p.u * q.u) * invq(modq(1n - t))),
  };
}

export function jMul(p: JPoint, k: bigint): JPoint {
  let r = J_IDENTITY;
  let a = p;
  let e = k;
  while (e > 0n) {
    if (e & 1n) r = jAdd(r, a);
    a = jAdd(a, a);
    e >>= 1n;
  }
  return r;
}

export const jIsIdentity = (p: JPoint): boolean => p.u === 0n && p.v === 1n;

/** abst_J: 32 bytes (v little-endian, sign of u in bit 255) to a point, or null for ⊥ or a non-canonical encoding. */
export function refJubjubDecode(b: Uint8Array): JPoint | null {
  if (b.length !== 32) return null;
  const sign = BigInt((b[31] ?? 0) >> 7);
  const v = leInt(b) & ((1n << 255n) - 1n);
  if (v >= Q) return null;
  const v2 = modq(v * v);
  const u = sqrtMod(modq((v2 - 1n) * invq(modq(D_J * v2 + 1n))), Q);
  if (u === null) return null;
  if (u === 0n && sign === 1n) return null;
  return { u: (u & 1n) === sign ? u : modq(-u), v };
}

const URS = new TextEncoder().encode("096b36a5804bfacef1691e173c366a47ff5ba84a44f26ddd7e8d9f79d5b42df0");
const GD_PERSONAL = new TextEncoder().encode("Zcash_gd");

/** DiversifyHash^Sapling(d): GroupHash^J(r)*_URS("Zcash_gd", d), or null for ⊥. */
export function refSaplingDiversifyHash(d: Uint8Array): JPoint | null {
  const p = refJubjubDecode(blake2s(Uint8Array.from([...URS, ...d]), 32, GD_PERSONAL));
  if (!p) return null;
  const q = jMul(p, 8n);
  return jIsIdentity(q) ? null : q;
}

/** A 43-byte Sapling raw address: a valid diversifier and pk_d in J^(r)*. */
export function refSaplingReceiverValid(raw: Uint8Array): boolean {
  if (raw.length !== 43) return false;
  const pk = refJubjubDecode(raw.subarray(11));
  if (!pk || jIsIdentity(pk) || !jIsIdentity(jMul(pk, R_J))) return false;
  return refSaplingDiversifyHash(raw.subarray(0, 11)) !== null;
}


/** abst_J's inverse (repr_J): v little-endian with the sign of u in bit 255. */
export function refJubjubEncode(p: JPoint): Uint8Array {
  const out = new Uint8Array(32);
  let v = p.v;
  for (let i = 0; i < 32; i++) { out[i] = Number(v & 0xffn); v >>= 8n; }
  out[31] = (out[31] as number) | (Number(p.u & 1n) << 7);
  return out;
}
export const refNeg = (p: JPoint): JPoint => ({ u: modq(-p.u), v: p.v });
