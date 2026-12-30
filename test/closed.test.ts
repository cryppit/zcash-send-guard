// Pools closed to note creation (draft ZIP "Closing the Sapling and Orchard Pools to Note Creation", zcash/zips PR
// 1582): from a pool's closure height no note can be created in it, but its funds can still be spent (with no change
// back into it, so the total spent from it is public). A receiver whose landing pool is closed is skipped as if the
// address didn't have it; with nothing left the verdict is pool_closed. A freeze is stronger and wins.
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
const C = NU8 + 50; // a closure height after NU8 (none is set on any network)
const H = NU8 + 100; // payment height, after the closure
const T1 = "t1V9mnyk5Z5cTNMCkLbaDwSskgJZucTLdgW";
const TEX = "tex10wur2u9clts5dcpu2vc6qg93uzyj7cca2xm732";
const ZS = bech32Encode("zs", SAPLING, "bech32");
const ZU = encodeUnified("zu", "main", [o]);
const TSO = encodeUnified("u", "main", [t, s, o]);
const TS = encodeUnified("u", "main", [t, s]);
const OPQ = encodeUnified("tu", "main", [o, pq]);
const ctx = (funds: SendContext["funds"], closedHeights: SendContext["closedHeights"], height = H): SendContext => ({ network: "main", height, funds, closedHeights });
const core = (v: ReturnType<typeof checkRecipient>) => ({ verdict: v.verdict, lands: v.lands ?? null, receiver: v.receiver ?? null, fallback: v.fallback ?? null });

test("a Sapling address can't be paid once the Sapling pool is closed, not even from Sapling funds", () => {
  for (const funds of ["transparent", "sapling", "ironwood", "coinbase"] as const) {
    const v = checkRecipient(ZS, ctx(funds, { sapling: C }));
    assert.deepEqual(core(v), { verdict: "pool_closed", lands: null, receiver: "sapling", fallback: null }, funds);
    assert.match(v.rule, /Note Creation/, funds);
    assert.match(v.message, /closed/i, funds);
    assert.doesNotMatch(v.message, /frozen/i, funds);
  }
});

test("a closure applies from its height: C - 1 is unaffected, C and C + 1 are closed", () => {
  assert.equal(checkRecipient(ZS, ctx("sapling", { sapling: C }, C - 1)).verdict, "pay");
  assert.equal(checkRecipient(ZS, ctx("sapling", { sapling: C }, C)).verdict, "pool_closed");
  assert.equal(checkRecipient(ZS, ctx("sapling", { sapling: C }, C + 1)).verdict, "pool_closed");
  assert.equal(checkRecipient(ZU, ctx("transparent", { ironwood: C }, C - 1)).verdict, "pay");
  assert.equal(checkRecipient(ZU, ctx("transparent", { ironwood: C }, C)).verdict, "pool_closed");
});

test("funds in a closed pool can still pay, and the message says the total spent from it will be public", () => {
  const v = checkRecipient(ZU, ctx("sapling", { sapling: C }));
  assert.deepEqual(core(v), { verdict: "pay", lands: "ironwood", receiver: "orchard", fallback: null });
  assert.match(v.message, /Sapling funds can still be spent/);
  assert.match(v.message, /change/i);
  assert.match(v.message, /public/i);
  assert.match(v.rule, /Note Creation/);
  const w = checkRecipient(T1, ctx("ironwood", { ironwood: C }));
  assert.equal(w.verdict, "pay_public");
  assert.match(w.message, /Ironwood funds can still be spent/);
  assert.equal(checkRecipient(TEX, ctx("sapling", { sapling: C })).verdict, "pay_two_steps");
  assert.match(checkRecipient(TEX, ctx("sapling", { sapling: C })).message, /Sapling funds can still be spent/);
  // before the closure height, no such note
  assert.doesNotMatch(checkRecipient(ZU, ctx("sapling", { sapling: C }, C - 1)).message, /still be spent/);
  // funds from a pool that isn't closed get no note
  assert.doesNotMatch(checkRecipient(ZU, ctx("ironwood", { sapling: C })).message, /still be spent/);
  // and a verdict that pays nothing gets no note either
  assert.doesNotMatch(checkRecipient(ZS, ctx("sapling", { sapling: C })).message, /still be spent/);
});

