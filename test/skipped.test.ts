import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRecipient, ACTIVATION } from "../src/guard.ts";
import { encodeUnified } from "../src/decode.ts";
import { unhex } from "../src/primitives.ts";

// Verdict.skipped: each receiver of a unified address passed over before the one the verdict is about, in preference
// order, with the reason. Receivers after it are never reached, so they are not listed. Absent when nothing was
// passed over (and for every address that isn't unified).
const PQ = unhex("01198acbcfdde71dd5f75de93181ae31f614872522646523a10cced7edfbb85f40");
const ORCHARD = unhex("d4714ee761d1ae823b6972152e20957fefa3f6e3129ea4dfb0a9e98703a63dab929589d6dc51c970f935b3");
const SAPLING = unhex("d8ef8293d26de832e7193f296ba1922d90f122c6135bc231eebd91efdb03b1a8606771cd4fd6480574d43e");
const P2PKH = unhex("7bb83570b8fae146e03c5331a020b1e0892f631d");
const o = { typecode: 3, data: ORCHARD };
const s = { typecode: 2, data: SAPLING };
const t = { typecode: 0, data: P2PKH };
const pq = { typecode: 4, data: PQ };
const NU8 = ACTIVATION.nu8.main;
const after = { network: "main" as const, height: NU8 + 100 };
const TSO = encodeUnified("u", "main", [t, s, o]);
const TS = encodeUnified("u", "main", [t, s]);

test("nothing is skipped when the most preferred receiver is paid", () => {
  const v = checkRecipient(TSO, { ...after, funds: "transparent" });
  assert.equal(v.receiver, "orchard");
  assert.equal(v.skipped, undefined);
});

test("since NU8, a Sapling receiver passed over for non-Sapling funds is funds_not_allowed", () => {
  const v = checkRecipient(TS, { ...after, funds: "transparent" });
  assert.equal(v.receiver, "p2pkh");
  assert.deepEqual(v.skipped, [{ receiver: "sapling", reason: "funds_not_allowed" }]);
});

test("since NU8, a block reward passes over the Sapling receiver as coinbase_not_allowed", () => {
  const v = checkRecipient(TS, { ...after, funds: "coinbase" });
  assert.equal(v.receiver, "p2pkh");
  assert.deepEqual(v.skipped, [{ receiver: "sapling", reason: "coinbase_not_allowed" }]);
});

test("a transparent-only sender passes over every shielded receiver as sender_cannot_build", () => {
  const v = checkRecipient(TSO, { ...after, funds: "transparent", sender: { shielded: false } });
  assert.equal(v.receiver, "p2pkh");
  assert.deepEqual(v.skipped, [{ receiver: "orchard", reason: "sender_cannot_build" }, { receiver: "sapling", reason: "sender_cannot_build" }]);
});

test("a frozen or closed pool is pool_frozen or pool_closed, and the next receiver is paid", () => {
  const frozen = checkRecipient(TSO, { ...after, funds: "sapling", freezeHeights: { ironwood: NU8 } });
  assert.equal(frozen.receiver, "sapling");
  assert.deepEqual(frozen.skipped, [{ receiver: "orchard", reason: "pool_frozen" }]);
  const closed = checkRecipient(TSO, { ...after, funds: "transparent", closedHeights: { ironwood: NU8 } });
  assert.equal(closed.receiver, "p2pkh");
  assert.deepEqual(closed.skipped, [{ receiver: "orchard", reason: "pool_closed" }, { receiver: "sapling", reason: "funds_not_allowed" }]);
});

test("a terminal verdict still lists what was passed over before it", () => {
  const v = checkRecipient(encodeUnified("u", "main", [s, o]), { ...after, funds: "transparent", freezeHeights: { ironwood: NU8 } });
  assert.equal(v.verdict, "cannot_pay_from_these_funds");
  assert.equal(v.receiver, "sapling");
  assert.deepEqual(v.skipped, [{ receiver: "orchard", reason: "pool_frozen" }]);
});

test("a post-quantum payment lists the Orchard receiver it passed over", () => {
  const OPQ = encodeUnified("tu", "main", [o, pq]);
  assert.equal(checkRecipient(OPQ, { ...after, funds: "transparent" }).skipped, undefined);
  const frozen = checkRecipient(OPQ, { ...after, funds: "transparent", freezeHeights: { ironwood: NU8 } });
  assert.equal(frozen.receiver, "pq");
  assert.deepEqual(frozen.skipped, [{ receiver: "orchard", reason: "pool_frozen" }]);
  const tOnly = checkRecipient(OPQ, { ...after, funds: "transparent", sender: { shielded: false } });
  assert.equal(tOnly.receiver, "pq");
  assert.deepEqual(tOnly.skipped, [{ receiver: "orchard", reason: "sender_cannot_build" }]);
});

test("addresses that aren't unified never carry skipped", () => {
  for (const a of ["t1V9mnyk5Z5cTNMCkLbaDwSskgJZucTLdgW", "tex10wur2u9clts5dcpu2vc6qg93uzyj7cca2xm732"]) {
    assert.equal(checkRecipient(a, { ...after, funds: "transparent" }).skipped, undefined);
  }
});

test("every committed vector with fallback: true names at least one skipped receiver", async () => {
  const { readFileSync } = await import("node:fs");
  const { cases } = JSON.parse(readFileSync(new URL("../vectors/payability.json", import.meta.url), "utf8")) as { cases: { name: string; address: string; context: Parameters<typeof checkRecipient>[1] }[] };
  let n = 0;
  for (const c of cases) {
    const v = checkRecipient(c.address, c.context);
    if (v.fallback) { n++; assert.ok(v.skipped && v.skipped.length > 0, c.name); }
  }
  assert.ok(n >= 20, `only ${n} fallback cases`);
});
