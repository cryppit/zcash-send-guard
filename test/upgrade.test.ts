import { test } from "node:test";
import assert from "node:assert/strict";
import { explainSendError, checkTxUpgrade, upgradeAt, BRANCH_IDS } from "../src/upgrade.ts";
import { ACTIVATION } from "../src/guard.ts";

// A raw transaction only needs its first 12 bytes here: header (fOverwintered | version), version group ID, consensus
// branch ID. These are the real v5 header and version group ID; the branch ID is the one under test.
const LE = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const v5Tx = (branch: number) => Buffer.from([...LE(0x80000005), ...LE(0x26a7270a), ...LE(branch), 0, 0, 0, 0]).toString("hex");
const v4Tx = Buffer.from([...LE(0x80000004), ...LE(0x892f2085), 0, 0, 0, 0]).toString("hex");

const NU8 = ACTIVATION.nu8.main;
const ZKOOL = "incorrect consensus branch id";
const ZONP = "transaction did not pass consensus validation: transaction uses an incorrect consensus branch id";

test("the branch IDs are zcash_protocol's, by upgrade name", () => {
  assert.equal(BRANCH_IDS.get(0x42e13092), "NU8");
  assert.equal(BRANCH_IDS.get(0x77190ad9), "NU7");
  assert.equal(BRANCH_IDS.get(0x37a5165b), "NU6.3");
  assert.equal(BRANCH_IDS.get(0x5437f330), "NU6.2");
  assert.equal(BRANCH_IDS.get(0xc2d6d0b4), "NU5");
});

test("upgradeAt: Mainnet NU6.3, NU7 and NU8 by height; unknown below NU6.3", () => {
  assert.equal(upgradeAt("main", NU8)?.name, "NU8");
  assert.equal(upgradeAt("main", NU8 - 1)?.name, "NU7");
  assert.equal(upgradeAt("main", 3_543_405)?.name, "NU7");
  assert.equal(upgradeAt("main", 3_543_404)?.name, "NU6.3");
  assert.equal(upgradeAt("main", 3_428_142), null);
  assert.equal(upgradeAt("test", ACTIVATION.nu8.test)?.name, "NU8");
  assert.equal(upgradeAt("test", ACTIVATION.nu8.test - 1)?.name, "NU7");
  assert.equal(upgradeAt("test", 4_465_026)?.name, "NU7");
  assert.equal(upgradeAt("test", 4_465_025)?.name, "NU6.3");
  assert.equal(upgradeAt("test", ACTIVATION.nu6_3.test - 1), null);
});

for (const [name, raw] of [["Zkool's error", ZKOOL], ["Zebra's error, as Zonp showed it", ZONP]] as const) {
  test(`${name} becomes the plain "needs an update" message`, () => {
    const r = explainSendError({ error: raw });
    assert.equal(r.code, "outdated_app");
    assert.match(r.message!, /needs an update before it can send/);
    assert.match(r.message!, /Your ZEC is safe/);
    assert.equal(r.appUpgrade, undefined);
  });
}

test("matching ignores case and surrounding text", () => {
  assert.equal(explainSendError({ error: `RPC error -26: Transaction Uses An INCORRECT CONSENSUS BRANCH ID (code 18)` }).code, "outdated_app");
});

test("with the transaction and the height, it says which upgrade the app is behind", () => {
  const r = explainSendError({ error: ZONP, txHex: v5Tx(0x77190ad9), network: "main", height: NU8 + 500 });
  assert.equal(r.code, "outdated_app");
  assert.equal(r.appUpgrade, "NU7");
  assert.equal(r.networkUpgrade, "NU8");
  assert.match(r.message!, /built the transaction for NU7/);
  assert.match(r.message!, /on NU8 since block 3,685,000/);
});

test("a transaction built for the network's current upgrade, refused for its branch ID: the server's node is behind", () => {
  // A node still on an older upgrade (stuck, or on a chain that stopped there) refuses a correct NU8 transaction with
  // the same text an outdated app gets. With the transaction and the height, the app is shown to be right.
  const r = explainSendError({ error: ZONP, txHex: v5Tx(0x42e13092), network: "main", height: NU8 + 500 });
  assert.equal(r.code, "node_behind");
  assert.equal(r.appUpgrade, "NU8");
  assert.equal(r.networkUpgrade, "NU8");
  assert.match(r.message!, /built for NU8, the upgrade the network is on/);
  assert.match(r.message!, /Your ZEC is safe/);
  assert.match(r.message!, /Try another server/);
  assert.doesNotMatch(r.message!, /needs an update/);
});

test("Zaino's wrapped INTERNAL message for an NU8 transaction on a chain stopped at NU6.3 (lwp-conformance, 31 Dec 2026)", () => {
  // The send.expired case of the local-network run: Zaino 0.10.2 in front of a Zebra chain that stops at NU6.3.
  const zaino = 'InternalServerError: error receiving data from backing node: critical error in backing block source: validator rejected the query: rejected by validator: failed to validate tx: WtxId("private"), error: transaction did not pass consensus validation: transaction uses an incorrect consensus branch id';
  const tx = "050000800a27a7269230e142000000000100000001abababababababababababababababababababababababababababababababab0000000000ffffffff0110270000000000001976a914111111111111111111111111111111111111111188ac000000";
  assert.equal(explainSendError({ error: zaino, txHex: tx, network: "main", height: NU8 + 500 }).code, "node_behind");
  assert.equal(explainSendError({ error: zaino }).code, "outdated_app", "without the transaction it can't tell, and keeps the common case");
});

test("an error it doesn't know is not guessed at", () => {
  const r = explainSendError({ error: "bad-txns-inputs-missingorspent" });
  assert.equal(r.code, "unknown");
  assert.equal(r.message, null);
});

test("checkTxUpgrade: before sending, the transaction's upgrade must be the network's", () => {
  assert.deepEqual(checkTxUpgrade(v5Tx(0x42e13092), { network: "main", height: NU8 }).ok, true);
  const behind = checkTxUpgrade(v5Tx(0x77190ad9), { network: "main", height: NU8 + 1 });
  assert.equal(behind.ok, false);
  assert.equal(behind.txUpgrade, "NU7");
  assert.equal(behind.networkUpgrade, "NU8");
  assert.match(behind.message!, /needs an update before it can send/);
  const ahead = checkTxUpgrade(v5Tx(0x42e13092), { network: "main", height: NU8 - 1 });
  assert.equal(ahead.ok, false);
  assert.match(ahead.message!, /built for NU8, which activates at block 3,685,000/);
});

test("checkTxUpgrade can't tell from a v4 transaction under NU6.3 or an unknown height, and says so", () => {
  const v4 = checkTxUpgrade(v4Tx, { network: "main", height: 3_543_404 });
  assert.equal(v4.ok, null);
  assert.match(v4.message!, /does not carry a consensus branch ID/);
  const unknownHeight = checkTxUpgrade(v5Tx(0x37a5165b), { network: "main", height: 3_000_000 });
  assert.equal(unknownHeight.ok, null);
});

test("an unknown branch ID is named by its hex", () => {
  const r = checkTxUpgrade(v5Tx(0x12345678), { network: "main", height: NU8 });
  assert.equal(r.ok, false);
  assert.equal(r.txUpgrade, "unknown branch ID 0x12345678");
});

test("malformed transaction hex is rejected, not misread", () => {
  assert.throws(() => checkTxUpgrade("0500", { network: "main", height: NU8 }), /transaction/);
  assert.throws(() => checkTxUpgrade("zz", { network: "main", height: NU8 }), /hex/);
});
