import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRecipient, whoCanPay, ACTIVATION } from "../src/guard.ts";
import { encodeUnified } from "../src/decode.ts";
import { base58CheckEncode, bech32Encode, f4jumble, unhex } from "../src/primitives.ts";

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
const after = { network: "main" as const, height: NU8 + 100 };
const T1 = "t1V9mnyk5Z5cTNMCkLbaDwSskgJZucTLdgW";
const TEX = "tex10wur2u9clts5dcpu2vc6qg93uzyj7cca2xm732";
const ZS = bech32Encode("zs", SAPLING, "bech32");

test("activation heights match ZIPs 252, 258 and 280", () => {
  assert.deepEqual(ACTIVATION.nu5, { main: 1_687_104, test: 1_842_420 });
  assert.deepEqual(ACTIVATION.nu8, { main: 3_685_000, test: 4_726_000 });
  assert.deepEqual(ACTIVATION.nu6_3, { main: 3_428_143, test: 4_134_000 });
});

test("an Orchard receiver is paid into Ironwood after NU6.3, into Orchard before", () => {
  const ua = encodeUnified("zu", "main", [o]);
  assert.deepEqual(pick(checkRecipient(ua, { ...after, funds: "ironwood" })), { verdict: "pay", lands: "ironwood", receiver: "orchard", public: false, memo: true });
  assert.equal(checkRecipient(ua, { network: "main", height: NU63 - 1, funds: "sapling" }).lands, "orchard");
  assert.equal(checkRecipient(ua, { network: "main", height: NU63, funds: "sapling" }).lands, "ironwood");
});

