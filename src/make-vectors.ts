// Prints vectors/payability.json: recipient payability cases any implementation can be checked against.
// Addresses come from zcash-test-vectors (ZIP 316 R0/R2, ZIP 320, ZIP 333 receivers) or are built from their bytes.

import { checkRecipient, ACTIVATION, type SendContext } from "./guard.ts";
import { checkPaymentRequest } from "./zip321.ts";
import { decodeRecipient, encodeUnified } from "./decode.ts";
import { branchIdAt } from "./upgrade.ts";
import { base58CheckEncode, bech32Encode, unhex } from "./primitives.ts";

const PQ = unhex("01198acbcfdde71dd5f75de93181ae31f614872522646523a10cced7edfbb85f40");
const ORCHARD = unhex("d4714ee761d1ae823b6972152e20957fefa3f6e3129ea4dfb0a9e98703a63dab929589d6dc51c970f935b3");
const SAPLING = unhex("d8ef8293d26de832e7193f296ba1922d90f122c6135bc231eebd91efdb03b1a8606771cd4fd6480574d43e");
const P2PKH = unhex("7bb83570b8fae146e03c5331a020b1e0892f631d");
const o = { typecode: 3, data: ORCHARD };
const s = { typecode: 2, data: SAPLING };
const t = { typecode: 0, data: P2PKH };
const t3 = { typecode: 1, data: P2PKH };
const pq = { typecode: 4, data: PQ };
const le64 = (n: bigint): Uint8Array => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, n, true); return b; };

const NU8 = ACTIVATION.nu8.main;
const NU63 = ACTIVATION.nu6_3.main;
const A: Record<string, string> = {
  "R0 UA, P2PKH + Sapling (zcash-test-vectors unified_address #0)": "u1l8xunezsvhq8fgzfl7404m450nwnd76zshscn6nfys7vyz2ywyh4cc5daaq0c7q2su5lqfh23sp7fkf3kt27ve5948mzpfdvckzaect2jtte308mkwlycj2u0eac077wu70vqcetkxf",
  "R0 UA, Sapling only": encodeUnified("u", "main", [s]),
  "R0 UA, P2SH + Sapling": encodeUnified("u", "main", [t3, s]),
  "R0 UA, P2PKH + Sapling + Orchard": encodeUnified("u", "main", [t, s, o]),
  "R2 zu, Orchard only": encodeUnified("zu", "main", [o]),
  "R2 zu, Orchard, expiry height 2296784 (zcash-test-vectors unified_address_r2)": "zu1jn75qa00cea69xtz3ncl6d4lvxqzzyxq500km3jd4g3gupc5s5hf00gxf9truqgf7n32vhwy0qg3qevvcdgk2e0my9fn269hcjvzsf2umpwq8ew2d2",
  "R2 zu, Orchard, expiry time 1800000000": encodeUnified("zu", "main", [o, { typecode: 0xe1, data: le64(1_800_000_000n) }]),
  "R2 zu, Orchard + unknown MUST-understand 0xE7": encodeUnified("zu", "main", [o, { typecode: 0xe7, data: unhex("00") }]),
  "R2 tu, P2PKH only": encodeUnified("tu", "main", [t]),
  "R2 tu, PQ only (ZIP 333 receiver #0)": encodeUnified("tu", "main", [pq]),
  "R2 tu, Orchard + PQ": encodeUnified("tu", "main", [o, pq]),
  "R2 zu, Orchard, Testnet": encodeUnified("zu", "test", [o]),
  "Sapling zs1": bech32Encode("zs", SAPLING, "bech32"),
  "TEX (zcash-test-vectors zip_0320 #0)": "tex10wur2u9clts5dcpu2vc6qg93uzyj7cca2xm732",
  "P2PKH t1 (zcash-test-vectors zip_0320 #0)": "t1V9mnyk5Z5cTNMCkLbaDwSskgJZucTLdgW",
  "Sprout zc": base58CheckEncode(Uint8Array.from([0x16, 0x9a, ...new Uint8Array(64)])),
  "TEX with a Bech32 checksum": bech32Encode("tex", P2PKH, "bech32"),
  "R2 tu, PQ + Sapling (forbidden combination)": encodeUnified("tu", "main", [s, pq]),
  "R2 tu, PQ with undefined scheme 2": encodeUnified("tu", "main", [{ typecode: 4, data: Uint8Array.from([2, ...PQ.subarray(1)]) }]),
  "R0 UA, Orchard + PQ (accepted by consumers, as in librustzcash)": encodeUnified("u", "main", [o, pq]),
  "Sapling zs1 with an all-zero pk_d (not a subgroup point)": bech32Encode("zs", Uint8Array.from([...SAPLING.subarray(0, 11), ...new Uint8Array(32)]), "bech32"),
  "R2 zu, Orchard receiver with the identity as pk_d": encodeUnified("zu", "main", [{ typecode: 3, data: Uint8Array.from([...ORCHARD.subarray(0, 11), ...new Uint8Array(32)]) }]),
};

