import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkRecipient, type SendContext } from "../src/guard.ts";

interface Case {
  name: string;
  address: string;
  context: SendContext;
  expect: { verdict: string; lands: string | null; receiver: string | null; public: boolean | null; fallback: boolean | null; recheckAt: number | null };
  spentTotalPublic?: true;
  crossingAmountPublic?: true;
}
const { cases } = JSON.parse(readFileSync(new URL("../vectors/payability.json", import.meta.url), "utf8")) as { cases: Case[] };

test("every committed payability vector matches the implementation", () => {
  assert.ok(cases.length >= 90);
  for (const c of cases) {
    const v = checkRecipient(c.address, c.context);
    assert.deepEqual(
      { verdict: v.verdict, lands: v.lands ?? null, receiver: v.receiver ?? null, public: v.public ?? null, fallback: v.fallback ?? null, recheckAt: v.recheckAt ?? null },
      c.expect,
      c.name,
    );
    assert.deepEqual([v.spentTotalPublic, v.crossingAmountPublic], [c.spentTotalPublic, c.crossingAmountPublic], c.name);
  }
});

test("the flags next to expect follow from the context and the landing pool, and an absent flag means false", () => {
  let total = 0, crossing = 0, both = 0;
  for (const c of cases) {
    const { funds, height, closedHeights } = c.context;
    const shielded = funds === "sapling" || funds === "ironwood";
    const closedAt = shielded ? closedHeights?.[funds] : undefined;
    const spent = closedAt !== undefined && (height === undefined || height >= closedAt) && ["pay", "pay_public", "pay_two_steps"].includes(c.expect.verdict);
    const crosses = shielded && ["sapling", "orchard", "ironwood"].includes(c.expect.lands ?? "") && c.expect.lands !== funds;
    assert.equal(c.spentTotalPublic, spent ? true : undefined, c.name);
    assert.equal(c.crossingAmountPublic, crosses ? true : undefined, c.name);
    assert.ok(!("spentTotalPublic" in c.expect) && !("crossingAmountPublic" in c.expect), "kept out of expect");
    if (spent) total++;
    if (crosses) crossing++;
    if (spent && crosses) both++;
  }
  // 24 since 3.0.0: two P2PKH + Sapling UA cases paid from a closed pool now pay the transparent receiver (ZIP 316).
  // Schema 2 added 24 payment-link cases with a memo; 3 of them cross pools (Sapling or Ironwood funds paying the
  // other pool), none spends from a closed pool. The counts without them are unchanged.
  const links = cases.filter((c) => "request" in c && c.crossingAmountPublic).length;
  assert.deepEqual([total, crossing - links, both, links], [24, 43, 3, 3]);
});

test("cases outside the draft ZIP (the deprecated public fallback option, coinbase) are labelled scope: library", () => {
  const raw = JSON.parse(readFileSync(new URL("../vectors/payability.json", import.meta.url), "utf8")).cases as (Case & { scope?: string; note?: string })[];
  const outside = (c: Case) => c.context.funds === "coinbase" || (c.context.sender !== undefined && "allowPublicFallback" in c.context.sender);
  for (const c of raw) assert.equal(c.scope, outside(c) ? "library" : undefined, c.name);
  assert.equal(raw.filter((c) => c.scope === "library").length, 129);
  // A coinbase that skips a Sapling receiver for a transparent one follows ZIP 316, and the note links it.
  const coinbaseFallback = raw.filter((c) => c.context.funds === "coinbase" && c.expect.fallback === true && c.context.freezeHeights === undefined && c.context.closedHeights === undefined);
  assert.equal(coinbaseFallback.length, 8);
  for (const c of coinbaseFallback) assert.match(c.note ?? "", /ZIP 316 now requires \(https:\/\/zips\.z\.cash\/zip-0316\)/, c.name);
  // Every coinbase fallback's note names each reason in the verdict's rule, and no other.
  for (const c of raw.filter((x) => x.context.funds === "coinbase" && x.expect.fallback === true)) {
    const rule = checkRecipient(c.address, c.context).rule;
    assert.equal(/frozen pools/.test(c.note ?? ""), rule.includes("Emergency Freeze"), c.name);
    assert.equal(/closed pools/.test(c.note ?? ""), rule.includes("Note Creation"), c.name);
    assert.equal(/zip-0316/.test(c.note ?? ""), rule.includes("ZIP 219"), c.name);
  }
});