test("an address whose receivers are all in closed pools is pool_closed", () => {
  assert.deepEqual(core(checkRecipient(ZU, ctx("transparent", { ironwood: C }))), { verdict: "pool_closed", lands: null, receiver: null, fallback: null });
  const v = checkRecipient(encodeUnified("u", "main", [s, o]), ctx("ironwood", { sapling: C, ironwood: C }));
  assert.equal(v.verdict, "pool_closed");
  assert.match(v.message, /closed/i);
  assert.doesNotMatch(v.message, /frozen|invalid|update/i);
});

test("a receiver in a closed pool is skipped and the next one is paid, marked as a fallback", () => {
  // Sapling closed, Sapling funds: the Orchard receiver comes first anyway, nothing changes
  assert.deepEqual(core(checkRecipient(TSO, ctx("sapling", { sapling: C }))), { verdict: "pay", lands: "ironwood", receiver: "orchard", fallback: null });
  // Sapling closed, no Orchard receiver: the transparent receiver, public, marked, and the message says why
  const v = checkRecipient(TS, ctx("sapling", { sapling: C }));
  assert.deepEqual(core(v), { verdict: "pay_public", lands: "transparent", receiver: "p2pkh", fallback: true });
  assert.match(v.message, /closed/i);
  assert.match(v.message, /public/i);
  // Orchard (Ironwood) and Sapling closed: the transparent receiver
  assert.deepEqual(core(checkRecipient(TSO, ctx("transparent", { sapling: C, ironwood: C }))), { verdict: "pay_public", lands: "transparent", receiver: "p2pkh", fallback: true });
  // Ironwood closed, PQ next: lands as a PQ output, public, marked
  const p = checkRecipient(OPQ, ctx("transparent", { ironwood: C }));
  assert.deepEqual(core(p), { verdict: "pay_public", lands: "pq", receiver: "pq", fallback: true });
  assert.match(p.message, /closed/i);
  assert.doesNotMatch(p.message, /frozen/i);
});

test("a closed Orchard receiver skipped, then a Sapling receiver ZIP 219 forbids after NU8: the transparent receiver is paid", () => {
  const v = checkRecipient(TSO, ctx("transparent", { ironwood: C }));
  assert.deepEqual(core(v), { verdict: "pay_public", lands: "transparent", receiver: "p2pkh", fallback: true });
});

test("an Orchard receiver is closed by the pool it lands in: Orchard before NU6.3, Ironwood after", () => {
  const before = NU63 - 1;
  assert.equal(checkRecipient(ZU, { network: "main", height: before, funds: "transparent", closedHeights: { orchard: before - 10 } }).verdict, "pool_closed");
  assert.equal(checkRecipient(ZU, { network: "main", height: before, funds: "transparent", closedHeights: { ironwood: 1 } }).lands, "orchard");
  // the draft closes the Orchard pool; since NU6.3 an Orchard receiver lands in Ironwood, so it is still payable
  assert.deepEqual(core(checkRecipient(ZU, ctx("transparent", { orchard: C }))), { verdict: "pay", lands: "ironwood", receiver: "orchard", fallback: null });
});

test("a freeze is stronger than a closure: frozen funds pay nothing, and a mix of the two reads as frozen", () => {
  assert.equal(checkRecipient(ZU, { ...ctx("sapling", { sapling: C }), freezeHeights: { sapling: C } }).verdict, "cannot_pay_from_these_funds");
  assert.equal(checkRecipient(ZS, { ...ctx("transparent", { sapling: C }), freezeHeights: { sapling: C } }).verdict, "pool_frozen");
  const v = checkRecipient(encodeUnified("u", "main", [s, o]), { ...ctx("transparent", { sapling: C }), freezeHeights: { ironwood: C } });
  assert.equal(v.verdict, "pool_frozen");
  assert.match(v.message, /frozen/i);
  assert.match(v.message, /closed/i);
  assert.match(v.rule, /Emergency Freeze/);
  assert.match(v.rule, /Note Creation/);
});

