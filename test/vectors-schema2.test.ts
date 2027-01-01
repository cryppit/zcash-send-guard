import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkRecipient, type SendContext } from "../src/guard.ts";
import { decodeRecipient } from "../src/decode.ts";
import { branchIdAt } from "../src/upgrade.ts";

// Schema 2 (docs/2027-01-01-vector-schema-v2.md): next to expect, like the existing flags, so that comparing expect as a
// whole keeps working for schema-1 readers. receivers: the kinds the address holds, in ZIP 316 preference order;
// branchId: the consensus branch ID at context.height (null without a height); memo: whether the chosen receiver
// carries a memo (null when nothing is paid); skipped: receivers passed over before the verdict's one, with reasons.
const file = JSON.parse(readFileSync(new URL("../vectors/payability.json", import.meta.url), "utf8"));
interface Case { name: string; address: string; context: SendContext; expect: Record<string, unknown>; receivers: string[]; branchId: number | null; memo: boolean | null; skipped: { receiver: string; reason: string }[] }
const cases = file.cases as Case[];
const ORDER = ["orchard", "pq", "sapling", "p2pkh", "p2sh"] as const;

test("the file says it is schema 2", () => {
  assert.equal(file.schemaVersion, 2);
});

test("every case carries receivers, branchId, memo and skipped next to expect, and none inside expect", () => {
  for (const c of cases) {
    for (const k of ["receivers", "branchId", "memo", "skipped"]) {
      assert.ok(k in c, `${c.name}: no ${k}`);
      assert.ok(!(k in c.expect), `${c.name}: ${k} inside expect`);
    }
    assert.ok(!("branchId" in c.context), `${c.name}: branchId inside context`);
  }
});

test("receivers and branchId follow from the address and the height", () => {
  for (const c of cases) {
    const d = decodeRecipient(c.address);
    const want = !d.ok ? [] : d.kind === "unified" ? ORDER.filter((k) => (d.receivers as Record<string, unknown>)[k] !== undefined) : [d.kind];
    assert.deepEqual(c.receivers, want, c.name);
    assert.equal(c.branchId, c.context.height === undefined ? null : branchIdAt(c.context.network, c.context.height), c.name);
  }
});

test("memo and skipped match the implementation", () => {
  let withSkips = 0;
  for (const c of cases) {
    const v = checkRecipient(c.address, c.context);
    assert.equal(c.memo, v.memo ?? null, c.name);
    assert.deepEqual(c.skipped, v.skipped ?? [], c.name);
    if (c.skipped.length) withSkips++;
  }
  assert.ok(withSkips >= 20, `only ${withSkips} cases with a skipped receiver`);
});

test("every skip reason appears in the file at least once", () => {
  const seen = new Set(cases.flatMap((c) => c.skipped.map((s) => s.reason)));
  assert.deepEqual([...seen].sort(), ["coinbase_not_allowed", "funds_not_allowed", "pool_closed", "pool_frozen", "sender_cannot_build"]);
});

test("branchIdAt follows librustzcash's schedule one block before, at and after each upgrade from NU5", () => {
  // zcash_protocol consensus.rs (librustzcash main, last change 345414f9456f).
  const main: [number, number][] = [[1_687_104, 0xc2d6d0b4], [2_726_400, 0xc8e71055], [3_146_400, 0x4dec4df0], [3_364_600, 0x5437f330], [3_428_143, 0x37a5165b], [3_543_405, 0x77190ad9], [3_685_000, 0x42e13092]];
  const testnet: [number, number][] = [[1_842_420, 0xc2d6d0b4], [2_976_000, 0xc8e71055], [3_536_500, 0x4dec4df0], [4_052_000, 0x5437f330], [4_134_000, 0x37a5165b], [4_465_026, 0x77190ad9], [4_726_000, 0x42e13092]];
  for (const [net, list] of [["main", main], ["test", testnet]] as const) {
    list.forEach(([h, id], i) => {
      assert.equal(branchIdAt(net, h), id, `${net} ${h}`);
      assert.equal(branchIdAt(net, h + 1), id, `${net} ${h + 1}`);
      assert.equal(branchIdAt(net, h - 1), i === 0 ? null : list[i - 1]![1], `${net} ${h - 1}`);
    });
  }
});

test("payment-link cases: a ZIP 321 request with a memo, and memoLost as checkPaymentRequest decides it", async () => {
  const { checkPaymentRequest } = await import("../src/zip321.ts");
  const links = cases.filter((c) => "request" in c) as (Case & { request: string; memoLost: boolean })[];
  assert.ok(links.length >= 12, `only ${links.length} link cases`);
  for (const c of links) {
    assert.ok(c.request.startsWith(`zcash:${c.address}?`) && /[?&]memo=/.test(c.request), c.name);
    const r = checkPaymentRequest(c.request, c.context);
    assert.equal(r.request.ok, true, c.name);
    assert.equal(r.payments.length, 1, c.name);
    assert.equal(c.memoLost, r.payments[0]!.memoLost, c.name);
    assert.ok(!("memoLost" in c.expect), c.name);
  }
  assert.ok(links.some((c) => c.memoLost) && links.some((c) => !c.memoLost), "both outcomes");
  // A memo is lost exactly when something is paid and the chosen receiver can't carry one.
  for (const c of links) assert.equal(c.memoLost, c.memo === false, c.name);
});