const FUNDS = ["transparent", "sapling", "ironwood", "coinbase"] as const;
const heights: [string, number][] = [["after NU8", NU8 + 100], ["before NU8", NU8 - 1], ["before NU6.3", NU63 - 1]];
// H - 1 / H / H + 1 around each upgrade for receivers whose payability changes there ("before" is H - 1).
const boundary: [string, number][] = [["at NU8", NU8], ["at NU8 + 1", NU8 + 1], ["at NU6.3", NU63], ["at NU6.3 + 1", NU63 + 1]];
const expect = (v: ReturnType<typeof checkRecipient>) => ({ verdict: v.verdict, lands: v.lands ?? null, receiver: v.receiver ?? null, public: v.public ?? null, fallback: v.fallback ?? null, recheckAt: v.recheckAt ?? null });
// What becomes public beyond the verdict. Kept next to expect, not in it, so that comparing expect as a whole keeps
// working; written only when true, so an absent flag means false.
const flags = (v: { spentTotalPublic?: boolean; crossingAmountPublic?: boolean }) => ({
  ...(v.spentTotalPublic ? { spentTotalPublic: true } : {}),
  ...(v.crossingAmountPublic ? { crossingAmountPublic: true } : {}),
});
const result = (v: ReturnType<typeof checkRecipient>) => ({ expect: expect(v), ...flags(v) });
interface VectorCase { name: string; address: string; context: SendContext; expect: ReturnType<typeof expect>; spentTotalPublic?: boolean; crossingAmountPublic?: boolean; request?: string; memoLost?: boolean }
const cases: VectorCase[] = [];
const E_H = 2_296_784; // the expiry height in zcash-test-vectors unified_address_r2
// Expiry height: nExpiryHeight = h + delta must not pass E_h. Both deltas are stated, so no default is assumed.
const expiryHeights: [string, number, number | undefined][] = [
  ["at E_h - 120; delta 120", E_H - 120, 120], ["at E_h - 119; delta 120", E_H - 119, 120],
  ["at E_h - 40; delta 40", E_H - 40, 40], ["at E_h - 39; delta 40", E_H - 39, 40],
];
for (const [name, address] of Object.entries(A)) {
  const hs = [...(/PQ|Sapling|Orchard|UA/.test(name) && !/Testnet|expiry|MUST|forbidden|undefined scheme|pk_d/.test(name) ? heights : heights.slice(0, 1))];
  if (/Sapling/.test(name) && !/forbidden|pk_d/.test(name)) hs.push(...boundary);
  const rows: [string, number, number | undefined][] = /expiry height/.test(name) ? expiryHeights : hs.map(([hn, h]) => [hn, h, undefined]);
  for (const [hn, h, delta] of rows) {
    for (const funds of FUNDS) {
      if (funds === "ironwood" && h < NU63) continue;
      const ctx: SendContext = { network: "main", height: h, funds };
      if (delta !== undefined && funds !== "coinbase") ctx.expiryDelta = delta; // coinbase: nExpiryHeight is its height
      if (/expiry time/.test(name)) ctx.time = 1_800_000_001;
      const v = checkRecipient(address, ctx);
      const label = delta !== undefined && funds === "coinbase" ? hn.replace(`; delta ${delta}`, "; coinbase, no delta") : hn;
      cases.push({ name: `${name}; ${label}; from ${funds}`, address, context: ctx, ...result(v) });
    }
  }
}
for (const [name, address, sender] of [
  ["TEX, sender without ZIP 320", A["TEX (zcash-test-vectors zip_0320 #0)"], { tex: false }],
  ["P2PKH + Sapling + Orchard UA, transparent-only sender (shielded: false)", A["R0 UA, P2PKH + Sapling + Orchard"], { shielded: false }],
  ["Orchard-only zu, transparent-only sender (shielded: false)", A["R2 zu, Orchard only"], { shielded: false }],
  ["P2PKH + Sapling UA, sender passing the deprecated allowPublicFallback option (no effect since 3.0.0)", A["R0 UA, P2PKH + Sapling (zcash-test-vectors unified_address #0)"], { allowPublicFallback: true }],
  ["PQ only, sender without ZIP 273", A["R2 tu, PQ only (ZIP 333 receiver #0)"], { pq: false }],
  ["Orchard + PQ, sender without ZIP 273", A["R2 tu, Orchard + PQ"], { pq: false }],
  ["zu, sender without ZIP 316 Revision 2", A["R2 zu, Orchard only"], { revision2: false }],
  ["zu with an unknown MUST-understand item, sender without ZIP 316 Revision 2", A["R2 zu, Orchard + unknown MUST-understand 0xE7"], { revision2: false }],
] as const) {
  // NU8 is where this shielded payment turns public, at exactly the NU8 block: H - 1 / H / H + 1.
  const at: [string, number][] = "allowPublicFallback" in sender
    ? [["after NU8", NU8 + 100], ["before NU8", NU8 - 1], ["at NU8", NU8], ["at NU8 + 1", NU8 + 1]] : [["after NU8", NU8 + 100]];
  for (const [hn, height] of at) {
    const ctx: SendContext = { network: "main", height, funds: "shielded" in sender ? "transparent" : "ironwood", sender };
    const v = checkRecipient(address as string, ctx);
    cases.push({ name: `${name}; ${hn}; from ${ctx.funds}`, address, context: ctx, ...result(v) });
  }
}

