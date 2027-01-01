# Changelog

## 3.1.0 (2027-01-01)

**Every verdict on a unified address now says which receivers were passed over and why, and the vectors record it,
so two wallets can't pass the same case for different reasons.** Asked for on the ZCG application thread
(https://forum.zcashcommunity.com/t/60694).

- Added: `Verdict.skipped`, each receiver passed over before the one the verdict is about (all of them when none can
  be paid), in preference order, with a `SkipReason`: `pool_frozen`, `pool_closed`, `sender_cannot_build`,
  `funds_not_allowed` (ZIP 219) or `coinbase_not_allowed` (ZIP 219, ZIP 213). Absent when nothing was passed over. No
  verdict changes; every `fallback: true` now comes with at least one `skipped` entry.
- Added: `branchIdAt(network, height)`, the consensus branch ID from NU5 to NU8 as in librustzcash, or null before NU5.
  `upgradeAt` is unchanged.
- Vectors, schema 2 (`schemaVersion: 2`): next to `expect`, so a reader comparing `expect` as a whole still passes,
  each case now has `receivers`, `branchId`, `memo` and `skipped`. The 507 existing cases are otherwise unchanged; 116
  cases name a skipped receiver. 24 new payment-link cases carry a ZIP 321 `request` with a memo and `memoLost`, which is
  true in 5 of them. Design note: `docs/2027-01-01-vector-schema-v2.md`.
- Fixed: `npm run vectors` and `npm run vectors:rebuild` write to a temporary file first, so a failed run no longer
  empties the committed file.

## 3.0.1 (2026-12-31)

**A send refused for its branch ID by a server that is behind no longer tells the user to update a correct app.**

- Fixed: `explainSendError` with the transaction and the height. An `incorrect` or `wrong consensus branch id` refusal of
  a transaction built for the upgrade the network is on now returns `node_behind` ("try another server"), with
  `appUpgrade` and `networkUpgrade` both that upgrade. It returned `outdated_app`. The node refusing it is still on an
  older upgrade: syncing, stuck, or on a chain that stopped there.
- Unchanged: without the transaction, the same error is still `outdated_app`, the common case.
- Found in lwp-conformance's local-network run of 31 Dec 2026, where Zaino 0.10.2 sits in front of a chain that stops
  at NU6.3 and refuses an NU8 transaction this way. Its real message and transaction are now a test.

## 3.0.0 (2026-12-30)

**After NU8, a unified address with Sapling and transparent receivers is paid at its transparent receiver when the
Sapling receiver can't be paid from these funds.** ZIP 316 now says a Sender uses the most preferred receiver it
supports, "excluding any Receiver that other rules of transaction construction prohibit it from using for that
payment" (https://zips.z.cash/zip-0316). We asked the question in zcash/zips#1610; the ZIP changed on 29 Dec 2026.

- Breaking: `checkRecipient` returns `pay_public`, landing transparent, with `fallback: true`, where it returned
  `cannot_pay_from_these_funds`: a Sapling + P2PKH or Sapling + P2SH unified address after NU8, paid from transparent
  or Ironwood funds (also after a frozen or closed Orchard receiver is skipped). The message says why and asks the user
  to confirm, since the payment and its amount are public. `rule` is `"ZIP 219, ZIP 316"` (no longer the draft's
  proposed fallback). An address with no transparent receiver still gets `cannot_pay_from_these_funds`.
- Deprecated: `sender.allowPublicFallback` has no effect. It stays in `SenderCapabilities` so callers still compile.
- Vectors: 24 of the 507 payability cases, all conformance cases, change from `cannot_pay_from_these_funds` to
  `pay_public`. 2 of them pay from a pool closed to note creation, so they now also carry `spentTotalPublic` (24 cases
  instead of 22). The 4 `allowPublicFallback` cases are renamed and give the same answers as without the option. Coinbase notes
  cite ZIP 316 instead of the open question. One rebuild case is renamed ("becomes pay_public (its transparent
  receiver)"); its expected result is unchanged.
- Upstream vectors (`upstream/`, zcash-test-vectors format): 12 `nu8_payment_pool` rows change from `none`,
  `sapling_needs_sapling_funds` to `legacy_transparent`, `ok`.
- Draft ZIP, README and DESIGN.md follow ZIP 316; the draft's worked examples now use the heights in the vectors
  (3,684,999 instead of 3,684,995, which no vector had).

## 2.6.1 (2026-12-28)

**Sapling address checks are about 98 times faster.** The slowness was reported by jerydam (zcash-linkcheck).

- `saplingReceiverValid` (used for every Sapling receiver a decode checks) took 58.6 ms per receiver and now takes
  0.60 ms (the 27 Sapling receivers of the ZIP 316 vectors, Node 26 on an M4 Mac mini). The answers are unchanged.
- How: Jubjub points are kept in extended coordinates (Hisil, Wong, Carter and Dawson, 2008; the formulas are complete
  on Jubjub), so checking pk_d and the diversifier needs no field inversion at all: "is [r]P the identity?" is X = 0
  and Y = Z, and the sign of u is never needed because [r](-P) = -[r]P. [r]P uses a width-5 signed window over the
  fixed r with dedicated doublings, and the square root in decoding is one fixed-window exponentiation plus a
  table-driven Tonelli-Shanks loop.
- `jubjubDecode` and `saplingDiversifyHash` return the same points as before (sign included), only faster.
- Tests: the 2.6.0 code is kept in `test/jubjub-reference.ts`, and the new code must agree with it on keys built from
  prime-order points and their negations, keys with each small-order part added, the 8 small-order points, the
  non-canonical u = 0 encodings, 150 random diversifiers, 300 random encodings and 25 random addresses (seeded, so a
  failure replays). Six deliberate mistakes in the new code (dropping Y = Z from the identity test, not negating a
  negative window digit, dropping the u = 0 sign check, skipping T before an addition, dropping the diversifier's [8]
  check, missing a non-square) each fail a test.

## 2.6.0 (2026-12-26)

**A payment that crosses pools shows its amount** (contributed by acxxcxx in pull request #5; agreed in t/60330,
posts 49 to 51).

- `"the payment amount is now public"` now also covers shielded funds that pay into another pool, not only transparent
  funds: when Sapling funds pay into Ironwood, the amount that crosses is public, and only change into Ironwood hides
  how much of it is the payment. The condition is the same: some change went to the landing pool before, and none does
  now (it moves back to the funding pool, or goes away because the inputs match exactly). Payments that stay in their
  pool and payments to a transparent address keep their results.
- Three 2.5.0 vectors change from a re-check to asking again, with the same inputs: change that moves back from
  Ironwood to Sapling, and the two cases with `changePools` on one side only where change may have stopped going to
  Ironwood. Callers that pinned those results need to update them.
- Vectors: 10 new rebuild cases (66 in all); the other 53 are unchanged.


**Will this signed transaction be accepted?**

- New `checkTxAcceptance(txHex, { network, height })`: for the block at `height` (tip + 1), checks the transaction
  version the upgrade in effect accepts (NU7: v5 and v6; NU8: v5, v6 and v7), the version group ID, the consensus
  branch ID and the expiry height (not past it, at most 499,999,999), and lists every problem with a code and a
  message, plus `unchecked`: what it does not look at (signatures and proofs, the coins spent, the fee and the body).
  It needs the whole transaction: fewer than 64 bytes is an error, and so is a header that is no Zcash format (Sprout
  v1/v2, or v3 to v7 with fOverwintered), such as a pasted txid. A branch ID no upgrade uses is refused as such, not
  as an outdated app.
- Fix: `checkTxUpgrade` answered `ok: null` ("can't be checked") for a v4 transaction after NU7. NU7 and NU8 accept
  only v5, v6 and v7 (Zebra refuses v4 from NU7 on), so it now answers `ok: false` with the outdated-app message;
  under NU6.3 it still answers `ok: null`. v3 is refused since Sapling and Sprout since Overwinter.
- Testnet NU6.3 (4,134,000) and NU7 (4,465,026, ZIP 259) are now known, as in Zebra, so `upgradeAt`, `checkTxUpgrade`
  and `checkTxAcceptance` answer for every Testnet height from NU6.3 on.
- `explainSendError` reads more of Zebra's refusals: `transaction version N not supported by the network upgrade X`
  (`outdated_app` for a retired format such as v4; the new code `node_behind` when the server's node hasn't reached the
  upgrade that accepts that version), `transaction has wrong consensus branch id for block network upgrade`
  (`outdated_app`), Zebra's `invalid consensus branch id` parse error (`node_behind` when the transaction names a known
  upgrade, else `unknown`), the maximum-expiry error (the new code `bad_transaction`), and the expiry refusals (the
  new code `expired`). Code that switches over every `SendErrorExplanation` code needs cases for `node_behind`,
  `expired` and `bad_transaction`.
