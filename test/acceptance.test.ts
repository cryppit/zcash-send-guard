import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkTxAcceptance, checkTxUpgrade, explainSendError } from "../src/upgrade.ts";
import { ACTIVATION } from "../src/guard.ts";

// Two real Mainnet transactions (test/fixtures/mainnet_tx.json): a v7 transaction built for NU8 and mined at 3,685,001,
// and a v5 transaction built for NU7 and mined at 3,679,804. Only their header fields are read.
const real = JSON.parse(readFileSync(new URL("./fixtures/mainnet_tx.json", import.meta.url), "utf8")) as {
  transactions: Array<{ txid: string; height: number; hex: string }>;
};
const V7_NU8 = real.transactions[0];
const V5_NU7 = real.transactions[1];

const LE = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const hex = (b: number[]) => Buffer.from(b).toString("hex");
// checkTxAcceptance needs a whole transaction (at least 64 bytes: any signed transaction has an input, over 40 bytes
// on its own), so the header-only examples are padded with zero bytes; only the header is read.
const pad = (h: string) => h.padEnd(128, "0");
// Header-only transactions, field order as ZIP 225 (v5), ZIP 229 (v6) and ZIP 248 (v7).
const v5 = (branch: number, expiry: number) => pad(hex([...LE(0x80000005), ...LE(0x26a7270a), ...LE(branch), ...LE(0), ...LE(expiry)]));
const v6 = (branch: number, expiry: number) => pad(hex([...LE(0x80000006), ...LE(0xd884b698), ...LE(branch), ...LE(0), ...LE(expiry)]));
const v7 = (branch: number, expiry: number, vgid = 0x8787a320) => pad(hex([...LE(0x80000007), ...LE(vgid), ...LE(branch), ...LE(expiry)]));
const v4 = pad(hex([...LE(0x80000004), ...LE(0x892f2085), 0, 0, 0, 0]));

const NU7 = 3_543_405;
const NU8 = ACTIVATION.nu8.main;
const NU8_ID = 0x42e13092;
const NU7_ID = 0x77190ad9;

test("a real v7 NU8 transaction passes the header checks at the height it was mined", () => {
  const r = checkTxAcceptance(V7_NU8.hex, { network: "main", height: V7_NU8.height });
  assert.equal(r.ok, true);
  assert.equal(r.version, 7);
  assert.equal(r.txUpgrade, "NU8");
  assert.equal(r.networkUpgrade, "NU8");
  assert.equal(r.expiryHeight, 3_685_121);
  assert.deepEqual(r.problems, []);
  assert.equal(r.message, null);
});

test("ok means the header checks passed, and the result lists what was not checked", () => {
  const r = checkTxAcceptance(V7_NU8.hex, { network: "main", height: V7_NU8.height });
  assert.ok(r.unchecked.some((u) => /signatures/.test(u)));
  assert.ok(r.unchecked.some((u) => /spends exist/.test(u)));
  assert.ok(r.unchecked.some((u) => /fee/.test(u)));
});

test("a real v5 transaction built for NU7 is refused after NU8: signed for the old upgrade", () => {
  const r = checkTxAcceptance(V5_NU7.hex, { network: "main", height: NU8 + 10 });
  assert.equal(r.ok, false);
  assert.equal(r.txUpgrade, "NU7");
  assert.deepEqual(r.problems.map((p) => p.code), ["wrong_upgrade", "expired"]);
  assert.match(r.problems[0].message, /built the transaction for NU7, but the network has been on NU8 since block 3,685,000/);
  assert.equal(r.message, r.problems[0].message);
});

test("the same real v5 NU7 transaction passes at the height it was mined", () => {
  assert.equal(checkTxAcceptance(V5_NU7.hex, { network: "main", height: V5_NU7.height }).ok, true);
});

test("v4 is refused from NU7 on (NU7 and NU8 accept only v5, v6 and v7)", () => {
  for (const height of [NU7, NU8, NU8 + 1000]) {
    const r = checkTxAcceptance(v4, { network: "main", height });
    assert.equal(r.ok, false, `height ${height}`);
    assert.equal(r.version, 4);
    assert.deepEqual(r.problems.map((p) => p.code), ["format_not_accepted"]);
    assert.match(r.problems[0].message, /old v4 format, which the network has refused since NU7 \(block 3,543,405\)/);
    assert.match(r.problems[0].message, /Your ZEC is safe/);
  }
});

test("v4 under NU6.3 is accepted by the version rule, but its upgrade can't be read, so the answer is null", () => {
  const r = checkTxAcceptance(v4, { network: "main", height: NU7 - 1 });
  assert.equal(r.ok, null);
  assert.deepEqual(r.problems, []);
  assert.match(r.message!, /does not carry a consensus branch ID/);
});

test("v7 before NU8 is refused: the format is not active yet", () => {
  const r = checkTxAcceptance(v7(NU8_ID, 0), { network: "main", height: NU8 - 1 });
  assert.equal(r.ok, false);
  assert.deepEqual(r.problems.map((p) => p.code), ["format_not_accepted", "wrong_upgrade"]);
  assert.match(r.problems[0].message, /v7 format, which the network accepts only from NU8 \(block 3,685,000\)/);
});