// ZIP 316: an address with an expiry time can't be paid when the current time isn't known, nor one with an expiry
// height when the payment height isn't known (cannot_verify_expiry).
{
  const ctx: SendContext = { network: "main", height: NU8 + 100, funds: "ironwood" };
  const address = A["R2 zu, Orchard, expiry time 1800000000"];
  cases.push({ name: "R2 zu, Orchard, expiry time 1800000000; no current time; after NU8; from ironwood", address, context: ctx, ...result(checkRecipient(address, ctx)) });
  const name = "R2 zu, Orchard, expiry height 2296784 (zcash-test-vectors unified_address_r2)";
  const noHeight: SendContext = { network: "main", funds: "ironwood", expiryDelta: 120 };
  cases.push({ name: `${name}; no height; from ironwood`, address: A[name], context: noHeight, ...result(checkRecipient(A[name] as string, noHeight)) });
}

// Testnet: H - 1 / H / H + 1 around NU6.3 and NU8 at Testnet's own heights, to catch a Mainnet table used on Testnet.
const T: Record<string, string> = {
  "Testnet R0 UA, P2PKH + Sapling": encodeUnified("u", "test", [t, s]),
  "Testnet Sapling ztestsapling": bech32Encode("ztestsapling", SAPLING, "bech32"),
};
const tn: [string, number][] = [
  ["before NU8", ACTIVATION.nu8.test - 1], ["at NU8", ACTIVATION.nu8.test], ["at NU8 + 1", ACTIVATION.nu8.test + 1],
  ["before NU6.3", ACTIVATION.nu6_3.test - 1], ["at NU6.3", ACTIVATION.nu6_3.test], ["at NU6.3 + 1", ACTIVATION.nu6_3.test + 1],
];
for (const [name, address] of Object.entries(T)) {
  for (const [hn, height] of tn) {
    for (const funds of FUNDS) {
      if (funds === "ironwood" && height < ACTIVATION.nu6_3.test) continue;
      const ctx: SendContext = { network: "test", height, funds };
      const v = checkRecipient(address, ctx);
      cases.push({ name: `${name}; ${hn}; from ${funds}`, address, context: ctx, ...result(v) });
    }
  }
}