test("block rewards: a miner address pays a receiver outside the closed pools, or none", () => {
  assert.deepEqual(core(checkRecipient(TSO, ctx("coinbase", { ironwood: C }))), { verdict: "pay_public", lands: "transparent", receiver: "p2pkh", fallback: true });
  assert.equal(checkRecipient(ZU, ctx("coinbase", { ironwood: C })).verdict, "pool_closed");
});

test("a wallet that can't build shielded outputs still gets the closed-pool answer for a shielded-only address", () => {
  assert.equal(checkRecipient(ZU, { ...ctx("transparent", { ironwood: C }), sender: { shielded: false } }).verdict, "pool_closed");
  assert.equal(checkRecipient(ZS, { ...ctx("transparent", { sapling: C }), sender: { shielded: false } }).verdict, "pool_closed");
});

test("recheckAt includes a future closure height", () => {
  assert.equal(checkRecipient(ZU, ctx("ironwood", { ironwood: H + 500 })).recheckAt, H + 500);
  assert.equal(checkRecipient(ZU, ctx("ironwood", { sapling: H + 300, ironwood: H + 500 })).recheckAt, H + 300);
  assert.equal(checkRecipient(ZU, ctx("ironwood", { ironwood: C })).recheckAt, undefined); // already closed, nothing later
});

test("with no height, the latest rules apply: a pool with a closure height counts as closed", () => {
  assert.equal(checkRecipient(ZU, { network: "main", funds: "transparent", closedHeights: { ironwood: C } }).verdict, "pool_closed");
});

test("closure heights must be positive whole numbers", () => {
  for (const bad of [0, -1, 1.5, Number.NaN]) {
    assert.throws(() => checkRecipient(ZU, ctx("transparent", { ironwood: bad })), RangeError, String(bad));
  }
});

test("whoCanPay passes the closure heights through", () => {
  const all = whoCanPay(TS, { network: "main", height: H, closedHeights: { sapling: C } });
  assert.equal(all.sapling?.verdict, "pay_public");
  assert.equal(all.sapling?.fallback, true);
  assert.equal(all.transparent?.verdict, "pay_public");
  assert.equal(whoCanPay(ZS, { network: "main", height: H, closedHeights: { sapling: C } }).sapling?.verdict, "pool_closed");
});

test("when an Orchard receiver is skipped and the Sapling receiver then can't be used, the verdict names both reasons", () => {
  // coinbase: Orchard closed, Sapling barred by ZIP 219, so the transparent receiver
  const cb = checkRecipient(TSO, ctx("coinbase", { ironwood: C }));
  assert.match(cb.rule, /Note Creation/);
  assert.match(cb.rule, /ZIP 219/);
  assert.match(cb.message, /Orchard receiver is in a pool closed to new notes/);
  // the same with a freeze
  const fz = checkRecipient(TSO, { network: "main", height: H, funds: "coinbase", freezeHeights: { ironwood: C } });
  assert.match(fz.rule, /Emergency Freeze/);
  assert.match(fz.message, /Orchard receiver is in a frozen pool/);
  // from transparent funds: the transparent receiver, and the message says why Orchard wasn't used
  const tr = checkRecipient(TSO, ctx("transparent", { ironwood: C }));
  assert.equal(tr.verdict, "pay_public");
  assert.match(tr.rule, /Note Creation/);
  assert.match(tr.message, /Orchard receiver is in a pool closed to new notes/);
  // with nothing skipped, the messages are as before
  assert.doesNotMatch(checkRecipient(TSO, { network: "main", height: H, funds: "coinbase" }).message, /Orchard/);
  assert.doesNotMatch(checkRecipient(TS, { network: "main", height: H, funds: "transparent" }).message, /Orchard/);
});