test("v5 and v6 built for NU8 pass under NU8", () => {
  assert.equal(checkTxAcceptance(v5(NU8_ID, 0), { network: "main", height: NU8 }).ok, true);
  assert.equal(checkTxAcceptance(v6(NU8_ID, 0), { network: "main", height: NU8 }).ok, true);
});

test("a wrong version group ID is refused", () => {
  const r = checkTxAcceptance(v7(NU8_ID, 0, 0x26a7270a), { network: "main", height: NU8 });
  assert.equal(r.ok, false);
  assert.deepEqual(r.problems.map((p) => p.code), ["wrong_version_group"]);
  assert.match(r.problems[0].message, /version group ID 0x26a7270a/);
});

test("expiry: refused once the next block is past the expiry height; 0 means no expiry", () => {
  const exp = NU8 + 100;
  assert.equal(checkTxAcceptance(v7(NU8_ID, exp), { network: "main", height: exp }).ok, true, "can still be mined in its expiry block");
  const late = checkTxAcceptance(v7(NU8_ID, exp), { network: "main", height: exp + 1 });
  assert.equal(late.ok, false);
  assert.deepEqual(late.problems.map((p) => p.code), ["expired"]);
  assert.match(late.problems[0].message, /expired at block 3,685,100/);
  assert.match(late.problems[0].message, /can never be mined/);
  const none = checkTxAcceptance(v7(NU8_ID, 0), { network: "main", height: NU8 + 10_000_000 });
  assert.equal(none.ok, true);
  assert.equal(none.expiryHeight, 0);
});

test("an expiry above 499,999,999 is refused", () => {
  const r = checkTxAcceptance(v7(NU8_ID, 500_000_000), { network: "main", height: NU8 });
  assert.equal(r.ok, false);
  assert.deepEqual(r.problems.map((p) => p.code), ["expiry_too_high"]);
});