// Frozen pools (draft ZIP "Emergency Freeze of Shielded Pools"): no height is set on any network, so these use a
// made-up freeze height F after NU8. Funds in a frozen pool pay nothing; a receiver in a frozen pool is skipped.
{
  const F = NU8 + 50;
  const sets: [string, SendContext["freezeHeights"]][] = [["ironwood", { ironwood: F }], ["sapling", { sapling: F }], ["sapling + ironwood", { sapling: F, ironwood: F }]];
  const frozenAddrs = ["R0 UA, P2PKH + Sapling + Orchard", "R2 zu, Orchard only", "R0 UA, P2PKH + Sapling (zcash-test-vectors unified_address #0)", "Sapling zs1", "R2 tu, Orchard + PQ", "TEX (zcash-test-vectors zip_0320 #0)", "P2PKH t1 (zcash-test-vectors zip_0320 #0)"];
  const add = (name: string, ctx: SendContext) => cases.push({ name, address: A[name.split("; ")[0] as string] as string, context: ctx, ...result(checkRecipient(A[name.split("; ")[0] as string] as string, ctx)) });
  for (const base of frozenAddrs) {
    for (const [sn, freezeHeights] of sets) {
      for (const funds of FUNDS) add(`${base}; frozen ${sn}; after NU8; from ${funds}`, { network: "main", height: NU8 + 100, funds, freezeHeights });
    }
  }
  for (const [at, height] of [["at freeze - 1", F - 1], ["at freeze", F], ["at freeze + 1", F + 1]] as const) {
    for (const funds of FUNDS) add(`R0 UA, P2PKH + Sapling + Orchard; frozen sapling + ironwood; ${at}; from ${funds}`, { network: "main", height, funds, freezeHeights: { sapling: F, ironwood: F } });
  }
  // Before NU6.3 an Orchard receiver lands in the Orchard pool, so the Orchard pool's freeze is the one that matters.
  for (const [sn, freezeHeights] of [["orchard", { orchard: NU63 - 100 }], ["ironwood", { ironwood: NU63 - 100 }]] as const) {
    for (const funds of ["transparent", "sapling"] as const) add(`R2 zu, Orchard only; frozen ${sn}; before NU6.3; from ${funds}`, { network: "main", height: NU63 - 1, funds, freezeHeights });
  }
  // A freeze announced for a later height: payable now, recheckAt is the freeze height.
  add("R2 zu, Orchard only; frozen ironwood from NU8 + 500 (not yet); after NU8; from ironwood", { network: "main", height: NU8 + 100, funds: "ironwood", freezeHeights: { ironwood: NU8 + 500 } });
}

