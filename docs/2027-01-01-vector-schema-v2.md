# Payability vectors, schema 2 (design note, 1 Jan 2027, local draft)

Why: on the ZCG #717 thread (t/60694/2) anggadzatma asked for vectors other wallets can run in CI without a harness:
a schema version, the height and branch a verdict applies at, the receivers present, the receiver chosen, and a reason
for each receiver skipped. A bare verdict lets two wallets pass while disagreeing about why. We agreed (t/60694/3) and
added memo loss (t/60694/4). This note fixes the format before any vector is regenerated.

## What exists (schema 1)
- `vectors/payability.json`: 507 cases `{ name, address, context, expect }`. `expect` has `verdict`, `lands`,
  `receiver`, `public`, `fallback`, `recheckAt`. No schema version, no branch id, no receivers list, no skip reasons,
  no memo field, no payment-link cases.
- `upstream/payability_vectors.py` writes the same rows in zcash-test-vectors' layout.
- The library already knows more than the vectors say: `Verdict.memo`, and `checkPaymentRequest` sets `memoLost`
  (src/zip321.ts L343, since 25 Dec). Schema 2 writes down what the library already decides.

## Schema 2
Top level: `schemaVersion: 2`, `description`, `source`, `generatedAt` (height of the upgrade table used), `cases`.

Each case keeps `name`, `address`, `context` and `expect` exactly as in schema 1. The new fields sit next to
`expect`, like the existing `spentTotalPublic` / `crossingAmountPublic` flags, so that a reader comparing `expect` as a
whole still passes (built 1 Jan, commit after bd72e62):
- `receivers`: the kinds the address holds, in ZIP 316 preference order (`orchard`, `pq`, `sapling`, `p2pkh`, `p2sh`);
  one entry for an address that isn't unified, none for one that can't be decoded.
- `branchId`: the consensus branch ID at `context.height` (`branchIdAt`, NU5 to NU8 from librustzcash), null without a
  height. Not in `context`, which readers pass straight to their checker.
- `memo`: whether the chosen receiver carries a memo; null when nothing is paid.
- `skipped`: from `Verdict.skipped`, each receiver passed over before the verdict's one (all of them when none can be
  paid), in preference order, `{ receiver, reason }`; `[]` when none. Receivers after the chosen one aren't listed.
- `request` + `memoLost` (24 cases): a ZIP 321 link with a memo for 6 addresses (UA t+s+o, t+s, s; zu Orchard; tu
  Orchard+PQ; zs1) from transparent, Sapling and Ironwood funds and a transparent-only sender, after NU8. memoLost true in
  5, false in 19; it equals `memo === false`. PQ-only, transparent and TEX addresses are left out: ZIP 321 refuses a memo.

Result on 507 cases: old fields identical in every case; 109 cases name a skipped receiver (pool_closed 49,
pool_frozen 36, funds_not_allowed 27, coinbase_not_allowed 13, sender_cannot_build 3).

## Reason codes for `skipped` (each maps to one branch of `checkRecipient`)
| Code | When | Rule |
|---|---|---|
| `pool_frozen` | the receiver's pool is frozen at `height` | draft ZIP Emergency Freeze of Shielded Pools |
| `pool_closed` | the receiver's pool is closed to new notes at `height` | draft ZIP Closing the Sapling and Orchard Pools to Note Creation |
| `sender_cannot_build` | the sender can't build an output of that kind (`sender.shielded` false) | ZIP 316 |
| `funds_not_allowed` | since NU8, a Sapling receiver paid from non-Sapling funds | ZIP 219 |
| `coinbase_not_allowed` | since NU8, a block reward to a Sapling receiver | ZIP 219, ZIP 213 |

A terminal verdict is not a skip: `not_yet_payable`, `wallet_cannot_pay`, `expired` and the rest stay in `verdict`.

## Memo cases (new)
For each receiver mix: a link with a memo, paid from funds where the chosen receiver carries one (`memoLost: false`)
and where it doesn't (public fallback, transparent-only sender, Sapling skipped by ZIP 219): `memoLost: true`.

## Open, waiting on the thread (t/60694/3, our two questions)
1. Memo that can't be delivered: ask or refuse? Proposal until answered: the vector records `memoLost` only; the
   consent rule goes to the ZIP 315 text, not into the verdict.
2. Fixed reason list or open? Proposal: a fixed list in the ZIP; a wallet-specific reason uses an `x-` prefix and never
   counts as a match.

## Compatibility
Schema 1 fields keep their meaning, so a schema-1 reader still passes on schema 2 files. The library's tests read both
until the next major version.