test("old UA with Sapling + P2PKH after NU8, from Ironwood funds: ZIP 316 skips the Sapling receiver ZIP 219 forbids and pays transparent", () => {
  const ua = encodeUnified("u", "main", [t, s]);
  const v = checkRecipient(ua, { ...after, funds: "ironwood" });
  assert.deepEqual(pick(v), { verdict: "pay_public", lands: "transparent", receiver: "p2pkh", public: true, memo: false });
  assert.equal(v.fallback, true);
  assert.match(v.rule, /ZIP 219, ZIP 316$/);
  assert.doesNotMatch(v.rule, /draft|proposed/);
  assert.match(v.message, /Sapling receiver can't be paid from shielded \(Ironwood\) funds/);
  assert.match(v.message, /public/);
});

test("old UA with Sapling + P2PKH: allowPublicFallback no longer changes anything (deprecated)", () => {
  const ua = encodeUnified("u", "main", [t, s]);
  for (const funds of ["transparent", "sapling", "ironwood"] as const) {
    for (const height of [NU8 - 1, NU8, NU8 + 100]) {
      const plain = checkRecipient(ua, { network: "main", height, funds });
      assert.deepEqual(checkRecipient(ua, { network: "main", height, funds, sender: { allowPublicFallback: true } }), plain);
      assert.deepEqual(checkRecipient(ua, { network: "main", height, funds, sender: { allowPublicFallback: false } }), plain);
    }
  }
});

test("old UA with Sapling + P2SH after NU8, from transparent funds: pays the P2SH receiver", () => {
  const ua = encodeUnified("u", "main", [{ typecode: 1, data: P2PKH }, s]);
  const v = checkRecipient(ua, { ...after, funds: "transparent" });
  assert.deepEqual(pick(v), { verdict: "pay_public", lands: "transparent", receiver: "p2sh", public: true, memo: false });
  assert.equal(v.fallback, true);
});

test("old UA with Sapling + P2PKH: from Sapling funds, or before NU8, it lands in Sapling", () => {
  const ua = encodeUnified("u", "main", [t, s]);
  assert.equal(checkRecipient(ua, { ...after, funds: "sapling" }).lands, "sapling");
  const before = checkRecipient(ua, { network: "main", height: NU8 - 1, funds: "ironwood" });
  assert.equal(before.lands, "sapling");
  assert.equal(before.fallback ?? false, false);
});

test("Sapling-only UA after NU8 from Ironwood funds can't be paid from these funds", () => {
  const v = checkRecipient(encodeUnified("u", "main", [s]), { ...after, funds: "ironwood" });
  assert.equal(v.verdict, "cannot_pay_from_these_funds");
  assert.match(v.rule, /ZIP 219/);
});

test("UA with all three receivers pays Orchard/Ironwood whatever the funds", () => {
  const ua = encodeUnified("u", "main", [t, s, o]);
  for (const funds of ["transparent", "sapling", "ironwood"] as const) {
    const v = checkRecipient(ua, { ...after, funds });
    assert.equal(v.verdict, "pay");
    assert.equal(v.lands, "ironwood");
    assert.equal(v.fallback ?? false, false);
  }
});

test("a transparent-only sender (shielded: false) pays a UA's transparent receiver, as ZIP 316 allows", () => {
  const v = checkRecipient(encodeUnified("u", "main", [t, s, o]), { ...after, funds: "transparent", sender: { shielded: false } });
  assert.deepEqual(pick(v), { verdict: "pay_public", lands: "transparent", receiver: "p2pkh", public: true, memo: false });
  assert.equal(v.fallback, true);
  assert.match(v.rule, /ZIP 316/);
  assert.doesNotMatch(v.rule, /proposed/);
  const none = checkRecipient(encodeUnified("zu", "main", [o]), { ...after, funds: "transparent", sender: { shielded: false } });
  assert.equal(none.verdict, "wallet_cannot_pay");
  assert.equal(checkRecipient(ZS, { ...after, funds: "sapling", sender: { shielded: false } }).verdict, "wallet_cannot_pay");
});

test("zs1 after NU8: payable only from Sapling funds", () => {
  assert.equal(checkRecipient(ZS, { ...after, funds: "ironwood" }).verdict, "cannot_pay_from_these_funds");
  assert.equal(checkRecipient(ZS, { ...after, funds: "transparent" }).verdict, "cannot_pay_from_these_funds");
  assert.deepEqual(pick(checkRecipient(ZS, { ...after, funds: "sapling" })), { verdict: "pay", lands: "sapling", receiver: "sapling", public: false, memo: true });
  assert.equal(checkRecipient(ZS, { network: "main", height: NU8 - 1, funds: "ironwood" }).verdict, "pay");
});

test("TEX: direct from transparent funds, two steps from shielded funds (ZIP 320)", () => {
  assert.deepEqual(pick(checkRecipient(TEX, { ...after, funds: "transparent" })), { verdict: "pay_public", lands: "transparent", receiver: "tex", public: true, memo: false });
  assert.equal(checkRecipient(TEX, { ...after, funds: "ironwood" }).verdict, "pay_two_steps");
  assert.equal(checkRecipient(TEX, { ...after, funds: "sapling" }).verdict, "pay_two_steps");
  const no = checkRecipient(TEX, { ...after, funds: "transparent", sender: { tex: false } });
  assert.equal(no.verdict, "wallet_cannot_pay");
  assert.doesNotMatch(no.message, /invalid/i);
});

test("post-quantum tu address (ZIP 273)", () => {
  const only = encodeUnified("tu", "main", [pq]);
  assert.deepEqual(pick(checkRecipient(only, { ...after, funds: "ironwood" })), { verdict: "pay_public", lands: "pq", receiver: "pq", public: true, memo: false });
  assert.equal(checkRecipient(only, { ...after, funds: "ironwood", sender: { pq: false } }).verdict, "wallet_cannot_pay");
  assert.equal(checkRecipient(only, { network: "main", height: NU8 - 1, funds: "ironwood" }).verdict, "not_yet_payable");
  const scheme2 = encodeUnified("tu", "main", [{ typecode: 4, data: Uint8Array.from([2, ...PQ.subarray(1)]) }]);
  assert.equal(checkRecipient(scheme2, { ...after, funds: "ironwood" }).verdict, "not_yet_payable");
  const both = encodeUnified("tu", "main", [o, pq]);
  assert.equal(checkRecipient(both, { ...after, funds: "transparent" }).lands, "ironwood");
  assert.equal(checkRecipient(both, { ...after, funds: "transparent", sender: { pq: false } }).lands, "ironwood");
});

test("a sender without ZIP 316 Revision 2 can't read zu/tu addresses", () => {
  const v = checkRecipient(encodeUnified("zu", "main", [o]), { ...after, funds: "ironwood", sender: { revision2: false } });
  assert.equal(v.verdict, "wallet_cannot_pay");
});

test("address expiry: the transaction's own expiry height must not pass the address's (ZIP 316 Revision 2)", () => {
  // zcash-test-vectors unified_address_r2: Orchard receiver with expiry height 2296784.
  const ua = "zu1jn75qa00cea69xtz3ncl6d4lvxqzzyxq500km3jd4g3gupc5s5hf00gxf9truqgf7n32vhwy0qg3qevvcdgk2e0my9fn269hcjvzsf2umpwq8ew2d2";
  const E = 2_296_784;
  // default expiry delta 120 (ZIP 203 as changed by ZIP 218): nExpiryHeight = h + 120 must be <= E
  assert.equal(checkRecipient(ua, { network: "main", height: E - 120, funds: "sapling" }).verdict, "pay");
  const soon = checkRecipient(ua, { network: "main", height: E - 119, funds: "sapling" });
  assert.equal(soon.verdict, "expired");
  assert.equal(checkRecipient(ua, { network: "main", height: E - 40, funds: "sapling", expiryDelta: 40 }).verdict, "pay");
  const gone = checkRecipient(ua, { network: "main", height: E + 2, funds: "sapling" });
  assert.equal(gone.verdict, "expired");
  assert.match(gone.message, /new address/i);
  // without a height, the expiry height can't be checked, so the address must not be paid (fail closed)
  const unk = checkRecipient(ua, { network: "main", funds: "ironwood" });
  assert.equal(unk.verdict, "cannot_verify_expiry");
  assert.equal(unk.expiryHeight, E);
  assert.equal(unk.lands, undefined);
  assert.match(unk.message, /height/i);
  assert.doesNotMatch(unk.message, /too old|update/i);
  assert.equal("expiryUnchecked" in unk, false);
  const timed = encodeUnified("zu", "main", [o, { typecode: 0xe1, data: le64(1_800_000_000n) }]);
  assert.equal(checkRecipient(timed, { ...after, time: 1_799_999_999, funds: "ironwood" }).verdict, "pay");
  assert.equal(checkRecipient(timed, { ...after, time: 1_800_000_001, funds: "ironwood" }).verdict, "expired");
  // without the current time, the expiry time can't be checked, so the address must not be paid (fail closed)
  const untimed = checkRecipient(timed, { ...after, funds: "ironwood" });
  assert.equal(untimed.verdict, "cannot_verify_expiry");
  assert.equal(untimed.expiryTime, 1_800_000_000);
  assert.equal(untimed.lands, undefined);
  assert.match(untimed.message, /current time/i);
  assert.doesNotMatch(untimed.message, /too old|update/i);
  assert.equal("expiryUnchecked" in untimed, false);
  assert.equal(whoCanPay(timed, after).transparent?.verdict, "cannot_verify_expiry");
});

test("expiry delta: a whole number of blocks, 0 allowed (expiry is still set), negative or fractional rejected", () => {
  const ua = "zu1jn75qa00cea69xtz3ncl6d4lvxqzzyxq500km3jd4g3gupc5s5hf00gxf9truqgf7n32vhwy0qg3qevvcdgk2e0my9fn269hcjvzsf2umpwq8ew2d2";
  const E = 2_296_784;
  // delta 0 gives nExpiryHeight = h, which is not 0, so expiry is not disabled (ZIP 203): payable while h <= E
  assert.equal(checkRecipient(ua, { network: "main", height: E, funds: "sapling", expiryDelta: 0 }).verdict, "pay");
  assert.equal(checkRecipient(ua, { network: "main", height: E + 1, funds: "sapling", expiryDelta: 0 }).verdict, "expired");
  assert.throws(() => checkRecipient(ua, { network: "main", height: E - 200, funds: "sapling", expiryDelta: -1 }), RangeError);
  assert.throws(() => checkRecipient(ua, { network: "main", height: E - 200, funds: "sapling", expiryDelta: 1.5 }), RangeError);
  assert.throws(() => checkRecipient(ZS, { network: "main", height: NU8 + 1, funds: "ironwood", expiryDelta: -40 }), RangeError);
});

test("a Sender that can't read Revision 2 stops there, before any MUST-understand item (step 7 order)", () => {
  const mu = encodeUnified("zu", "main", [o, { typecode: 0xe7, data: unhex("00") }]);
  assert.equal(checkRecipient(mu, { ...after, funds: "ironwood", sender: { revision2: false } }).verdict, "wallet_cannot_pay");
  assert.equal(checkRecipient(mu, { ...after, funds: "ironwood" }).verdict, "unsupported_address");
});

test("wrong network, regtest, Sprout, unknown MUST-understand metadata, invalid", () => {
  assert.equal(checkRecipient(encodeUnified("zu", "test", [o]), { ...after, funds: "ironwood" }).verdict, "wrong_network");
  assert.equal(checkRecipient(T1, { network: "test", funds: "transparent" }).verdict, "wrong_network");
  assert.equal(checkRecipient(encodeUnifiedRegtest(), { ...after, funds: "ironwood" }).verdict, "wrong_network");
  const sprout = base58CheckEncode(Uint8Array.from([0x16, 0x9a, ...new Uint8Array(64)]));
  const sp = checkRecipient(sprout, { ...after, funds: "ironwood" });
  assert.equal(sp.verdict, "cannot_pay_from_these_funds");
  assert.match(sp.rule, /ZIP 211/);
  const mu = encodeUnified("zu", "main", [o, { typecode: 0xe7, data: unhex("00") }]);
  assert.equal(checkRecipient(mu, { ...after, funds: "ironwood" }).verdict, "unsupported_address");
  assert.equal(checkRecipient("hello", { ...after, funds: "ironwood" }).verdict, "invalid");
  assert.equal(checkRecipient(T1.slice(0, -1) + "X", { ...after, funds: "ironwood" }).verdict, "invalid");
});

test("transparent addresses land public from any funds", () => {
  for (const funds of ["transparent", "sapling", "ironwood"] as const) {
    assert.deepEqual(pick(checkRecipient(T1, { ...after, funds })), { verdict: "pay_public", lands: "transparent", receiver: "p2pkh", public: true, memo: false });
  }
});

test("Ironwood funds before NU6.3 are an impossible context and throw", () => {
  assert.throws(() => checkRecipient(T1, { network: "main", height: NU63 - 1, funds: "ironwood" }), RangeError);
  assert.equal(checkRecipient(T1, { network: "main", height: NU63, funds: "ironwood" }).verdict, "pay_public");
});

test("heights before NU5 are out of scope and throw", () => {
  assert.throws(() => checkRecipient(T1, { network: "main", height: ACTIVATION.nu5.main - 1, funds: "transparent" }), RangeError);
});

test("a receiver key that isn't a valid point makes the address invalid", () => {
  const badSapling = SAPLING.slice();
  badSapling.set(new Uint8Array(32), 11); // pk_d = all zeros: not a canonical subgroup point
  assert.equal(checkRecipient(encodeUnified("u", "main", [t, { typecode: 2, data: badSapling }]), { ...after, funds: "sapling" }).verdict, "invalid");
  assert.equal(checkRecipient(bech32Encode("zs", badSapling, "bech32"), { ...after, funds: "sapling" }).verdict, "invalid");
  const badOrchard = ORCHARD.slice();
  badOrchard.set(new Uint8Array(32), 11); // the identity
  assert.equal(checkRecipient(encodeUnified("zu", "main", [{ typecode: 3, data: badOrchard }]), { ...after, funds: "ironwood" }).verdict, "invalid");
});

test("with no height given, the latest rules apply", () => {
  assert.equal(checkRecipient(ZS, { network: "main", funds: "ironwood" }).verdict, "cannot_pay_from_these_funds");
});

test("whoCanPay gives a verdict per funding pool", () => {
  const w = whoCanPay(ZS, after);
  assert.deepEqual(Object.fromEntries(Object.entries(w).map(([k, v]) => [k, v.verdict])), {
    transparent: "cannot_pay_from_these_funds",
    sapling: "pay",
    ironwood: "cannot_pay_from_these_funds",
  });
});

test("every verdict carries a ZIP rule and a plain message", () => {
  for (const a of [T1, TEX, ZS, "nope", encodeUnified("u", "main", [t, s])]) {
    for (const funds of ["transparent", "sapling", "ironwood"] as const) {
      const v = checkRecipient(a, { ...after, funds });
      assert.ok(v.rule.length > 0 && v.message.length > 0, `${a} ${funds}`);
    }
  }
});

function encodeUnifiedRegtest(): string {
  const pad = new Uint8Array(16);
  pad.set(new TextEncoder().encode("zuregtest"));
  return bech32Encode("zuregtest", f4jumble(Uint8Array.from([3, 43, ...ORCHARD, ...pad])), "bech32m");
}

function pick(v: ReturnType<typeof checkRecipient>): unknown {
  return { verdict: v.verdict, lands: v.lands, receiver: v.receiver, public: v.public, memo: v.memo };
}

function le64(n: bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
}

test("upgrade boundary: a P2PKH + Sapling UA paid from Ironwood goes public exactly at the NU8 block", () => {
  const ua = encodeUnified("u", "main", [t, s]);
  const at = (height: number, sender = {}) => checkRecipient(ua, { network: "main", height, funds: "ironwood", sender });
  assert.equal(at(NU8 - 1).verdict, "pay");
  assert.equal(at(NU8 - 1).lands, "sapling");
  // NU8 is where a shielded payment becomes a public one (ZIP 219 + ZIP 316)
  assert.deepEqual([at(NU8).verdict, at(NU8).lands], ["pay_public", "transparent"]);
  assert.deepEqual([at(NU8 + 1).verdict, at(NU8 + 1).lands], ["pay_public", "transparent"]);
});

test("recheckAt: the next payment height at which the verdict could change (a hint, never a reason to skip a re-check)", () => {
  assert.equal(checkRecipient(ZS, { network: "main", height: NU8 - 10, funds: "ironwood" }).recheckAt, NU8);
  assert.equal(checkRecipient(ZS, { network: "main", height: NU63 - 5, funds: "sapling" }).recheckAt, NU63);
  assert.equal(checkRecipient(ZS, { network: "main", height: NU8 - 1, funds: "sapling" }).recheckAt, NU8);
  // no change scheduled in these rules after NU8, and none known without a height
  assert.equal(checkRecipient(ZS, { network: "main", height: NU8 + 100, funds: "sapling" }).recheckAt, undefined);
  assert.equal(checkRecipient(ZS, { network: "main", funds: "sapling" }).recheckAt, undefined);
  // an address expiry height comes first when it is nearer: the first h with h + 120 > E_h
  const ua = "zu1jn75qa00cea69xtz3ncl6d4lvxqzzyxq500km3jd4g3gupc5s5hf00gxf9truqgf7n32vhwy0qg3qevvcdgk2e0my9fn269hcjvzsf2umpwq8ew2d2";
  const E = 2_296_784;
  assert.equal(checkRecipient(ua, { network: "main", height: E - 200, funds: "sapling" }).recheckAt, E - 120 + 1);
  assert.equal(checkRecipient(ua, { network: "main", height: E - 200, funds: "sapling", expiryDelta: 40 }).recheckAt, E - 40 + 1);
  // verdicts that can't change with height carry none
  assert.equal(checkRecipient(ua, { network: "main", height: E + 2, funds: "sapling" }).recheckAt, undefined);
  assert.equal(checkRecipient("t1notanaddress", { network: "main", height: NU8 - 10, funds: "sapling" }).recheckAt, undefined);
  // Testnet heights are used on Testnet
  const zsTest = bech32Encode("ztestsapling", SAPLING, "bech32");
  assert.equal(checkRecipient(zsTest, { network: "test", height: ACTIVATION.nu8.test - 3, funds: "ironwood" }).recheckAt, ACTIVATION.nu8.test);
});