test("vectors cover H - 1, H and H + 1 around NU6.3 and NU8 for every Sapling-bearing case and funding pool", () => {
  const names: string[] = (JSON.parse(readFileSync(new URL("../vectors/payability.json", import.meta.url), "utf8")).cases as { name: string }[]).map((c) => c.name);
  for (const base of ["R0 UA, P2PKH + Sapling (zcash-test-vectors unified_address #0)", "R0 UA, Sapling only", "R0 UA, P2SH + Sapling", "Sapling zs1"]) {
    for (const funds of ["transparent", "sapling", "ironwood", "coinbase"]) {
      for (const at of ["before NU8", "at NU8", "at NU8 + 1"]) assert.ok(names.includes(`${base}; ${at}; from ${funds}`), `${base}; ${at}; from ${funds}`);
      for (const at of ["before NU6.3", "at NU6.3", "at NU6.3 + 1"]) {
        if (funds === "ironwood" && at === "before NU6.3") continue; // Ironwood funds can't exist before NU6.3
        assert.ok(names.includes(`${base}; ${at}; from ${funds}`), `${base}; ${at}; from ${funds}`);
      }
    }
  }
  for (const at of ["before NU8", "at NU8", "at NU8 + 1"]) {
    assert.ok(names.includes(`P2PKH + Sapling UA, sender passing the deprecated allowPublicFallback option (no effect since 3.0.0); ${at}; from ironwood`), at);
  }
});

test("vectors cover H - 1, H and H + 1 around NU6.3 and NU8 on Testnet, for Sapling-bearing addresses", () => {
  const all = (JSON.parse(readFileSync(new URL("../vectors/payability.json", import.meta.url), "utf8")).cases as Case[]);
  for (const base of ["Testnet R0 UA, P2PKH + Sapling", "Testnet Sapling ztestsapling"]) {
    for (const funds of ["transparent", "sapling", "ironwood", "coinbase"]) {
      for (const at of ["before NU8", "at NU8", "at NU8 + 1", "before NU6.3", "at NU6.3", "at NU6.3 + 1"]) {
        if (funds === "ironwood" && at === "before NU6.3") continue;
        const c = all.find((x) => x.name === `${base}; ${at}; from ${funds}`);
        assert.ok(c, `${base}; ${at}; from ${funds}`);
        assert.equal(c.context.network, "test", c.name);
      }
    }
  }
});

test("a vector pins step 7 order: unknown MUST-understand item and a sender without Revision 2", () => {
  const all = (JSON.parse(readFileSync(new URL("../vectors/payability.json", import.meta.url), "utf8")).cases as Case[]);
  const c = all.find((x) => x.name.startsWith("zu with an unknown MUST-understand item, sender without ZIP 316 Revision 2"));
  assert.ok(c);
  assert.equal(c.expect.verdict, "wallet_cannot_pay");
});

test("vectors check that an expiry time with no current time, or an expiry height with no height, is not payable", () => {
  const all = (JSON.parse(readFileSync(new URL("../vectors/payability.json", import.meta.url), "utf8")).cases as Case[]);
  const t = all.find((x) => x.name.startsWith("R2 zu, Orchard, expiry time 1800000000; no current time"));
  assert.ok(t);
  assert.equal(t.context.time, undefined);
  assert.equal(t.expect.verdict, "cannot_verify_expiry");
  const h = all.find((x) => x.name.startsWith("R2 zu, Orchard, expiry height 2296784 (zcash-test-vectors unified_address_r2); no height"));
  assert.ok(h);
  assert.equal(h.context.height, undefined);
  assert.equal(h.expect.verdict, "cannot_verify_expiry");
});

