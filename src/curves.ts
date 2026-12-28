// Receiver key validation, with no dependencies (BigInt arithmetic):
// - Sapling (protocol spec § 5.6.3.1): the address is invalid if abst_J(pk_d) is ⊥, the encoding is non-canonical,
//   or pk_d is not in J^(r)* (the prime-order subgroup without the identity). The diversifier must also be valid:
//   DiversifyHash^Sapling(d) = GroupHash^J(r)*_URS("Zcash_gd", d) ≠ ⊥ (§ 5.4.1.6, § 5.4.9.5), as sapling-crypto's
//   PaymentAddress::from_bytes checks.
// - Orchard (§ 5.6.4.2): the address is invalid if abst_P(pk_d) is ⊥ or the identity.
// No WASM and no dependencies. A Sapling check takes about 0.6 ms on an M4 Mac mini (Node 26): extended coordinates
// with no field inversion, a fixed signed window for [r]P and a table-driven square root (see the Jubjub section).

// ---------- BLAKE2s (RFC 7693) ----------

const IV32 = Uint32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
const SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];

/** Unkeyed BLAKE2s with an `outLen`-byte digest (1–32) and an optional 8-byte personalization. */
export function blake2s(msg: Uint8Array, outLen: number, personal?: Uint8Array): Uint8Array {
  const h = Uint32Array.from(IV32);
  h[0] = (h[0] as number) ^ (0x01010000 ^ outLen);
  if (personal) {
    const p = new Uint8Array(8);
    p.set(personal.subarray(0, 8));
    const dv = new DataView(p.buffer);
    h[6] = (h[6] as number) ^ dv.getUint32(0, true);
    h[7] = (h[7] as number) ^ dv.getUint32(4, true);
  }
  const blocks = Math.max(1, Math.ceil(msg.length / 64));
  const v = new Uint32Array(16);
  const m = new Uint32Array(16);
  const rotr = (x: number, n: number): number => ((x >>> n) | (x << (32 - n))) >>> 0;
  for (let b = 0; b < blocks; b++) {
    const block = new Uint8Array(64);
    block.set(msg.subarray(b * 64, b * 64 + 64));
    const dv = new DataView(block.buffer);
    for (let i = 0; i < 16; i++) m[i] = dv.getUint32(i * 4, true);
    const last = b === blocks - 1;
    const t = last ? msg.length : (b + 1) * 64;
    for (let i = 0; i < 8; i++) {
      v[i] = h[i] as number;
      v[i + 8] = IV32[i] as number;
    }
    v[12] = (v[12] as number) ^ (t >>> 0);
    v[13] = (v[13] as number) ^ Math.floor(t / 2 ** 32);
    if (last) v[14] = ~(v[14] as number) >>> 0;
    const g = (a: number, bb: number, c: number, d: number, x: number, y: number): void => {
      v[a] = ((v[a] as number) + (v[bb] as number) + x) >>> 0;
      v[d] = rotr((v[d] as number) ^ (v[a] as number), 16);
      v[c] = ((v[c] as number) + (v[d] as number)) >>> 0;
      v[bb] = rotr((v[bb] as number) ^ (v[c] as number), 12);
      v[a] = ((v[a] as number) + (v[bb] as number) + y) >>> 0;
      v[d] = rotr((v[d] as number) ^ (v[a] as number), 8);
      v[c] = ((v[c] as number) + (v[d] as number)) >>> 0;
      v[bb] = rotr((v[bb] as number) ^ (v[c] as number), 7);
    };
    for (let r = 0; r < 10; r++) {
      const s = SIGMA[r] as number[];
      const mm = (i: number): number => m[s[i] as number] as number;
      g(0, 4, 8, 12, mm(0), mm(1));
      g(1, 5, 9, 13, mm(2), mm(3));
      g(2, 6, 10, 14, mm(4), mm(5));
      g(3, 7, 11, 15, mm(6), mm(7));
      g(0, 5, 10, 15, mm(8), mm(9));
      g(1, 6, 11, 12, mm(10), mm(11));
      g(2, 7, 8, 13, mm(12), mm(13));
      g(3, 4, 9, 14, mm(14), mm(15));
    }
    for (let i = 0; i < 8; i++) h[i] = ((h[i] as number) ^ (v[i] as number) ^ (v[i + 8] as number)) >>> 0;
  }
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setUint32(i * 4, h[i] as number, true);
  return out.slice(0, outLen);
}