// Pools closed to note creation (draft ZIP "Closing the Sapling and Orchard Pools to Note Creation"): no height is set
// on any network, so these use a made-up closure height C after NU8. Funds in a closed pool can still pay; a receiver in
// a closed pool is skipped; a freeze of a pool is stronger than its closure.
{
  const C = NU8 + 50;
  const sets: [string, SendContext["closedHeights"]][] = [["ironwood", { ironwood: C }], ["sapling", { sapling: C }], ["sapling + ironwood", { sapling: C, ironwood: C }]];
  const closedAddrs = ["R0 UA, P2PKH + Sapling + Orchard", "R2 zu, Orchard only", "R0 UA, P2PKH + Sapling (zcash-test-vectors unified_address #0)", "Sapling zs1", "R2 tu, Orchard + PQ", "TEX (zcash-test-vectors zip_0320 #0)", "P2PKH t1 (zcash-test-vectors zip_0320 #0)"];
  const add = (name: string, ctx: SendContext) => cases.push({ name, address: A[name.split("; ")[0] as string] as string, context: ctx, ...result(checkRecipient(A[name.split("; ")[0] as string] as string, ctx)) });
  for (const base of closedAddrs) {
    for (const [sn, closedHeights] of sets) {
      for (const funds of FUNDS) add(`${base}; closed ${sn}; after NU8; from ${funds}`, { network: "main", height: NU8 + 100, funds, closedHeights });
    }
  }
  for (const [at, height] of [["at closure - 1", C - 1], ["at closure", C], ["at closure + 1", C + 1]] as const) {
    for (const funds of FUNDS) add(`R0 UA, P2PKH + Sapling (zcash-test-vectors unified_address #0); closed sapling; ${at}; from ${funds}`, { network: "main", height, funds, closedHeights: { sapling: C } });
  }
  // Before NU6.3 an Orchard receiver lands in the Orchard pool; after it, closing the Orchard pool leaves it payable.
  for (const funds of ["transparent", "sapling"] as const) add(`R2 zu, Orchard only; closed orchard; before NU6.3; from ${funds}`, { network: "main", height: NU63 - 1, funds, closedHeights: { orchard: NU63 - 100 } });
  for (const funds of FUNDS) add(`R2 zu, Orchard only; closed orchard; after NU8; from ${funds}`, { network: "main", height: NU8 + 100, funds, closedHeights: { orchard: C } });
  // A freeze is stronger than a closure: Sapling closed and Ironwood frozen.
  for (const funds of FUNDS) add(`R0 UA, P2PKH + Sapling + Orchard; closed sapling, frozen ironwood; after NU8; from ${funds}`, { network: "main", height: NU8 + 100, funds, closedHeights: { sapling: C }, freezeHeights: { ironwood: C } });
  add("R2 zu, Orchard only; closed sapling, frozen ironwood; after NU8; from transparent", { network: "main", height: NU8 + 100, funds: "transparent", closedHeights: { sapling: C }, freezeHeights: { ironwood: C } });
  // A closure announced for a later height: payable now, recheckAt is the closure height.
  add("Sapling zs1; closed sapling from NU8 + 500 (not yet); after NU8; from sapling", { network: "main", height: NU8 + 100, funds: "sapling", closedHeights: { sapling: NU8 + 500 } });
}

// The draft ZIP defines three funding pools. Coinbase and the deprecated allowPublicFallback option are library
// cases; they keep their index so consumers don't break, and are labelled instead of moved.
const ZIP_316 = "https://zips.z.cash/zip-0316";
// Payment links with a memo (ZIP 321): memoLost is true when the receiver the payment goes to can't carry the memo.
// The memo is "hi" (base64url aGk). Transparent, TEX and PQ-only addresses are left out: ZIP 321 refuses a memo for them.
{
  const names = ["R0 UA, P2PKH + Sapling + Orchard", "R0 UA, P2PKH + Sapling (zcash-test-vectors unified_address #0)", "R0 UA, Sapling only", "R2 zu, Orchard only", "R2 tu, Orchard + PQ", "Sapling zs1"];
  const senders: [string, Partial<SendContext>][] = [["from transparent", { funds: "transparent" }], ["from sapling", { funds: "sapling" }], ["from ironwood", { funds: "ironwood" }], ["transparent-only sender", { funds: "transparent", sender: { shielded: false } }]];
  for (const name of names) for (const [label, extra] of senders) {
    const address = A[name] as string;
    const context = { network: "main", height: NU8 + 100, ...extra } as SendContext;
    const request = `zcash:${address}?amount=1&memo=aGk`;
    const r = checkPaymentRequest(request, context);
    if (!r.request.ok) throw new Error(`link refused: ${name}`);
    cases.push({ name: `${name}; link with a memo; after NU8; ${label}`, address, context, ...result(checkRecipient(address, context)), request, memoLost: r.payments[0]!.memoLost });
  }
}

