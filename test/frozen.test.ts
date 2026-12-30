// Frozen pools (draft ZIP "Emergency Freeze of Shielded Pools", zcash/zips PR 1540, and the Frozen pools section of
// the Recipient Payability draft): funds in a frozen pool can't pay anything; a receiver whose landing pool is frozen
// is skipped as if the address didn't have it; with nothing left the verdict is pool_frozen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRecipient, whoCanPay, ACTIVATION, type SendContext } from "../src/guard.ts";
import { encodeUnified } from "../src/decode.ts";
import { bech32Encode, unhex } from "../src/primitives.ts";

const PQ = unhex("01198acbcfdde71dd5f75de93181ae31f614872522646523a10cced7edfbb85f40");
const ORCHARD = unhex("d4714ee761d1ae823b6972152e20957fefa3f6e3129ea4dfb0a9e98703a63dab929589d6dc51c970f935b3");
const SAPLING = unhex("d8ef8293d26de832e7193f296ba1922d90f122c6135bc231eebd91efdb03b1a8606771cd4fd6480574d43e");
const P2PKH = unhex("7bb83570b8fae146e03c5331a020b1e0892f631d");
const o = { typecode: 3, data: ORCHARD };
const s = { typecode: 2, data: SAPLING };
const t = { typecode: 0, data: P2PKH };
const pq = { typecode: 4, data: PQ };

const NU8 = ACTIVATION.nu8.main;
const NU63 = ACTIVATION.nu6_3.main;
const F = NU8 + 50; // a freeze height after NU8
const H = NU8 + 100; // payment height, after the freeze
const T1 = "t1V9mnyk5Z5cTNMCkLbaDwSskgJZucTLdgW";
const TEX = "tex10wur2u9clts5dcpu2vc6qg93uzyj7cca2xm732";
const ZS = bech32Encode("zs", SAPLING, "bech32");
const ZU = encodeUnified("zu", "main", [o]);
const TSO = encodeUnified("u", "main", [t, s, o]);
const TS = encodeUnified("u", "main", [t, s]);
const OPQ = encodeUnified("tu", "main", [o, pq]);
const ctx = (funds: SendContext["funds"], freezeHeights: SendContext["freezeHeights"], height = H): SendContext => ({ network: "main", height, funds, freezeHeights });
const core = (v: ReturnType<typeof checkRecipient>) => ({ verdict: v.verdict, lands: v.lands ?? null, receiver: v.receiver ?? null, fallback: v.fallback ?? null });

test("funds in a frozen pool can't pay anything, whatever the address", () => {
  for (const address of [T1, TEX, ZS, ZU, TSO]) {
    const v = checkRecipient(address, ctx("ironwood", { ironwood: F }));
    assert.equal(v.verdict, "cannot_pay_from_these_funds", address);
    assert.match(v.rule, /Emergency Freeze/, address);
    assert.match(v.message, /frozen/i, address);
    assert.equal(checkRecipient(address, ctx("sapling", { sapling: F })).verdict, "cannot_pay_from_these_funds", address);
  }
  // transparent funds are never frozen
  assert.equal(checkRecipient(T1, ctx("transparent", { sapling: F, orchard: F, ironwood: F })).verdict, "pay_public");
});

test("a freeze applies from its height: H - 1 is unaffected, H and H + 1 are frozen", () => {
  assert.equal(checkRecipient(ZU, ctx("ironwood", { ironwood: F }, F - 1)).verdict, "pay");
  assert.equal(checkRecipient(ZU, ctx("ironwood", { ironwood: F }, F)).verdict, "cannot_pay_from_these_funds");
  assert.equal(checkRecipient(ZU, ctx("ironwood", { ironwood: F }, F + 1)).verdict, "cannot_pay_from_these_funds");
  assert.equal(checkRecipient(ZU, ctx("transparent", { ironwood: F }, F - 1)).verdict, "pay");
  assert.equal(checkRecipient(ZU, ctx("transparent", { ironwood: F }, F)).verdict, "pool_frozen");
});

test("an address whose receivers are all in frozen pools is pool_frozen, not invalid or wallet_cannot_pay", () => {
  assert.deepEqual(core(checkRecipient(ZS, ctx("transparent", { sapling: F }))), { verdict: "pool_frozen", lands: null, receiver: "sapling", fallback: null });
  assert.deepEqual(core(checkRecipient(ZU, ctx("transparent", { ironwood: F }))), { verdict: "pool_frozen", lands: null, receiver: null, fallback: null });
  const v = checkRecipient(encodeUnified("u", "main", [s, o]), ctx("transparent", { sapling: F, ironwood: F }));
  assert.equal(v.verdict, "pool_frozen");
  assert.match(v.message, /frozen/i);
  assert.doesNotMatch(v.message, /invalid|update/i);
});