// ---------- field helpers ----------

const leInt = (b: Uint8Array): bigint => b.reduceRight((a, x) => (a << 8n) | BigInt(x), 0n);

function modPow(base: bigint, exp: bigint, m: bigint): bigint {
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

// ---------- Jubjub (twisted Edwards, a = -1, over the BLS12-381 scalar field) ----------
//
// Points are kept in extended coordinates (X:Y:Z:T), u = X/Z, v = Y/Z, T = XY/Z (Hisil, Wong, Carter, Dawson,
// "Twisted Edwards Curves Revisited", 2008), so the checks need no field inversion at all:
// - the formulas below are complete on Jubjub (a = -1 is a square and d is not), so they hold for every point,
//   including the identity and the small-order points;
// - "is this the identity?" is X = 0 and Y = Z, no division needed;
// - the sign of u never matters for membership: [k](-P) = -[k]P, so the address check decodes pk_d up to sign and
//   skips the inversion that fixing u would cost.
// [r]P uses a width-5 signed window (wNAF) over the fixed r, and dedicated doublings.

const Q = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;
const R_J = 0x0e7db4ea6533afa906673b0101343b00a6682093ccc81082d0970e5ed6f72cb7n;
const modq = (x: bigint): bigint => {
  const r = x % Q;
  return r < 0n ? r + Q : r;
};
const invq = (x: bigint): bigint => modPow(x, Q - 2n, Q);
const D_J = modq(-10240n * invq(10241n));
const D2_J = modq(2n * D_J);

export interface JPoint {
  u: bigint;
  v: bigint;
}
interface JExt {
  x: bigint;
  y: bigint;
  z: bigint;
  t: bigint;
}

// Q - 1 = 2^32 * T_Q with T_Q odd. Tonelli-Shanks with everything that does not depend on the input fixed once:
// the powers c^(2^k) of the non-residue's T_Q-th power c, and a sliding-window plan for the exponent (T_Q - 1) / 2.
const S_Q = 32;
const T_Q = (Q - 1n) >> BigInt(S_Q);
const Z_POW: bigint[] = (() => {
  let z = 2n;
  while (modPow(z, (Q - 1n) / 2n, Q) === 1n) z++;
  const out = [modPow(z, T_Q, Q)];
  for (let k = 1; k <= S_Q; k++) out.push(((out[k - 1] as bigint) ** 2n) % Q);
  return out;
})();

// Sliding window (width 5) over a fixed exponent: a list of [squarings, odd digit or 0] steps.
const W_STEPS: Array<[number, number]> = (() => {
  const e = (T_Q - 1n) / 2n;
  const bits = e.toString(2);
  const steps: Array<[number, number]> = [];
  let i = 0, sq = 0;
  while (i < bits.length) {
    if (bits[i] === "0") { sq++; i++; continue; }
    let j = Math.min(i + 5, bits.length);
    while (bits[j - 1] === "0") j--; // the window ends on a 1, so its digit is odd
    steps.push([sq + (j - i), parseInt(bits.slice(i, j), 2)]);
    sq = 0; i = j;
  }
  if (sq) steps.push([sq, 0]);
  return steps;
})();
function powHalfT(a: bigint): bigint {
  const a2 = (a * a) % Q;
  const odd = [a]; // a, a^3, ..., a^31
  for (let i = 1; i < 16; i++) odd.push(((odd[i - 1] as bigint) * a2) % Q);
  let r = 1n;
  for (const [sq, d] of W_STEPS) {
    for (let k = 0; k < sq; k++) r = (r * r) % Q;
    if (d) r = (r * (odd[(d - 1) >> 1] as bigint)) % Q;
  }
  return r;
}

/** A square root of a (0 <= a < Q) mod Q, or null if a is not a square: one exponentiation plus a short loop. */
function sqrtQ(a: bigint): bigint | null {
  if (a === 0n) return 0n;
  const w = powHalfT(a); // a^((T-1)/2)
  let x = (a * w) % Q; // a^((T+1)/2)
  let b = (x * w) % Q; // a^T
  let k = 0; // c = Z_POW[k]
  let m = S_Q;
  while (b !== 1n) {
    let i = 0;
    let b2 = b;
    while (b2 !== 1n) {
      b2 = (b2 * b2) % Q;
      i++;
      if (i === m) return null; // a^((Q-1)/2) = -1: not a square
    }
    const t = Z_POW[k + m - i - 1] as bigint; // c^(2^(m-i-1))
    k += m - i; // c = t^2
    x = (x * t) % Q;
    b = (b * (Z_POW[k] as bigint)) % Q;
    m = i;
  }
  return x;
}

// add-2008-hwcd-3 (a = -1, unified): 8 multiplications plus 1 by 2d.
function jAdd(p: JExt, q: JExt): JExt {
  const A = ((p.y - p.x) * (q.y - q.x)) % Q;
  const B = ((p.y + p.x) * (q.y + q.x)) % Q;
  const C = (((D2_J * p.t) % Q) * q.t) % Q;
  const D = (2n * p.z * q.z) % Q;
  const E = B - A, F = D - C, G = D + C, H = B + A;
  return { x: modq(E * F), y: modq(G * H), z: modq(F * G), t: modq(E * H) };
}

// dbl-2008-hwcd (a = -1): 4 squarings and 3 or 4 multiplications; T only when an addition follows.
function jDbl(p: JExt, needT: boolean): JExt {
  const A = (p.x * p.x) % Q;
  const B = (p.y * p.y) % Q;
  const C = (2n * p.z * p.z) % Q;
  const s = p.x + p.y;
  const E = (s * s - A - B) % Q;
  const G = B - A, F = G - C, H = -A - B;
  return { x: modq(E * F), y: modq(G * H), z: modq(F * G), t: needT ? modq(E * H) : 0n };
}

const jNeg = (p: JExt): JExt => ({ x: p.x === 0n ? 0n : Q - p.x, y: p.y, z: p.z, t: p.t === 0n ? 0n : Q - p.t });
const jIsIdentity = (p: JExt): boolean => p.x === 0n && p.y === p.z;

// The width-5 NAF of r, most significant digit first (digits are 0 or odd, |digit| <= 15).
const R_WNAF: number[] = (() => {
  const out: number[] = [];
  let k = R_J;
  while (k > 0n) {
    let d = 0;
    if (k & 1n) {
      d = Number(k & 31n);
      if (d > 16) d -= 32;
      k -= BigInt(d);
    }
    out.push(d);
    k >>= 1n;
  }
  return out.reverse();
})();

/** [r]P. */
function jMulR(p: JExt): JExt {
  const p2 = jDbl(p, true);
  const odd: JExt[] = [p]; // P, 3P, 5P, ..., 15P
  for (let i = 1; i < 8; i++) odd.push(jAdd(odd[i - 1] as JExt, p2));
  let acc: JExt = { x: 0n, y: 1n, z: 1n, t: 0n };
  for (const d of R_WNAF) {
    acc = jDbl(acc, d !== 0);
    if (d > 0) acc = jAdd(acc, odd[(d - 1) >> 1] as JExt);
    else if (d < 0) acc = jAdd(acc, jNeg(odd[(-d - 1) >> 1] as JExt));
  }
  return acc;
}

/** [8]P. */
const jMul8 = (p: JExt): JExt => jDbl(jDbl(jDbl(p, false), false), false);

/**
 * abst_J up to sign: ±P in extended coordinates with no inversion, or null for ⊥ or a non-canonical encoding.
 * u^2 = (v^2 - 1) / (d v^2 + 1), so with den = d v^2 + 1 (never 0: -1/d is not a square) and s^2 = (v^2 - 1) den,
 * the point is (s : v den : den : s v).
 */
function decodeUpToSign(b: Uint8Array): { p: JExt; s: bigint; den: bigint; sign: bigint } | null {
  if (b.length !== 32) return null;
  const sign = BigInt((b[31] ?? 0) >> 7);
  const v = leInt(b) & ((1n << 255n) - 1n);
  if (v >= Q) return null;
  const v2 = (v * v) % Q;
  const den = modq(D_J * v2 + 1n);
  const s = sqrtQ(modq((v2 - 1n) * den));
  if (s === null) return null;
  if (s === 0n && sign === 1n) return null; // u = 0 with the sign bit set
  return { p: { x: s, y: (v * den) % Q, z: den, t: (s * v) % Q }, s, den, sign };
}

const toAffine = (p: JExt): JPoint => {
  const zi = invq(p.z);
  return { u: modq(p.x * zi), v: modq(p.y * zi) };
};

/** abst_J: 32 bytes (v little-endian, sign of u in bit 255) to a point, or null for ⊥ or a non-canonical encoding. */
export function jubjubDecode(b: Uint8Array): JPoint | null {
  const d = decodeUpToSign(b);
  if (!d) return null;
  const u = modq(d.s * invq(d.den));
  return { u: (u & 1n) === d.sign ? u : modq(-u), v: leInt(b) & ((1n << 255n) - 1n) };
}

const URS = new TextEncoder().encode("096b36a5804bfacef1691e173c366a47ff5ba84a44f26ddd7e8d9f79d5b42df0");
const GD_PERSONAL = new TextEncoder().encode("Zcash_gd");

const groupHashInput = (d: Uint8Array) => blake2s(Uint8Array.from([...URS, ...d]), 32, GD_PERSONAL);

/** DiversifyHash^Sapling(d): GroupHash^J(r)*_URS("Zcash_gd", d), or null for ⊥. */
export function saplingDiversifyHash(d: Uint8Array): JPoint | null {
  const e = groupHashInput(d);
  const p = jubjubDecode(e);
  if (!p) return null;
  const q = jMul8({ x: p.u, y: p.v, z: 1n, t: modq(p.u * p.v) });
  return jIsIdentity(q) ? null : toAffine(q);
}

/** A 43-byte Sapling raw address: a valid diversifier and pk_d in J^(r)*. No field inversion on this path. */
export function saplingReceiverValid(raw: Uint8Array): boolean {
  if (raw.length !== 43) return false;
  const pk = decodeUpToSign(raw.subarray(11));
  if (!pk || jIsIdentity(pk.p) || !jIsIdentity(jMulR(pk.p))) return false;
  return groupHashOutputValid(groupHashInput(raw.subarray(0, 11)));
}

/** GroupHash^J(r)* on the 32-byte hash output, as a yes/no: not ⊥ and not a small-order point. Internal (exported for
 * tests): a diversifier only reaches the small-order case if BLAKE2s outputs one of 8 encodings. */
export function groupHashOutputValid(e: Uint8Array): boolean {
  const g = decodeUpToSign(e);
  return g !== null && !jIsIdentity(jMul8(g.p));
}

// ---------- Pallas (y^2 = x^3 + 5) ----------

const P = 0x40000000000000000000000000000000224698fc094cf91b992d30ed00000001n;

/** A 43-byte Orchard raw address: abst_P(pk_d) is neither ⊥ nor the identity. (Every Orchard diversifier is valid.) */
export function orchardReceiverValid(raw: Uint8Array): boolean {
  if (raw.length !== 43) return false;
  const b = raw.subarray(11);
  const sign = (b[31] ?? 0) >> 7;
  const x = leInt(b) & ((1n << 255n) - 1n);
  if (x >= P) return false;
  if (x === 0n && sign === 0) return false; // the identity
  const y2 = (((x * x) % P) * x + 5n) % P;
  if (y2 === 0n) return sign === 0;
  return isSquare(y2, P);
}