// Schema 2: next to expect, like the flags, so that comparing expect as a whole keeps working for schema-1 readers.
const ORDER = ["orchard", "pq", "sapling", "p2pkh", "p2sh"] as const;
const schema2 = (c: VectorCase) => {
  const d = decodeRecipient(c.address);
  const receivers = !d.ok ? [] : d.kind === "unified" ? ORDER.filter((k) => (d.receivers as Record<string, unknown>)[k] !== undefined) : [d.kind];
  const v = checkRecipient(c.address, c.context);
  return { receivers, branchId: c.context.height === undefined ? null : branchIdAt(c.context.network, c.context.height), memo: v.memo ?? null, skipped: v.skipped ?? [] };
};
const labelled = cases.map((c) => {
  const ctx = c.context;
  if (ctx.funds !== "coinbase" && !(ctx.sender && "allowPublicFallback" in ctx.sender)) return { name: c.name, address: c.address, context: c.context, expect: c.expect, ...schema2(c), ...(c.request !== undefined ? { request: c.request, memoLost: c.memoLost } : {}), ...flags(c) };
  // A coinbase fallback's note gives each reason the verdict's rule names, in the order a receiver was skipped.
  let note: string | undefined;
  if (ctx.funds === "coinbase" && c.expect.fallback === true) {
    const rule = checkRecipient(c.address, ctx).rule;
    const parts: string[] = [];
    if (rule.includes("Emergency Freeze")) parts.push("Pays a receiver outside the frozen pools, as the freeze draft's block-template rule does for a miner address.");
    if (rule.includes("Note Creation")) parts.push("Pays a receiver outside the closed pools: from the closure height a coinbase can't create a note in a closed pool either. The closure draft states no block-template rule, so this is the library's answer.");
    if (rule.includes("ZIP 219")) parts.push(`Pays the transparent receiver because a coinbase can't pay Sapling after NU8 (ZIP 219), as Zebra does and as ZIP 316 now requires (${ZIP_316}).`);
    note = parts.join(" ");
  }
  return { name: c.name, scope: "library", ...(note ? { note } : {}), address: c.address, context: c.context, expect: c.expect, ...schema2(c), ...flags(c) };
});

console.log(JSON.stringify({ schemaVersion: 2, description: "Recipient payability vectors (draft ZIP Recipient Payability), schema 2. Next to expect (so that comparing expect as a whole still works): receivers, the kinds the address holds in ZIP 316 preference order (orchard, pq, sapling, p2pkh, p2sh; one entry for an address that isn't unified, none for one that can't be decoded); branchId, the consensus branch ID at context.height (null without a height); memo, whether the chosen receiver carries a memo (null when nothing is paid); skipped, each receiver of a unified address passed over before the verdict's one (all of them when none can be paid), in preference order, with its reason: pool_frozen, pool_closed, sender_cannot_build, funds_not_allowed (ZIP 219) or coinbase_not_allowed (ZIP 219, ZIP 213). Cases with request also give a ZIP 321 payment link for the same address and context with a memo (\"hi\"); memoLost is true when the receiver the payment goes to can't carry it (checkPaymentRequest). context.height is the height of the block the payment is mined in; every case whose address has an expiry height states context.expiryDelta (nExpiryHeight = height + expiryDelta; coinbase uses its own height); with no context.height or no context.time, an address with an expiry height or time gets cannot_verify_expiry; context.freezeHeights, when present, gives freeze heights per pool (draft ZIP Emergency Freeze of Shielded Pools; no height is set on any network, so these cases use a made-up one): a pool is frozen at every height at or above its freeze height, funds in a frozen pool pay nothing, and a receiver whose landing pool is frozen is skipped (expect.fallback true when another receiver is paid, verdict pool_frozen when none is left); context.closedHeights, when present, gives heights from which pools are closed to note creation (draft ZIP Closing the Sapling and Orchard Pools to Note Creation; also made-up heights): funds in a closed pool can still pay, a receiver whose landing pool is closed is skipped (verdict pool_closed when none is left), and a freeze of a pool wins over its closure; expect.recheckAt is the next height at which the verdict could change, or null; sender capabilities tex, revision2 and pq default to true. Next to expect, spentTotalPublic is true when the funds are in a closed pool, so the total spent from it is public, and crossingAmountPublic is true when a shielded payment lands in another pool than its funds, so the amount crossing between the pools is public; an absent flag means false. After NU8, a Unified Address whose Sapling receiver can't be paid from these funds (ZIP 219) is paid at its transparent receiver if it has one (pay_public, expect.fallback true), as ZIP 316 now requires (" + ZIP_316 + "). Cases with scope \"library\" are not conformance cases for the draft ZIP: coinbase as a funding source, and the library's deprecated allowPublicFallback option, which has had no effect since 3.0.0.", source: "https://github.com/cryppit/zcash-send-guard", cases: labelled }, null, 2));