test("an Orchard receiver is frozen by the pool it lands in: Orchard before NU6.3, Ironwood after", () => {
  const before = NU63 - 1;
  assert.equal(checkRecipient(ZU, { network: "main", height: before, funds: "transparent", freezeHeights: { orchard: before - 10 } }).verdict, "pool_frozen");
  assert.equal(checkRecipient(ZU, { network: "main", height: before, funds: "transparent", freezeHeights: { ironwood: 1 } }).lands, "orchard");
  assert.equal(checkRecipient(ZU, ctx("transparent", { orchard: F })).lands, "ironwood");
});

test("a receiver in a frozen pool is skipped and the next one is paid, marked as a fallback", () => {
  // Orchard skipped, Sapling funded from Sapling: shielded payment into Sapling
  assert.deepEqual(core(checkRecipient(TSO, ctx("sapling", { ironwood: F }))), { verdict: "pay", lands: "sapling", receiver: "sapling", fallback: true });
  // Orchard and Sapling frozen: the transparent receiver, public, marked, and the message says why
  const v = checkRecipient(TSO, ctx("transparent", { sapling: F, ironwood: F }));
  assert.deepEqual(core(v), { verdict: "pay_public", lands: "transparent", receiver: "p2pkh", fallback: true });
  assert.match(v.message, /frozen/i);
  assert.match(v.message, /public/i);
  // Orchard frozen, PQ next: lands as a PQ output, public, marked
  assert.deepEqual(core(checkRecipient(OPQ, ctx("transparent", { ironwood: F }))), { verdict: "pay_public", lands: "pq", receiver: "pq", fallback: true });
});

test("a frozen Orchard receiver skipped, then a Sapling receiver ZIP 219 forbids after NU8: the transparent receiver is paid", () => {
  const v = checkRecipient(TSO, ctx("transparent", { ironwood: F }));
  assert.deepEqual(core(v), { verdict: "pay_public", lands: "transparent", receiver: "p2pkh", fallback: true });
  assert.match(v.message, /frozen/);
});

test("a freeze changes nothing for an address with no receiver in the frozen pool", () => {
  assert.deepEqual(core(checkRecipient(ZU, ctx("ironwood", { sapling: F }))), { verdict: "pay", lands: "ironwood", receiver: "orchard", fallback: null });
  assert.equal(checkRecipient(TEX, ctx("transparent", { sapling: F, ironwood: F })).verdict, "pay_public");
  assert.equal(checkRecipient(TS, ctx("sapling", { ironwood: F })).lands, "sapling");
});

test("block rewards: a miner address pays a receiver outside the frozen pools, or none", () => {
  assert.deepEqual(core(checkRecipient(TSO, ctx("coinbase", { ironwood: F }))), { verdict: "pay_public", lands: "transparent", receiver: "p2pkh", fallback: true });
  assert.equal(checkRecipient(ZU, ctx("coinbase", { ironwood: F })).verdict, "pool_frozen");
});

test("a wallet that can't build shielded outputs still gets the frozen-pool answer for a shielded-only address", () => {
  assert.equal(checkRecipient(ZU, { ...ctx("transparent", { ironwood: F }), sender: { shielded: false } }).verdict, "pool_frozen");
  assert.equal(checkRecipient(TSO, { ...ctx("transparent", { ironwood: F, sapling: F }), sender: { shielded: false } }).verdict, "pay_public");
});

test("recheckAt includes a future freeze height", () => {
  assert.equal(checkRecipient(ZU, ctx("ironwood", { ironwood: H + 500 })).recheckAt, H + 500);
  assert.equal(checkRecipient(ZU, ctx("ironwood", { sapling: H + 300, ironwood: H + 500 })).recheckAt, H + 300);
  assert.equal(checkRecipient(ZU, ctx("ironwood", { ironwood: F })).recheckAt, undefined); // already frozen, nothing later
});

test("with no height, the latest rules apply: a pool with a freeze height counts as frozen", () => {
  assert.equal(checkRecipient(ZU, { network: "main", funds: "transparent", freezeHeights: { ironwood: F } }).verdict, "pool_frozen");
});

test("freeze heights must be positive whole numbers", () => {
  for (const bad of [0, -1, 1.5, Number.NaN]) {
    assert.throws(() => checkRecipient(ZU, ctx("transparent", { ironwood: bad })), RangeError, String(bad));
  }
});

test("whoCanPay passes the freeze heights through", () => {
  const all = whoCanPay(TSO, { network: "main", height: H, freezeHeights: { sapling: F, ironwood: F } });
  assert.equal(all.ironwood?.verdict, "cannot_pay_from_these_funds");
  assert.equal(all.sapling?.verdict, "cannot_pay_from_these_funds");
  assert.equal(all.transparent?.verdict, "pay_public");
});