test("every vector whose address has an expiry height states its expiry delta, so no default is assumed", () => {
  const all = (JSON.parse(readFileSync(new URL("../vectors/payability.json", import.meta.url), "utf8")).cases as Case[]);
  const withEh = all.filter((x) => x.name.includes("expiry height") && x.context.height !== undefined && x.context.funds !== "coinbase");
  assert.ok(withEh.length >= 4);
  for (const c of withEh) assert.equal(typeof c.context.expiryDelta, "number", c.name);
  // the boundary with an explicit delta: pay at E_h - delta, expired at E_h - delta + 1, for two deltas
  for (const d of [120, 40]) {
    assert.equal(all.find((x) => x.name.includes(`at E_h - ${d}; delta ${d}`))?.expect.verdict, "pay", `delta ${d}`);
    assert.equal(all.find((x) => x.name.includes(`at E_h - ${d - 1}; delta ${d}`))?.expect.verdict, "expired", `delta ${d}`);
  }
});

test("vectors pin recheckAt", () => {
  const all = (JSON.parse(readFileSync(new URL("../vectors/payability.json", import.meta.url), "utf8")).cases as Case[]);
  assert.ok(all.filter((x) => x.expect.recheckAt !== null).length >= 10);
});

test("vectors cover frozen pools: each freeze set from every funding pool, and H - 1 / H / H + 1 around a freeze height", () => {
  const all = (JSON.parse(readFileSync(new URL("../vectors/payability.json", import.meta.url), "utf8")).cases as Case[]);
  const names = all.map((c) => c.name);
  const base = "R0 UA, P2PKH + Sapling + Orchard";
  for (const set of ["ironwood", "sapling", "sapling + ironwood"]) {
    for (const funds of ["transparent", "sapling", "ironwood"]) {
      assert.ok(names.includes(`${base}; frozen ${set}; after NU8; from ${funds}`), `${set} ${funds}`);
    }
  }
  for (const at of ["at freeze - 1", "at freeze", "at freeze + 1"]) {
    for (const funds of ["transparent", "ironwood"]) assert.ok(names.includes(`${base}; frozen sapling + ironwood; ${at}; from ${funds}`), `${at} ${funds}`);
  }
  const frozenCases = all.filter((c) => c.context.freezeHeights !== undefined);
  assert.ok(frozenCases.some((c) => c.expect.verdict === "pool_frozen"));
  assert.ok(frozenCases.some((c) => c.expect.verdict === "pay_public" && c.expect.fallback === true && c.context.funds !== "coinbase"));
  assert.ok(frozenCases.some((c) => c.expect.verdict === "cannot_pay_from_these_funds" && c.context.funds === "ironwood"));
});

test("vectors cover pools closed to note creation: each closure set from every funding pool, H - 1 / H / H + 1, and a mix with a freeze", () => {
  const all = (JSON.parse(readFileSync(new URL("../vectors/payability.json", import.meta.url), "utf8")).cases as (Case & { note?: string })[]);
  const names = all.map((c) => c.name);
  for (const base of ["R0 UA, P2PKH + Sapling + Orchard", "R0 UA, P2PKH + Sapling (zcash-test-vectors unified_address #0)", "Sapling zs1", "R2 tu, Orchard + PQ"]) {
    for (const set of ["ironwood", "sapling", "sapling + ironwood"]) {
      for (const funds of ["transparent", "sapling", "ironwood", "coinbase"]) {
        assert.ok(names.includes(`${base}; closed ${set}; after NU8; from ${funds}`), `${base} ${set} ${funds}`);
      }
    }
  }
  for (const at of ["at closure - 1", "at closure", "at closure + 1"]) {
    for (const funds of ["transparent", "sapling"]) assert.ok(names.includes(`R0 UA, P2PKH + Sapling (zcash-test-vectors unified_address #0); closed sapling; ${at}; from ${funds}`), `${at} ${funds}`);
  }
  const closedCases = all.filter((c) => c.context.closedHeights !== undefined);
  assert.ok(closedCases.some((c) => c.expect.verdict === "pool_closed"));
  // funds in a closed pool still pay (unlike a freeze)
  assert.ok(closedCases.some((c) => c.context.funds === "sapling" && c.context.closedHeights?.sapling !== undefined && c.expect.verdict === "pay"));
  assert.ok(closedCases.some((c) => c.expect.verdict === "pay_public" && c.expect.fallback === true && c.context.funds !== "coinbase"));
  assert.ok(closedCases.some((c) => c.context.freezeHeights !== undefined && c.expect.verdict === "pool_frozen"));
  assert.ok(closedCases.some((c) => c.expect.recheckAt !== null));
});