test("Testnet: NU7 from 4,465,026 and NU8 from 4,726,000 (Zebra's Testnet heights)", () => {
  assert.equal(checkTxAcceptance(v7(NU8_ID, 0), { network: "test", height: ACTIVATION.nu8.test }).ok, true);
  assert.equal(checkTxAcceptance(v4, { network: "test", height: ACTIVATION.nu8.test }).ok, false);
  assert.equal(checkTxAcceptance(v5(NU7_ID, 0), { network: "test", height: 4_465_026 }).ok, true);
  const before = checkTxAcceptance(v5(NU7_ID, 0), { network: "test", height: 4_465_025 });
  assert.equal(before.networkUpgrade, "NU6.3");
  assert.deepEqual(before.problems.map((p) => p.code), ["wrong_upgrade"]);
  const r = checkTxAcceptance(v5(NU7_ID, 0), { network: "test", height: ACTIVATION.nu6_3.test - 1 });
  assert.equal(r.ok, null);
  assert.match(r.message!, /Can't tell which upgrade is in effect at block/);
});

test("too short or not hex is an error, not a verdict", () => {
  assert.throws(() => checkTxAcceptance("0500008000", { network: "main", height: NU8 }), /too short/);
  assert.throws(() => checkTxAcceptance("zz", { network: "main", height: NU8 }), /hex/);
  assert.throws(() => checkTxAcceptance(v7(NU8_ID, 0).slice(0, 28), { network: "main", height: NU8 }), /too short/);
});

test("a header with no body is cut off, not a transaction that passes", () => {
  const header = v5(NU8_ID, 0).slice(0, 40); // the 20 header bytes alone
  assert.throws(() => checkTxAcceptance(header, { network: "main", height: NU8 }), /too short to be a whole transaction/);
  assert.throws(() => checkTxAcceptance("04000080", { network: "main", height: 3_500_000 }), /too short to be a whole transaction/);
});

test("a pasted txid, or any header that isn't a Zcash format, is not a transaction", () => {
  assert.throws(() => checkTxAcceptance(V7_NU8.txid, { network: "main", height: NU8 }), /not a Zcash transaction/);
  const unflaggedV5 = pad(hex([...LE(0x00000005), ...LE(0x26a7270a), ...LE(NU8_ID), ...LE(0), ...LE(0)]));
  assert.throws(() => checkTxAcceptance(unflaggedV5, { network: "main", height: NU8 }), /not a Zcash transaction/);
  assert.throws(() => checkTxAcceptance(pad(hex([...LE(0x80000009), ...LE(0), ...LE(NU8_ID)])), { network: "main", height: NU8 }), /not a Zcash transaction/);
});

test("v3 (Overwinter) and v1/v2 (Sprout) are old formats, refused since Sapling and Overwinter, not 'since NU7'", () => {
  const v3 = checkTxAcceptance(pad(hex([...LE(0x80000003), ...LE(0x03c48270)])), { network: "main", height: NU8 });
  assert.deepEqual(v3.problems.map((p) => p.code), ["format_not_accepted"]);
  assert.match(v3.problems[0].message, /old v3 format, which the network has refused since Sapling/);
  const v1 = checkTxAcceptance(pad(hex([...LE(0x00000001)])), { network: "main", height: NU8 });
  assert.equal(v1.version, 1);
  assert.match(v1.problems[0].message, /old Sprout format \(v1\), which the network has refused since Overwinter/);
  for (const r of [v3, v1]) assert.doesNotMatch(r.problems[0].message, /since NU7/);
});

test("an unknown branch ID is refused without guessing that the app is outdated", () => {
  const r = checkTxAcceptance(v5(0xdeadbeef, 0), { network: "main", height: NU8 });
  assert.deepEqual(r.problems.map((p) => p.code), ["wrong_upgrade"]);
  assert.match(r.problems[0].message, /consensus branch ID 0xdeadbeef, which no network upgrade uses/);
  assert.doesNotMatch(r.problems[0].message, /needs an update/);
});

test("checkTxUpgrade now refuses v4 after NU7 instead of saying it can't tell", () => {
  const r = checkTxUpgrade(v4, { network: "main", height: NU8 });
  assert.equal(r.ok, false);
  assert.match(r.message!, /old v4 format/);
  assert.equal(checkTxUpgrade(v4, { network: "main", height: NU7 - 1 }).ok, null);
});

// Zebra's own error texts (zebra-consensus/src/error.rs and zebrad's mempool storage, Zebra at 8277a9f).
test("Zebra's 'version not supported' error for v4 becomes the outdated-app message", () => {
  const r = explainSendError({ error: "transaction version 4 not supported by the network upgrade Nu8" });
  assert.equal(r.code, "outdated_app");
  assert.match(r.message!, /old v4 format, which the network has refused since NU7/);
  assert.match(r.message!, /Your ZEC is safe/);
});

test("v7 refused by a node still on NU7 means the server is behind, not the app", () => {
  const r = explainSendError({ error: "transaction version 7 not supported by the network upgrade Nu7" });
  assert.equal(r.code, "node_behind");
  assert.equal(r.networkUpgrade, "NU7");
  assert.match(r.message!, /server this app sends through is behind: its node is still on NU7/);
  assert.match(r.message!, /accepted since NU8/);
  assert.match(r.message!, /Your ZEC is safe/);
});

test("Zebra's upgrade names are read with their dots: Nu6_3 is NU6.3", () => {
  const r = explainSendError({ error: "transaction version 6 not supported by the network upgrade Nu6_2" });
  assert.equal(r.code, "node_behind");
  assert.match(r.message!, /still on NU6.2 .* accepted since NU6.3/);
});

test("a format older than v4 is not said to be refused since NU7", () => {
  const r = explainSendError({ error: "transaction version 3 not supported by the network upgrade Nu8" });
  assert.equal(r.code, "outdated_app");
  assert.match(r.message!, /old v3 format, which the network no longer accepts \(the node is on NU8\)/);
  assert.doesNotMatch(r.message!, /since NU7/);
});

test("Zebra's block-level 'wrong consensus branch id' text is the same outdated-app cause", () => {
  assert.equal(explainSendError({ error: "transaction has wrong consensus branch id for block network upgrade" }).code, "outdated_app");
});

for (const raw of [
  "transaction must not be mined at a block Height(3685200) greater than its expiry Height(3685121), failing transaction Hash(\"…\")",
  "best chain tip has reached transaction expiry height",
]) {
  test(`expiry error becomes the expired message: ${raw.slice(0, 40)}…`, () => {
    const r = explainSendError({ error: raw });
    assert.equal(r.code, "expired");
    assert.match(r.message!, /expired before it was mined/);
    assert.match(r.message!, /was not sent/);
  });
}

test("Zebra's parse error for a branch ID it doesn't know: with a transaction for a known upgrade, the server is behind", () => {
  const raw = "transaction did not pass consensus validation: invalid consensus branch id";
  const r = explainSendError({ error: raw, txHex: V7_NU8.hex, network: "main", height: V7_NU8.height });
  assert.equal(r.code, "node_behind");
  assert.match(r.message!, /server's node doesn't know NU8, the upgrade this transaction was built for/);
  assert.equal(explainSendError({ error: raw }).code, "unknown", "without the transaction it is not guessed at");
  assert.equal(explainSendError({ error: raw, txHex: v5(0xdeadbeef, 0), network: "main", height: NU8 }).code, "unknown");
  assert.equal(explainSendError({ error: raw, txHex: V7_NU8.txid }).code, "unknown", "a txid pasted as the transaction doesn't throw");
});

test("Zebra's maximum-expiry error is a malformed transaction", () => {
  const r = explainSendError({ error: "expiry Height(500000000) must be less than the maximum Height(499999999) coinbase: false, block: Height(3700000), failing transaction: Hash(\"…\")" });
  assert.equal(r.code, "bad_transaction");
  assert.match(r.message!, /expiry height above the maximum/);
});