test("a skipped Orchard receiver and a ZIP 219 Sapling receiver are each explained when the transparent receiver is paid", () => {
  for (const [heights, word, rule] of [[{ closedHeights: { ironwood: C } }, "a pool closed to new notes", /Note Creation/], [{ freezeHeights: { ironwood: C } }, "a frozen pool", /Emergency Freeze/]] as const) {
    const v = checkRecipient(TSO, { network: "main", height: H, funds: "transparent", ...heights });
    assert.deepEqual(core(v), { verdict: "pay_public", lands: "transparent", receiver: "p2pkh", fallback: true });
    assert.match(v.message, new RegExp(`Orchard receiver is in ${word}`));
    assert.match(v.message, /Sapling receiver can't be paid from transparent funds/);
    assert.doesNotMatch(v.message, /shielded receivers are in/);
    assert.match(v.rule, rule);
    assert.match(v.rule, /ZIP 219, ZIP 316$/);
  }
});

test("a unified address receiver in a pool that is both frozen and closed is treated as frozen", () => {
  const both = { ...ctx("transparent", { ironwood: C }), freezeHeights: { ironwood: C } };
  const v = checkRecipient(ZU, both);
  assert.equal(v.verdict, "pool_frozen");
  assert.doesNotMatch(v.message, /closed/i);
  const p = checkRecipient(OPQ, both);
  assert.equal(p.verdict, "pay_public");
  assert.match(p.message, /Orchard receiver is in a frozen pool/);
});

test("funds in a closed pool mark the verdict spentTotalPublic; nothing else does", () => {
  assert.equal(checkRecipient(ZU, ctx("sapling", { sapling: C })).spentTotalPublic, true);
  assert.equal(checkRecipient(T1, ctx("ironwood", { ironwood: C })).spentTotalPublic, true);
  assert.equal(checkRecipient(TEX, ctx("sapling", { sapling: C })).spentTotalPublic, true);
  // before the closure height, from a pool that isn't closed, from transparent funds, or with no payment: not set
  assert.equal(checkRecipient(ZU, ctx("sapling", { sapling: C }, C - 1)).spentTotalPublic, undefined);
  assert.equal(checkRecipient(ZU, ctx("ironwood", { sapling: C })).spentTotalPublic, undefined);
  assert.equal(checkRecipient(T1, ctx("transparent", { sapling: C, ironwood: C })).spentTotalPublic, undefined);
  assert.equal(checkRecipient(ZS, ctx("sapling", { sapling: C })).spentTotalPublic, undefined);
  assert.equal(checkRecipient(ZU, { network: "main", height: H, funds: "sapling" }).spentTotalPublic, undefined);
});

test("a shielded payment into another pool marks the verdict crossingAmountPublic and says so; nothing else does", () => {
  const at = (funds: SendContext["funds"], height = H): SendContext => ({ network: "main", height, funds });
  for (const [address, c, from, to] of [
    [ZU, at("sapling"), "Sapling", "Ironwood"],
    [ZU, at("sapling", NU63 - 1), "Sapling", "Orchard"],
    [ZS, at("ironwood", NU8 - 1), "Ironwood", "Sapling"],
  ] as const) {
    const v = checkRecipient(address, c);
    assert.equal(v.verdict, "pay");
    assert.equal(v.crossingAmountPublic, true);
    assert.equal(v.spentTotalPublic, undefined, "only what crosses is public, not the total spent");
    assert.ok(v.message.includes(`It crosses from the ${from} pool to the ${to} pool, so the amount that crosses will be public.`), v.message);
    assert.match(v.rule, /ZIP 315/);
  }
  // same pool, a payment that is public anyway, transparent funds or a block reward, or no payment: not set
  for (const [address, c] of [
    [ZU, at("ironwood")], [ZS, at("sapling")], [T1, at("sapling")], [TEX, at("ironwood")], [ZU, at("transparent")], [ZU, at("coinbase")], [ZS, at("ironwood")],
  ] as const) {
    const v = checkRecipient(address, c);
    assert.equal(v.crossingAmountPublic, undefined, `${v.verdict} from ${c.funds}`);
    assert.doesNotMatch(v.message, /crosses/);
  }
});

test("from a closed pool into another one both flags are set, and the message says it once", () => {
  const v = checkRecipient(ZU, ctx("sapling", { sapling: C }));
  assert.equal(v.spentTotalPublic, true);
  assert.equal(v.crossingAmountPublic, true);
  assert.match(v.message, /the total of the Sapling notes spent will be public/);
  assert.doesNotMatch(v.message, /crosses/, "the amount that crosses is that total");
});