- 27 tests in `test/acceptance.test.ts`, two of them on real Mainnet transactions (a v7 transaction signed for NU8 and a
  v5 transaction signed for NU7, `test/fixtures/mainnet_tx.json`).

**Payment links (ZIP 321).**

- New `parsePaymentRequest(uri)`: reads a `zcash:` payment link and returns each payment (index, address, amount in
  zatoshis and ZEC, memo bytes and text, label, message, ignored parameters), or every problem found, each with a code,
  the payment index and whether ZIP 321 or librustzcash's zip321 crate is the reason.
- New `checkPaymentRequest(uri, ctx)`: the same, plus `checkRecipient`'s verdict for each payment, `memoLost`, the total,
  and `payable`.
- New page `site/link.html`, linked from the address checker.
- 25 tests in `test/zip321.test.ts`, including every valid and invalid example in ZIP 321 and librustzcash's cases.

**The payment amount becomes public** (contributed by acxxcxx in pull request #4; agreed in t/60330, posts 44 to 48).

- `shouldAskAgain` returns the new reason `"the payment amount is now public"` when transparent funds pay a shielded
  receiver and change went to the pool the payment lands in before but none does now: the inputs match exactly, the
  change is dropped as dust, or it goes elsewhere. There is no exception for dust. With `changePools` on one side only,
  it asks unless that side settles it; on neither side nothing changes. It runs last, so "change is now public" still
  comes first. Code that switches over every `AskAgainReason` needs a case for it.
- Vectors: 15 new rebuild cases (56 in all); the 41 earlier cases are unchanged.

## 2.5.0 (2026-12-24)

**Change that leaves the funding pool** (contributed by acxxcxx in pull request #3; the rule was agreed in t/60330,
posts 38 to 44).

- New optional `Build` field `changePools`: the set of shielded pools change is sent to (empty when there is no
  shielded change). Transparent change stays in `tChange`.
- `shouldAskAgain` returns the new reason `"change now leaves the funding pool"` when Sapling or Ironwood funds pay and
  shielded change goes to another pool than the funds came from, and didn't before. The pools' value balances then
  show the change on its own, or, when the payment crosses too, everything spent instead of the payment plus the fee.
  Change coming back to the funding pool is a re-check only, and transparent funds never set it (their inputs are
  public already). With `changePools` on one side only, the user is asked unless that side settles it; with it on
  neither side, nothing changes, so existing callers keep their results. The check runs last, so it never replaces
  another reason. Code that switches over every `AskAgainReason` needs a case for it.
- Vectors: 14 new rebuild cases (41 in all); the 27 earlier cases are unchanged. `payability.json` is unchanged.
- Draft ZIP: the crossing amount is taken from the built transaction and covers change that leaves the funding pool
  ("User interface", "Re-checking at build time"); the receiver order follows ZIP 316's Priority List; consent builds
  on ZIP 315's per-transaction opt-in; new open issues for transparent funds paying a transparent address and for
  ZIP 315's change-pool TODO.
- Not covered yet: transparent funds paying a shielded receiver while the change leaves the pool the payment lands
  in, which shows the payment amount (raised by acxxcxx in post 44).

## 2.4.0 (2026-12-24)

**The amount crossing between pools** (contributed by acxxcxx in pull request #2; the rule was agreed in t/60330,
posts 33 to 35).

- New verdict field `crossingAmountPublic: true` on a `pay` whose funds are in another shielded pool than the one it
  lands in (Sapling to Ironwood, Sapling to Orchard before NU6.3, Ironwood to Sapling before NU8): the pools' value
  balances show the amount that crosses. The message gets a sentence saying so, and the rule cites ZIP 315. From a pool
  closed to note creation both flags are set, and the message names only the total spent, which is the same amount.
- `shouldAskAgain` returns the new reason `"the amount crossing between pools is now public"` when a rebuild takes the
  funds from another pool so the payment starts to cross. A payment that already crossed when the user confirmed, or
  no longer crosses, is a re-check only. Code that switches over every `AskAgainReason` needs a case for it.
- Vectors: 6 new rebuild cases (27 in all); the 21 earlier cases are unchanged. `payability.json` now carries
  `spentTotalPublic` (22 cases) and `crossingAmountPublic` (43 cases) next to `expect`, only where true; every `expect`
  is unchanged.
- Draft ZIP: "Re-checking at build time", "User interface", "Test vectors" and the acknowledgements cover the crossing
  amount.

## 2.3.0 (2026-12-24)

**A closure between confirming and building asks again** (follow-up to the build-time re-check, as agreed in t/60330
post 31: closures are left to the payability check, which must compare what becomes public).

- New verdict field `spentTotalPublic: true` when the funds are in a pool closed to note creation: no change can go back
  into it, so the total spent from it is public. It is set exactly where the message already said so; transparent funds
  don't set it.
- `shouldAskAgain` returns the new reason `"the total spent is now public"` when the funds' pool closed after the user
  confirmed, even though the verdict, Receiver and landing pool are the same. A pool already closed when the user
  confirmed, or a closure of a pool the funds aren't in, is a re-check only. Code that switches over every
  `AskAgainReason` needs a case for it.
- Vectors: 4 new rebuild cases (21 in all); the 17 earlier cases, their order and their expected results are
  unchanged. `payability.json` is unchanged: its `expect` doesn't carry the new field.
- Draft ZIP: "Re-checking at build time" and "Pools closed to note creation" say that a closure after the user's
  confirmation needs consent again.

## 2.2.0 (2026-12-23)

**Build-time re-check** (contributed by acxxcxx in pull request #1; the rule was agreed on the Zcash Community Forum,
t/60330).

- `shouldAskAgain(address, before, after)`: whether a rebuilt payment needs the user's consent again or only a re-check,
  with the first reason found. It asks again when the verdict, Receiver or landing pool changes, a transparent input
  comes from a new address, change goes to a used transparent address not in the confirmed payment, transparent change
  appears where there was none (unless every amount was public already), or a recipient output is added or removed.
  The fee never asks again here; confirming a higher fee is the wallet's separate step.
- Types `Build`, `ChangeAddress`, `Side`, `AskAgain` and `AskAgainReason` are exported.
- Vectors: `vectors/rebuild.json`, 17 cases; `npm run vectors:rebuild` regenerates it.

**Pools closed to note creation** (draft ZIP "Closing the Sapling and Orchard Pools to Note Creation", zcash/zips PR
1582, open). Nothing changes unless you pass the new option.

- `closedHeights` in the context: closure heights per pool (Sapling, Orchard, Ironwood). A pool is closed from its
  height on; with no `height`, a pool that has a closure height counts as closed. Anything but a positive whole height
  throws a `RangeError`.
- A receiver whose landing pool is closed is skipped as if the address didn't have it, as for a frozen pool; the next
  one is paid with `fallback: true`. Since NU6.3 an Orchard receiver lands in Ironwood, so closing the Orchard pool
  leaves it payable.
- New verdict `pool_closed`: every receiver the wallet could pay is in a closed pool (a Sapling address once the
  Sapling pool is closed, from any funds). Code that switches over every verdict needs a case for it; it is only
  returned when `closedHeights` is passed.
- Funds in a closed pool can still pay. The verdict is unchanged, its `rule` adds the closure draft and its `message`
  adds that no change can go back into that pool, so the total spent from it will be public.
- A freeze of a pool wins over its closure; when receivers are skipped for both, the verdict is `pool_frozen` and the
  message names both.
- `recheckAt` includes a future closure height.
- Messages: when a frozen or closed Orchard receiver is skipped and the Sapling receiver then can't be used after
  NU8 (a block reward, or funds outside Sapling), the verdict's `message` and `rule` now name both reasons. Before,
  they named only the Sapling one. Verdicts are unchanged.
- Vectors: 108 new cases with `closedHeights` (507 in all); the 399 earlier cases, their order and their expected
  results are unchanged. The 26 new coinbase cases are labelled `"scope": "library"` (129 in all). A coinbase case's
  `note` now names each reason a receiver was skipped, from the verdict's rule: this corrects two earlier frozen-pool
  cases whose note blamed the freeze for a Sapling receiver that ZIP 219 rules out.
- Draft ZIP: a section on pools closed to note creation, the `pool_closed` verdict, and the reason it isn't
  `cannot_pay_from_these_funds` (which tells the user other funds could pay).

## 2.1.0 (2026-12-23)

**Outdated-app send errors** (from the Zcash Community Forum, t/60341: two real user errors after NU7 and NU8).

- `explainSendError({ error, txHex?, network?, height? })`: turns a node's "incorrect consensus branch id" rejection
  into "This app needs an update before it can send. Your ZEC is safe..."; with the transaction and the height it also
  says which upgrade the app built for and which one the network is on. Unrecognized errors return `code: "unknown"`
  and `message: null`.
- `checkTxUpgrade(txHex, { network, height })`: before sending, whether a v5+ transaction's consensus branch ID is the
  one in effect at that height (`ok: true`, `false`, or `null` when it can't tell).
- `upgradeAt(network, height)` and `BRANCH_IDS` (zcash_protocol 0.12.0's branch IDs by upgrade name).

**Frozen pools** (draft ZIP "Emergency Freeze of Shielded Pools", zcash/zips PR 1540, merged as a draft on 20 Dec).
Nothing changes unless you pass the new option.

- `freezeHeights` in the context: freeze heights per pool (Sapling, Orchard, Ironwood). A pool is frozen from its
  height on; with no `height`, a pool that has a freeze height counts as frozen. Anything but a positive whole height
  throws a `RangeError`.
- Funds in a frozen pool can't pay anything: `cannot_pay_from_these_funds`.
- A receiver whose landing pool is frozen is skipped as if the address didn't have it (an Orchard receiver lands in
  Ironwood after NU6.3, in the Orchard pool before). The next receiver is paid with `fallback: true`, including a
  Sapling, post-quantum or transparent one; skipping a frozen receiver never lets a wallet skip a Sapling receiver it
  can't fund after NU8.
- New verdict `pool_frozen`: every receiver the wallet could pay is in a frozen pool. Code that switches over every
  verdict needs a case for it; it is only returned when `freezeHeights` is passed.
- `recheckAt` includes a future freeze height.
- Vectors: 101 new cases with `freezeHeights` (399 in all); the 298 earlier cases, their order and their expected
  results are unchanged. The 24 new coinbase cases are labelled `"scope": "library"` (103 in all).
- Draft ZIP: step 6 checks for a frozen Sapling pool before the wallet's capabilities, as step 7 does, and every
  receiver skipped for a freeze makes the result a fallback. The reference implementation note now says it implements
  frozen pools.

From the fourth round of review on the Zcash Community Forum (t/60330 post 12). No change to the library's code or to
any expected result.

- Draft ZIP: the proposed amendment to ZIP 316 is taken out. The question it answered, whether a Sender may pay the
  transparent receiver of a Sapling + transparent address it can't fund after NU8, is now
  [zcash/zips#1610](https://github.com/zcash/zips/issues/1610), for ZIP 316's owners. Until they answer, the draft
  returns `cannot_pay_from_these_funds`. How a wallet asks for consent is left to ZIP 315 and cross-referenced; the
  rule to re-run the check at build time stays in the draft. New non-normative Examples section: a wallet paying a
  saved address across NU8, an address that expires, and a miner address across NU8.
- Vectors: the 75 coinbase cases and the 4 `allowPublicFallback` cases carry `"scope": "library"`. They test this
  library's answers and are not conformance cases for the draft ZIP; the other 219 are. The 8 coinbase cases that pay
  a transparent receiver after NU8 carry a `note` pointing to zcash/zips#1610. Case order, names and expected results
  are unchanged.
- README and DESIGN.md no longer describe an amendment; `allowPublicFallback` is documented as a library option.
- `upstream/`: test vectors in the zcash-test-vectors format (JSON and Rust), generated in Python from the receiver
  columns of zcash-test-vectors without decoding any address. `receiver_pools` (159 addresses: which of the
  legacy transparent, post-quantum transparent, Sapling, Orchard and Ironwood pools each can receive in, as in
  zcash/librustzcash#3792) and `nu8_payment_pool` (459 rows: where a payment lands, or why it can't be made, one block
  before, at and after NU6.3 and NU8 on Mainnet and Testnet, from each funding pool). `test/upstream.test.ts` checks
  this library against every row. Not submitted upstream.

## 2.0.0 (2026-12-21)

From the third round of review of the draft ZIP on the Zcash Community Forum, and an audit of the vectors.

**Breaking changes:**

- New verdict `cannot_verify_expiry`: the address expires, and the height or the current time needed to check that
  wasn't given. It replaces `wallet_cannot_pay` for an expiry time with no `time` (that verdict read as "your wallet
  is too old" when the fix is a clock), and `pay` for an expiry height with no `height`, which is now held back too.
  Code that switches over every verdict needs a case for it. `checkPayoutBatch` holds such addresses.
- `expiryUnchecked` is removed: the verdict now says it.
- `expiryDelta` must be a whole number of blocks, 0 or more; anything else throws a `RangeError`. 0 is allowed:
  `nExpiryHeight = height` still sets an expiry (only `nExpiryHeight = 0` disables it, ZIP 203).

Also:

- Vectors: 298 cases (from 288). Every case whose address has an expiry height states its `expiryDelta`, and the
  boundary is tested with deltas 120 and 40 (pay at `E_h - Δ`, expired at `E_h - Δ + 1`); one case for an expiry
  height with no height. Each case now also pins `recheckAt` (or null). The only expected verdict that changed is the
  expiry time with no current time, now `cannot_verify_expiry`.
- README: the decision chart follows the code's order (Revision 2 support, then MUST-understand items, then whether
  the expiry can be checked; a post-quantum receiver is checked against the height before the wallet's features), and
  `SendContext` lists `coinbase`.
- Draft ZIP: `cannot_verify_expiry` in the procedure; the Δ rule is "a whole number, 0 or more, and the transaction
  MUST NOT disable expiry" instead of "Δ MUST NOT be 0"; a non-normative note on clock error.

## 1.3.0 (2026-12-21)

From the second review of the draft ZIP on the Zcash Community Forum.

- An address with an expiry time is no longer `pay` when no current `time` is given: it is `wallet_cannot_pay`, with
  `expiryUnchecked` and the expiry time, because ZIP 316 requires it to be treated as expired once that time has
  passed, and without the time that can't be ruled out. **Behaviour change:** callers that leave out `time` (and
  `checkPayoutBatch` callers) now hold such addresses back. Pass `time` to check them. An address with an expiry
  height and no `height` given is unchanged: still checked as before, with `expiryUnchecked`.
- A sender without ZIP 316 Revision 2 (`revision2: false`) now gets `wallet_cannot_pay` for a `zu`/`tu` address even
  when it carries an unknown MUST-understand item; before, that was `unsupported_address`. Such a sender can't read
  the item at all.
- Vectors: 288 cases (from 240). Testnet H - 1, H and H + 1 around NU6.3 and NU8 at Testnet's own heights for a
  Sapling-bearing UA and a Sapling address, from every funding pool; one case pinning the step order above; one case
  for an expiry time with no current time. The 240 earlier cases are unchanged.
- Draft ZIP: steps 7.1 and 7.2 swapped; the missing-time rule in step 7.3; Δ is the sender's normal expiry delta and
  must not be 0 (no clamping `nExpiryHeight` to fit the address); two open questions on a missing time or height.

## 1.2.0 (2026-12-20)

From the first review of the draft ZIP on the Zcash Community Forum.

- Vectors: 240 cases (from 157). Every address with a Sapling receiver is now tested at H - 1, H and H + 1 around the
  NU6.3 and NU8 activation heights, from every funding pool, plus the consented public fallback around NU8. The 157
  earlier cases are unchanged.
- `recheckAt` on a verdict: the next payment height at which it could change (an upgrade, or an address expiry height
  coming into reach). A hint for when a re-check is urgent; it never replaces the re-check when the transaction is built.
- Draft ZIP: a Sender must re-run the procedure when it builds the transaction, must ask the user again if the verdict,
  receiver or landing pool changed (in either direction), and consent to a public payment applies only to the address,
  receiver and verdict it was given for.

## 1.1.0 (2026-12-20)

- `checkPayoutBatch` also returns `twoSteps`: the payable TEX recipients that need two transactions when paid from
  shielded funds (ZIP 320), so a pool can pay them separately. `pay` and `held` are unchanged.
- `expiryUnchecked` is now also set when an address has an expiry time and no current `time` was given. Before, the
  verdict said nothing, as if the expiry time had been checked.
- CI uses the Node 24 versions of actions/checkout and actions/setup-node.

## 1.0.0 (2026-12-20)

First public release.

- `checkRecipient(address, context)`: can this Zcash address be paid from these funds at this height, and where will
  the payment land? Ten verdicts, from `pay` to `invalid`, each with the receiver used, the landing pool, the ZIPs that
  decide it, and a plain-language message.
- `whoCanPay(address, context)`: the verdict for each funding pool (transparent, Sapling, Ironwood).
- Rules from ZIPs 211, 213, 219, 248, 273, 316 (Revisions 0 and 2, including expiry metadata), 320, 326 and 2006,
  with the NU5, NU6.3 and NU8 heights for Mainnet and Testnet.
- Sapling and Orchard receiver keys are validated (Jubjub and Pallas, BLAKE2s), with no dependencies.
- Mining pools: `funds: "coinbase"` for block-reward rules, `minerAddressFromUsername` for Stratum usernames, and
  `checkPayoutBatch` to split a payout batch into payable and held recipients.
- Sender capabilities: shielded outputs, ZIP 320, Revision 2 addresses, post-quantum outputs, and the draft ZIP's
  consented public fallback (off by default).
- `vectors/payability.json`: 157 cases with the expected verdict, landing pool, receiver and fallback flag, for any
  implementation in any language.
- A draft ZIP, "Recipient Payability", in `zip/`.
- A command-line tool (`npx zcash-send-guard <address>`) and a browser page (`site/`) that makes no network requests.
- CommonJS and ES module builds; Node.js 18 or later.

The verdict names and the shape of the result follow the draft ZIP. If the ZIP changes them, that will be a new
major version.
