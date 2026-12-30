    ZIP: Unassigned
    Title: Recipient Payability
    Owners: Anirudh Tumuluru <171076114+Anirudh-712@users.noreply.github.com>
    Status: Draft
    Category: Standards / Wallet
    Created: 2026-12-19
    License: MIT
    Discussions-To: <https://forum.zcashcommunity.com/t/60330>


# Terminology

The key words "MUST", "MUST NOT", "SHOULD", "SHOULD NOT", and "MAY" in this document are to be
interpreted as described in BCP 14 [^BCP14] when, and only when, they appear in all capitals.

The terms "Mainnet" and "Testnet" are to be interpreted as described in ‘Mainnet and
Testnet’ in the protocol specification. [^protocol-networks]

The terms "Receiver", "Sender", "Producer", "Consumer", "Metadata Item", "Revision 0" and
"Revision 2" are to be interpreted as described in ZIP 316. [^zip-0316] The terms "*Orchard pool*"
and "*Ironwood pool*" are to be interpreted as described in ZIP 229. [^zip-0229] "TEX Address" is
as defined in ZIP 320. [^zip-0320] "PQ receiver" is the Unified Address Receiver with typecode
`0x04` defined in ZIP 273, [^zip-0273] whose typecode is provisional until that ZIP reaches
Proposed status.

**Recipient string**: a string that a user gives a Sender as the destination of a payment.

**Funding pool**: the pool that funds a payment: transparent, Sapling, or Ironwood. A payment in
the sense of this ZIP is funded from exactly one funding pool.

**Payment height**: the height $h$ of the block in which the Sender expects the payment
transaction to be mined. The chain height when the Sender builds the transaction is $h - 1$.

**Lands public**: a payment *lands public* when the amount and the recipient's output are visible
on chain. This is the case for outputs to transparent Receivers and TEX Addresses, and for PQ
outputs, which are transparent-protocol outputs. [^zip-0273-privacy]


# Abstract

Since NU6.3 and NU8, whether a valid Zcash address can be paid depends on more than the address.
It also depends on the payment height, on the pool that funds the payment, and on what the Sender
can build. The rules are spread across ZIPs 211, 219, 273, 316, 320 and 326, and they interact:
after NU8, a Unified Address whose most preferred Receiver is Sapling can't be paid there from
non-Sapling funds (ZIP 219), and ZIP 316 then has the Sender use the next Receiver.

This ZIP specifies one procedure. It takes a recipient string, a network, a payment height, a
funding pool and the Sender's capabilities, and returns one verdict from a fixed set, together with
the Receiver chosen, the pool the payment lands in, and whether it lands public. For that case it
returns `pay_public` at the transparent Receiver, marked as a *fallback*, or
`cannot_pay_from_these_funds` when the address has no transparent Receiver. It also requires that a
Sender never reports a valid address as invalid because it can't pay it.


# Motivation

Users meet these failures at the moment they paste an address:

1. **A valid address reported as invalid.** Wallets that can't pay TEX addresses tell the user
   "invalid address", and the user throws away a correct exchange deposit address. [^zips-1567]
   The same can happen with `tu` addresses that carry a PQ receiver, with Revision 2 addresses in
   wallets that only read Revision 0, and with Sapling addresses after NU8.
2. **A valid address that fails at build time.** After NU8, a Sender can't fund a Sapling output
   from transparent or Ironwood funds (ZIP 219). [^zip-0219-wallets] ZIP 316 still requires the
   Sender to use the most preferred Receiver it supports. [^zip-0316-priority] For a Revision 0
   Unified Address with Sapling and transparent Receivers, paid from Ironwood funds, the two rules
   together leave no Receiver the Sender may pay. In librustzcash, input selection chooses the
   Sapling Receiver whenever the transaction version has a Sapling bundle, [^librustzcash-select]
   and the transaction builder then refuses with `SaplingPoolDeposit`. [^librustzcash-builder] The
   user sees an error for an address that looks like any other `u1` address and that also carries a
   transparent Receiver. Exchange withdrawal addresses saved before NU8 are of this kind.
3. **An address that is valid but can't be paid from these funds.** A Sapling address after NU8
   can be paid only from Sapling funds, and a Sprout address only from Sprout funds. [^zip-0211] A
   TEX Address is paid directly only from transparent funds, or from shielded funds in two
   transactions. [^zip-0320-senders]
4. **An address that has expired**, or that expires before a transaction sent now would expire.
   [^zip-0316-expiry]

No document gives a Sender the whole decision. A shared set of verdicts also lets exchanges, swap
services, explorers and wallets in any language give the same answer in the same terms, and
machine-readable test vectors let each of them check that they do.


# Privacy Implications

The procedure runs locally and needs no network access or keys, so applying it reveals nothing. Its
privacy effect is on what users are told: they learn before paying whether a payment will land
public, so a Sender can obtain the user's consent as ZIP 315 requires for any information a wallet
reveals. [^zip-0315-consent] The procedure never chooses a Receiver that ZIP 316 doesn't allow,
except that it skips a Receiver in a frozen pool or a pool closed to note creation, which no Sender
can pay (see [Frozen pools] and [Pools closed to note creation]).


# Requirements

* For any recipient string and context, the procedure returns exactly one verdict.
* A valid address is never reported as invalid because the Sender can't pay it.
* The verdict tells the Sender whether a payment lands public before the user confirms it.
* The procedure needs no network access and no keys.


# Non-requirements

* Choosing which notes to spend, fees, and transaction construction.
* Orchard-pool funds as a funding pool. See [Open issues].
* Payment heights before NU5 activation.
* How a Sender obtains and records the user's consent. That is ZIP 315's subject.
  [^zip-0315-leakage-consent]


# Specification

## Inputs

* the recipient string;
* the network, Mainnet or Testnet;
* the payment height $h$, at or above the NU5 activation height. A Sender MUST know $h$: it is
  needed for the upgrade rules and the Address Expiry Height rule. An implementation called
  without $h$ returns `cannot_verify_expiry` for an address that carries an Address Expiry Height
  (step 7.3);
* the current time $t$, if the Sender knows it. Without $t$, an address that carries an Address
  Expiry Time gets `cannot_verify_expiry` (step 7.3);
* the Sender's transaction expiry delta $\Delta$: the number of blocks it adds to $h$ to set
  `nExpiryHeight`, a whole number, 0 or more. [^zip-0203] This is the delta the Sender normally
  uses, not one chosen to fit the address: ZIP 316 forbids deriving `nExpiryHeight` from an Address
  Expiry Height, because that would reveal the address's expiry. [^zip-0316-expiry] ZIP 316 also
  requires a non-zero `nExpiryHeight` in a transaction paying an address with an Address Expiry
  Height, so the Sender MUST NOT disable expiry (`nExpiryHeight` = 0) for such a payment; any
  $\Delta \geq 0$ gives a non-zero `nExpiryHeight`. The default delta is 120 blocks since NU7, as
  ZIP 218 recommends (ZIP 203); the test vectors state $\Delta$ for every case where it matters;
* the funding pool: transparent, Sapling, or Ironwood. Ironwood is not a valid funding pool when
  $h$ is below the NU6.3 activation height;
* the pools frozen at $h$: each of the *Sapling pool*, *Orchard pool* and *Ironwood pool* whose
  freeze height, assigned by a restriction announcement the Sender follows, is at or below $h$.
  [^draft-freeze] None, while no freeze has been called (see [Frozen pools]);
* the pools closed to note creation at $h$: each of the *Sapling pool*, *Orchard pool* and
  *Ironwood pool* whose closure height (`CLOSED_TO_NOTE_CREATION_HEIGHT`) is at or below $h$.
  [^zips-1582] None, while no closure height is set (see [Pools closed to note creation]);
* the Sender's capabilities, each true or false:
  * `shielded`: it can create Sapling and Orchard-protocol outputs;
  * `tex`: it implements ZIP 320, including the two-transaction procedure for shielded funds;
  * `revision2`: it can decode Revision 2 Unified Addresses;
  * `pq`: it can create PQ outputs as specified in ZIP 273.

Activation heights are those of NU5 (ZIP 252), [^zip-0252] NU6.3 (ZIP 258) [^zip-0258] and NU8
(ZIP 280). [^zip-0280] An upgrade is *active* when $h$ is at or above its activation height on the
given network.

## Verdicts

| Verdict | Meaning |
|---|---|
| `pay` | Payable; the payment is shielded. |
| `pay_public` | Payable; the payment lands public. |
| `pay_two_steps` | Payable from shielded funds only in two transactions (ZIP 320); lands public. |
| `cannot_pay_from_these_funds` | The address is valid and current, but can't be paid from this funding pool. |
| `wallet_cannot_pay` | The address is valid, but the Sender lacks a capability needed to pay it. |
| `not_yet_payable` | The address is valid, but its Receiver can't be paid at height $h$. |
| `pool_frozen` | The address is valid, but every Receiver the Sender could pay is in a frozen pool. |
| `pool_closed` | The address is valid, but every Receiver the Sender could pay is in a pool closed to note creation. |
| `expired` | The address's expiry has passed, or would pass before the transaction expires. |
| `cannot_verify_expiry` | The address carries an expiry, and $h$ or $t$, needed to check it, is unknown. |
| `wrong_network` | The address is valid for a different network, including Regtest. |
| `unsupported_address` | The address carries a MUST-understand Metadata Item the Sender doesn't recognise. |
| `invalid` | The string doesn't decode as a Zcash address. |

A Sender MUST NOT describe an address as invalid unless the verdict is `invalid`. Verdict names are
identifiers and are not translated.

With `pay`, `pay_public` and `pay_two_steps`, the procedure also returns the Receiver chosen and the
pool the payment lands in: Ironwood, Orchard, Sapling, transparent, or PQ.

A verdict says whether a payment can be made, not whether the Sender's policy allows it. ZIP 315
says a wallet MUST NOT send funds to a transparent address unless all of the source funds come from
shielded pools, and SHOULD NOT spend transparent funds in a transaction with an external recipient
without per-transaction consent. [^zip-0315-transparent] [^zip-0315-allowed] A Sender that follows
ZIP 315 applies those rules after this procedure: `pay_public` from transparent funds is payable
under consensus, and the Sender may still decline it. See [Open issues].

## Procedure

1. Decode the recipient string as specified in the protocol specification, ZIP 316, ZIP 320 and
   ZIP 273. This includes validating every Sapling and Orchard Receiver's encoding: for Sapling, a
   valid diversifier and a $\mathsf{pk_d}$ in the prime-order subgroup other than the identity
   (‘Sapling Payment Addresses’); for Orchard, a $\mathsf{pk_d}$ that decodes and is not the
   identity (‘Orchard Raw Payment Addresses’).
   [^protocol-addresses] ZIP 316 requires Consumers to reject a Unified Address with any Item that
   fails these checks. [^zip-0316-consumers] If decoding fails, return `invalid`.
2. If the address is for a different network, return `wrong_network`. If the funding pool is
   frozen at $h$, return `cannot_pay_from_these_funds`: no transaction can spend from it.
3. **Sprout address**: return `cannot_pay_from_these_funds`. Since Canopy, only Sprout funds can
   pay it, [^zip-0211] and Sprout is not a funding pool here.
4. **P2PKH or P2SH address**: return `pay_public`, landing transparent.
5. **TEX Address**: if not `tex`, return `wallet_cannot_pay`. If the funding pool is transparent,
   return `pay_public`; otherwise return `pay_two_steps`.
6. **Sapling address**: if the *Sapling pool* is frozen at $h$, return `pool_frozen`; if it is
   closed to note creation at $h$, return `pool_closed`. If not
   `shielded`, return `wallet_cannot_pay`. If NU8 is active and the
   funding pool is not Sapling, return `cannot_pay_from_these_funds`. Otherwise return `pay`,
   landing in Sapling.
7. **Unified Address**:
   1. If it is Revision 2 and not `revision2`, return `wallet_cannot_pay`. A Sender that can't
      decode Revision 2 can't read the Metadata Items either, so it stops here.
   2. If it carries a MUST-understand Metadata Item the Sender doesn't recognise, return
      `unsupported_address`. [^zip-0316-mu]
   3. If it carries an Address Expiry Height $E_h$: if $h$ is unknown, return
      `cannot_verify_expiry`; return `expired` if $h - 1 > E_h$ (the chain height is above $E_h$),
      or if $h + \Delta > E_h$ (the transaction's `nExpiryHeight` would be above $E_h$, so it MUST
      NOT be sent). If it carries an Address Expiry Time $E_t$: if $t$ is unknown, return
      `cannot_verify_expiry`, because ZIP 316 requires the address to be treated as expired once
      $t > E_t$ and that can't be ruled out; otherwise return `expired` if $t > E_t$.
      [^zip-0316-expiry]
   4. Consider the Receivers in ZIP 316's Priority List: [^zip-0316-priority] Orchard, Sapling, PQ,
      then transparent. ZIP 273 forbids a PQ receiver next to a Sapling or transparent Receiver and
      prefers Orchard to it, [^zip-0273-receiver] so for any valid address this is Orchard, then PQ
      or Sapling, then transparent. Skip an Orchard or Sapling Receiver whose landing pool, as
      given below, is frozen or closed to note creation at $h$, as if the address didn't have it
      (see [Frozen pools] and [Pools closed to note creation]). Choose
      the first remaining Receiver the Sender supports, as follows:
      * **Orchard**: supported if `shielded`. The payment lands in the *Ironwood pool* if NU6.3 is
        active (ZIP 326), [^zip-0326] otherwise in the *Orchard pool*. Return `pay`.
      * **PQ**: if the receiver's (format 0, scheme) pair is not defined at height $h$ (only scheme
        1, Bonsai, is defined, from NU8), return `not_yet_payable`: the transaction would be
        invalid. [^zip-0273-schemes] If not `pq`, return `wallet_cannot_pay`. Otherwise return
        `pay_public`, landing as a PQ output.
      * **Sapling**: supported if `shielded`. If NU8 is not active, or the funding pool is Sapling,
        return `pay`, landing in Sapling. Otherwise ZIP 219 forbids this Sapling output, so skip
        the Sapling Receiver, as ZIP 316 requires for a Receiver another rule forbids (see
        [Sapling and transparent Receivers after NU8]). [^zip-0316-priority]
      * **P2PKH or P2SH**: return `pay_public`, landing transparent. If an Orchard or Sapling
        Receiver was skipped because the Sender is not `shielded`, or the Sapling Receiver was
        skipped under ZIP 219, the result is a *fallback*, as ZIP 316 allows.

      If a Receiver was skipped because its pool is frozen or closed, the Receiver paid is a
      *fallback*, whichever kind it is.
   5. If no Receiver remains: return `pool_frozen` if a Receiver was skipped because its pool is
      frozen; otherwise `pool_closed` if one was skipped because its pool is closed to note
      creation; otherwise `cannot_pay_from_these_funds` if the Sapling Receiver was skipped under
      ZIP 219; otherwise `wallet_cannot_pay`.

## Re-checking at build time

A verdict holds for one payment height. A Sender that checks an address when it is entered and
builds the transaction later can cross an upgrade in between: the same address can go from `pay`
landing in Sapling to `pay_public` landing transparent, or to `cannot_pay_from_these_funds`, and an
address with a PQ receiver can go from `not_yet_payable` to `pay_public`.

* A Sender MUST apply the procedure again when it builds the transaction, with the payment height
  of that transaction. It MUST NOT build from a verdict computed earlier.
* If the verdict, the Receiver or the landing pool differs from what the user was shown, the Sender
  MUST NOT send on that confirmation. It shows the new result and obtains consent again as ZIP 315
  describes. [^zip-0315-leakage-consent] This applies whichever way the change goes: a payment that
  becomes payable, or lands in a different pool, is still not the payment the user confirmed.
  It also applies when the verdict, the Receiver and the landing pool are the same but the funding
  pool has closed to note creation since the user confirmed, so the total spent from it becomes
  public (see [Pools closed to note creation]), or when the funds now come from another shielded pool
  than the one the payment lands in and didn't before, or shielded change now goes to another pool
  than Sapling or Ironwood funds came from and didn't before, so the amount crossing between the
  pools becomes public (see [User interface]).
* Consent to a public payment (`pay_public` or `pay_two_steps`) applies to the recipient string, the
  Receiver and the verdict it was given for. A Sender MUST NOT apply it to any other. ZIP 315
  allows blanket consent for some kinds of information, [^zip-0315-consent] but asks for
  per-transaction opt-in for a transfer that reveals amounts on chain; [^zip-0315-pools] this rule
  extends that to every public payment and binds it to the Receiver.
  It is meant to move to ZIP 315, as one of the cases where blanket consent is inappropriate; this
  draft will then refer to it there.
* A Sender MAY compute, for a verdict at height $h$, the next payment height above $h$ at which the
  verdict could change: the next upgrade activation height, the next freeze or closure height the
  Sender knows of, or the first height at which an Address Expiry Height comes into reach (step 7.3). This is a scheduling hint only: it says when a re-check
  becomes urgent, and MUST NOT be used to skip the re-check at build time.

Once a transaction is built, its consensus branch ID ties it to the rules on one side of the upgrade,
so a built transaction can't be mined under rules it wasn't built for. The window this section
closes is between the check and the build.

## Sapling and transparent Receivers after NU8

After NU8, ZIP 219 forbids a Sapling output funded from outside the Sapling pool. ZIP 316 says a
Sender uses the most preferred Receiver it supports, "excluding any Receiver that other rules of
transaction construction prohibit it from using for that payment". [^zip-0316-priority] So for a
Unified Address with Sapling and transparent Receivers, paid from transparent or Ironwood funds, the
Sender pays the transparent Receiver, and the payment and its amount are public: this ZIP returns
`pay_public` with *fallback* set, so the Sender can tell the user why before sending. An address
with no transparent Receiver gets `cannot_pay_from_these_funds`. (Earlier drafts returned
`cannot_pay_from_these_funds` for both, while ZIP 316 had no answer; the question was raised in
zips#1610 [^zips-1610] and ZIP 316 changed in December 2026.)

## Frozen pools

The draft ZIP for an emergency freeze of shielded pools defines a soft fork, held in reserve, that
from a pool's freeze height rejects every transaction that spends from, sends to or otherwise moves
value in that pool. [^draft-freeze] No freeze height is set on any network; one is assigned only by
a restriction announcement. That draft asks wallets not to create such transactions, not to offer a
frozen pool as a destination, and to show funds in a frozen pool as frozen. [^draft-freeze-wallets]
This ZIP applies those rules to a payment:

* Funds in a frozen pool can't pay anything (step 2).
* A Sapling or Orchard Receiver whose landing pool is frozen can't be paid by any Sender, so step
  7.4 treats the address as if it didn't have that Receiver, and pays the next Receiver the Sender
  supports. If that Receiver is transparent, the payment lands public and the Sender obtains the
  user's consent for it, as for any `pay_public` verdict.
* If no Receiver is left, the verdict is `pool_frozen`, not `wallet_cannot_pay`: no wallet could
  pay the address, so updating the wallet doesn't help.

The freeze draft's rule for miner addresses works the same way: block template software pays a
Receiver outside the frozen pools, and creates no template for a miner address that has none.
[^draft-freeze-templates]

A freeze can be announced after a user confirms a payment and before the wallet builds it. The
re-check at build time ([Re-checking at build time]) uses the pools frozen at the build height, so it
catches this.

## Pools closed to note creation

The draft in zips#1582 defines, for each of the *Sapling pool*, the *Orchard pool* and the *Ironwood
pool*, a height `CLOSED_TO_NOTE_CREATION_HEIGHT` from which no note created in that pool can ever be
spent, and proposes closing the Sapling and Orchard pools as soon as practical. [^zips-1582] It
states that a Unified Address or other payment request that can only be satisfied by creating a note
in a pool cannot be paid once that pool is closed. No closure height is set on any network. This ZIP
applies it to a payment:

* A Sapling or Orchard Receiver whose landing pool is closed can't be paid by any Sender, so step
  7.4 skips it, as for a frozen pool. Since NU6.3 an Orchard Receiver lands in the *Ironwood pool*,
  so closing the *Orchard pool* leaves it payable; closing the *Ironwood pool* does not.
* If no Receiver is left, the verdict is `pool_closed`.
* Unlike a freeze, a closure does not stop funds in the closed pool from being spent, so step 2
  doesn't apply. A transaction that spends them can't create change in that pool, so the total
  value it spends from there is public; [^zips-1582-privacy] a Sender SHOULD say so when it asks the
  user to confirm. If the pool closes between the user's confirmation and the build, the Sender
  obtains consent again ([Re-checking at build time]).
* A freeze of a pool is stronger than its closure: where both apply, the pool is treated as frozen.

The closure draft states no rule for block template software. A coinbase output can't create a note
in a closed pool either, so the reference implementation pays a miner address's next Receiver.

## User interface

* For `expired`, the Sender SHOULD suggest asking the recipient for a new address, as ZIP 316
  already recommends. [^zip-0316-expiry]
* For `pay_public` and `pay_two_steps`, the Sender obtains the user's consent before the payment, as
  ZIP 315 describes for information leakage and for transfers between pools.
  [^zip-0315-leakage-consent] [^zip-0315-pools]
* When value crosses from a shielded funding pool into another pool, the pools' value balances show
  how much crosses: the payment plus the fee when the payment lands in another pool and the change
  goes back to the funding pool; everything spent from the funding pool when the change leaves it
  too; the change alone when only the change leaves it. The Sender knows where its change goes when
  it builds the transaction, so it SHOULD show that amount, taken from the transaction it built, and
  obtain per-transaction consent, as ZIP 315 describes for transfers that reveal amounts on chain.
  [^zip-0315-pools] Where the funding pool is closed to note creation, that amount is the total
  spent, which the Sender already shows ([Pools closed to note creation]).
* For `pool_frozen`, the Sender SHOULD say that the recipient's pool is frozen, not that the address
  is wrong, and suggest asking the recipient for an address with a Receiver in a pool that isn't
  frozen. When the funding pool is frozen, it SHOULD show those funds as frozen. [^draft-freeze-wallets]
* For `pool_closed`, the Sender SHOULD say that the recipient's pool no longer accepts payments, not
  that the address is wrong, and suggest asking the recipient for a Unified Address with a Receiver
  in a pool that is still open.

## Test vectors

Test vectors are in `vectors/payability.json` in the reference implementation. Each case gives a
recipient string, the context and the expected verdict, landing pool, Receiver and fallback flag.
Addresses are taken from zcash-test-vectors where one exists, or built from their Receiver bytes;
the PQ receivers come from the ZIP 333 test vectors. [^zip-0333]
Every address with a Sapling Receiver is tested at $H - 1$, $H$ and $H + 1$ around the NU6.3 and NU8
activation heights $H$, from every funding pool this ZIP defines, where an off-by-one would turn a correct refusal
into a privacy downgrade. The same is done on Testnet at Testnet's activation heights, to catch an
implementation that uses Mainnet heights on Testnet or swaps the two tables. Every case whose
address carries an Address Expiry Height states $\Delta$, and the expiry boundary is tested with
two deltas; cases with no $h$ or no $t$ check `cannot_verify_expiry`. Each case also gives the next
height at which its verdict could change, where there is one. Cases with `freezeHeights` give the
pools frozen at $h$ as a freeze height per pool; since no freeze is set on any network, they use a
made-up height, one block before, at and after it. Cases with `closedHeights` give the pools closed
to note creation at $h$ the same way. Next to the expected result, `spentTotalPublic` marks a
payment from a pool closed to note creation and `crossingAmountPublic` a shielded payment that lands
in another pool than its funds; each is present only where it is true. Cases marked `"scope": "library"`
exercise options of the reference implementation that this ZIP doesn't define (coinbase as a
funding source, and the deprecated `allowPublicFallback` option, which has no effect); they are not
conformance cases.


# Examples

This section is non-normative. Each result below is the one the reference implementation returns, and each case is
in the test vectors. Heights are Mainnet heights; NU8 activated at height 3,685,000.

## A wallet paying a saved address across NU8

A user saved an exchange withdrawal address before NU8: a Revision 0 Unified Address with a Sapling Receiver and a
P2PKH Receiver, and no Orchard Receiver (`u1l8xunezsvhq8…`, zcash-test-vectors `unified_address` #0). Their
wallet holds only Ironwood funds.

| Payment height $h$ | Funding pool | Verdict | Lands in |
|---|---|---|---|
| 3,684,999 | Ironwood | `pay` (next possible change: 3,685,000) | Sapling |
| 3,685,000 | Ironwood | `pay_public` (*fallback*) | Transparent (P2PKH) |
| 3,685,100 | Transparent | `pay_public` (*fallback*) | Transparent (P2PKH) |
| 3,685,100 | Sapling | `pay` | Sapling |

At 3,684,999 the Sapling Receiver is the most preferred Receiver the wallet supports, and NU8 is not yet active, so
the payment is shielded. From 3,685,000, ZIP 219 forbids the wallet to fund a Sapling output from Ironwood or
transparent funds, so ZIP 316 has it skip the Sapling Receiver and pay the P2PKH Receiver: the verdict is
`pay_public`, marked as a *fallback*. The payment and its amount are public, so the wallet should say so before
sending; it can also tell the user that Sapling funds would keep the payment shielded, or that the recipient can give
an address with an Orchard Receiver. See [Sapling and transparent Receivers after NU8].

The same example shows why the procedure is run again at build time. Suppose the wallet checks the address with
$h$ = 3,684,999, the user confirms a shielded payment, and the wallet builds the transaction one block later, for
$h$ = 3,685,000. The new verdict is `pay_public` at the P2PKH Receiver: the payment would now be public, so the
wallet must not send on the earlier confirmation, and asks the user again. The "next possible change" of 3,685,000
tells it, at the first check, that this could happen.

## An address that expires

A Revision 2 address `zu…` with an Orchard Receiver carries an Address Expiry Height $E_h$ = 2,296,784
(zcash-test-vectors `unified_address_r2`). The Sender uses $\Delta$ = 120, so its transaction sets
`nExpiryHeight` = $h$ + 120.

* At $h$ = 2,296,664, `nExpiryHeight` = 2,296,784, which is not above $E_h$: the verdict is `pay`.
* At $h$ = 2,296,665, `nExpiryHeight` = 2,296,785, which is above $E_h$: the verdict is `expired`, although the chain
  has not reached $E_h$ yet. A transaction that could be mined after the address expires must not be sent.

The Sender does not shorten $\Delta$ to make the payment fit: ZIP 316 forbids deriving `nExpiryHeight` from the
address's expiry. [^zip-0316-expiry]

## A miner address across NU8

Coinbase is outside this ZIP (see [Open issues]); this example shows why it is related. A mining pool configures as
its miner address the same Unified Address as above, with a Sapling and a P2PKH Receiver.

* Before NU8, a block template can pay the block reward to the Sapling Receiver: ZIP 213 allows Sapling coinbase
  outputs. [^zip-0213]
* From height 3,685,000, a coinbase transaction MUST NOT contain Sapling outputs. [^zip-0219-coinbase] ZIP 219 asks
  block template software to reject a Sapling-only miner address, but this address also has a P2PKH Receiver. Zebra
  pays that P2PKH Receiver, [^zebra-coinbase] and the reference implementation does the same, in test vectors marked
  as outside this ZIP.

The pool's rewards then land transparent: the amount and the payout are public, they can be spent only after 100
confirmations, and they can no longer be shielded into Sapling, so the pool sweeps them into Ironwood instead.
Skipping the Sapling Receiver for the transparent one follows the same ZIP 316 rule as for wallets.
[^zip-0316-priority] A miner address with an Orchard Receiver keeps its rewards shielded: from NU6.3 they land in the
*Ironwood pool*. [^zip-0213]

# Rationale

**Why the funding pool is an input.** Since NU6.3 and NU8, the pool that funds a payment decides
whether some Receivers can be paid at all. Without it, no answer about a Sapling Receiver after NU8
is right for every Sender.

**Why a fallback to the transparent Receiver, marked as one.** ZIP 316 now excludes a Receiver that
another rule prohibits for the payment and uses the most preferred one left. [^zip-0316-priority]
When Unified Addresses were designed, the expectation was that a UA-aware Sender pays a transparent
Receiver only when it can't send to any shielded Receiver the address provides; [^zips-470] after
NU8, a Sender with no Sapling funds can't send to the Sapling Receiver, so that is the case here.
Falling back to transparent Receivers was a privacy risk, and Revision 2 exists in part because of
it, [^zip-0316-rev2] so the verdict is `pay_public` with *fallback* set: the Sender knows the payment
became public because a shielded Receiver was skipped, and can ask the user first. For address
derivation, ZIP 316 still states that a failed check MUST NOT trigger fallback to a legacy
receiver; [^zip-0316-uivk] that rule is about deriving addresses, not paying them.

**Why a PQ receiver in a Revision 0 address is accepted.** ZIP 273 forbids Producers from putting
it there, but places no rule on Consumers, [^zip-0273-receiver] and librustzcash accepts it when
decoding. [^librustzcash-pq-r0] This ZIP follows the Consumer behaviour.

**Why re-check at build time instead of trusting an expiry.** A cached verdict with an expiry
invites a wallet to trust the expiry and never notice that its own view of the height or branch was
wrong. The check is cheap next to building and broadcasting a transaction, so the rule is to run it
again every time; the next-change height is allowed only as a hint. Asking again in both directions
keeps the rule symmetric, which is simpler for implementers than an exception for changes that look
like good news.

**Why a separate verdict when the expiry can't be checked.** Without $h$ or $t$ the address may
still be current; the remedy is a synced height or a clock, not a different wallet or a new address.
`wallet_cannot_pay` would send users to update their wallet, and `expired` would send them to ask
for a new address, so neither fits. A separate verdict also lets every implementation share the
fail-closed test vectors.

**Clock error (non-normative).** Step 7.3 compares $t$ with $E_t$ exactly, as ZIP 316 does. A
Sender's clock can be wrong, and a transaction is mined some time after it is built. A Sender may
therefore treat an address as expired somewhat before $E_t$, but never after it: a slow clock that
pays after $E_t$ sends funds to an address the recipient may have stopped watching, while a fast
clock only refuses early. One reasonable margin is the transaction's own expiry window, $\Delta$
blocks (about 50 minutes at the default of 120 blocks and 25-second block spacing), since a
transaction can wait that long to be mined. The exact margin is left to wallets.

**Why expiry comes before Receiver selection.** An expired address can't be paid whatever its
Receivers, and the user's remedy (ask for a new address) is the same in every case.

**Why a closed pool gets its own verdict.** `cannot_pay_from_these_funds` tells the user that other
funds could pay; after a closure no funds can. `pool_frozen` would tell the user that the funds in
that pool are stuck, but a closed pool can still be spent from. `pool_closed` says what the user can
do: ask the recipient for an address that is still payable.


# Reference implementation

`zcash-send-guard`: TypeScript with no runtime dependencies, MIT licensed. It decodes as specified
in ZIPs 316 (Revisions 0 and 2), 320 and 273, validates Sapling and Orchard Receiver keys, and is
tested against the zcash-test-vectors for those ZIPs. Its answers for coinbase are a library
feature outside this ZIP; its `allowPublicFallback` option is deprecated and has no effect. It
takes the pools frozen at $h$ as freeze
heights per pool, and the pools closed to note creation at $h$ as closure heights per pool; the test
vectors include cases for both with made-up heights, since none is set on any network.


# Open issues

* **Orchard-pool funds as a funding pool.** ZIP 2006 lets Orchard-pool notes leave the pool
  "including across the turnstile into the *Ironwood pool*", and forbids transfers to other
  addresses within the *Orchard pool*. [^zip-2006] Can a single transaction spend Orchard-pool notes
  and pay a third party's Receiver in the *Ironwood pool*, or must the funds first be migrated
  (ZIP 318)?
* **Transparent funds paying a transparent address.** ZIP 315's Draft forbids it, [^zip-0315-transparent]
  while ZIP 320's two-transaction procedure and consensus allow it, and this ZIP returns `pay_public`.
  Should this ZIP return a separate verdict for it, or leave it to the Sender's ZIP 315 policy as now?
* **Where change goes.** ZIP 315 leaves "what pool should change go to?" as a TODO, with the proposal
  "the most recent pool already involved in the transaction". [^zip-0315-change] That choice decides
  how much a payment from shielded funds reveals ([User interface]); it belongs in ZIP 315.
* **Payment requests.** ZIP 321 payment requests with several recipients may mix verdicts. Should a
  request be payable only when every recipient is payable from the same funding pool?
* **Coinbase as a funding source.** The reference implementation also answers for block rewards (ZIPs 213, 219,
  248). It treats a TEX Address as not payable by a coinbase, because ZIP 320 requires that only funds from
  transparent inputs be sent to it. Should this ZIP cover the coinbase case normatively, given that ZIP 219 already
  asks block template software to reject Sapling-only miner addresses? The reference
  implementation pays the transparent Receiver of a Sapling and transparent miner address after NU8,
  following ZIP 316. [^zip-0316-priority]
* **Frozen pools.** The freeze draft is itself a Draft, and how restriction announcements are
  authenticated is still open there. [^draft-freeze] Should skipping a Receiver in a frozen pool be
  stated in that ZIP's requirements for wallets, or in ZIP 316, with this ZIP referring to it?
* **Pools closed to note creation.** The closure draft is itself a Draft. [^zips-1582] Should it
  state a rule for miner addresses, as the freeze draft does?


# Acknowledgements

Thanks to anggadzatma, whose review on the Zcash Community Forum led to the section on re-checking at
build time, consent bound to the Receiver, and the test vectors around activation heights; and to
acxxcxx, whose review led to the order of steps 7.1 and 7.2, failing closed without the current
time, the note on $\Delta$, the Testnet vectors, the split between this ZIP, ZIP 315 and
ZIP 316, asking again when a payment starts to cross between pools, and taking the crossing amount
from the built transaction, since change can leave the funding pool too.


# References

[^BCP14]: [Information on BCP 14 — "RFC 2119: Key words for use in RFCs to Indicate Requirement Levels" and "RFC 8174: Ambiguity of Uppercase vs Lowercase in RFC 2119 Key Words"](https://www.rfc-editor.org/info/bcp14)

[^protocol-networks]: [Zcash Protocol Specification, Version 2026.9.1. Section ‘Mainnet and Testnet’](protocol/protocol.pdf#networks)

[^protocol-addresses]: [Zcash Protocol Specification, Version 2026.9.1. Sections ‘Sapling Payment Addresses’ and ‘Orchard Raw Payment Addresses’](protocol/protocol.pdf#saplingpaymentaddrencoding)

[^zip-0203]: [ZIP 203: Transaction Expiry](zip-0203.rst)

[^zip-0211]: [ZIP 211: Disabling Addition of New Value to the Sprout Chain Value Pool](zip-0211.rst)

[^zip-0219-coinbase]: [ZIP 219: Disabling Addition of New Value to the Sapling Chain Value Pool — Consensus rules](zip-0219.md#consensusrules)

[^zip-0219-wallets]: [ZIP 219: Disabling Addition of New Value to the Sapling Chain Value Pool — Requirements for wallets and node software](zip-0219.md#requirementsforwalletsandnodesoftware)

[^zip-0213]: [ZIP 213: Shielded Coinbase](zip-0213.rst)

[^zip-0229]: [ZIP 229: Version 6 Transaction Format](zip-0229.md)

[^zip-0252]: [ZIP 252: Deployment of the NU5 Network Upgrade](zip-0252.rst)

[^zip-0258]: [ZIP 258: Deployment of the NU6.3 Network Upgrade](zip-0258.md)

[^zip-0273]: [ZIP 273: Post-Quantum Transparent Protocol](zip-0273.md)

[^zip-0273-privacy]: [ZIP 273: Post-Quantum Transparent Protocol — Privacy Implications](zip-0273.md#privacyimplications)

[^zip-0273-receiver]: [ZIP 273: Post-Quantum Transparent Protocol — Unified Address receiver](zip-0273.md#unifiedaddressreceiver)

[^zip-0273-schemes]: [ZIP 273: Post-Quantum Transparent Protocol — "One format and one scheme are defined: format 0 with scheme 1, Bonsai."](zip-0273.md)

[^zip-0280]: [ZIP 280: Deployment of the NU8 Network Upgrade](zip-0280.md)

[^zip-0315-consent]: [ZIP 315: Best Practices for Wallet Implementations — User consent](zip-0315.rst#user-consent)

[^zip-0315-leakage-consent]: [ZIP 315: Best Practices for Wallet Implementations — Obtaining user consent for information leakage](zip-0315.rst#obtaining-user-consent-for-information-leakage)

[^zip-0315-pools]: [ZIP 315: Best Practices for Wallet Implementations — Information leakage for transfers between pools](zip-0315.rst#information-leakage-for-transfers-between-pools)

[^zip-0315-allowed]: [ZIP 315: Best Practices for Wallet Implementations — Allowed transfers](zip-0315.rst#allowed-transfers)

[^zip-0315-transparent]: [ZIP 315: Best Practices for Wallet Implementations — Motivation for choices reducing linkability](zip-0315.rst#motivation-for-choices-reducing-linkability)

[^zip-0315-change]: [ZIP 315: Best Practices for Wallet Implementations — Information leakage for transfers between pools, "TODO: what pool should change go to?"](zip-0315.rst#information-leakage-for-transfers-between-pools)

[^zip-0316]: [ZIP 316: Unified Addresses and Unified Viewing Keys](zip-0316.rst)

[^zip-0316-priority]: [ZIP 316: Unified Addresses and Unified Viewing Keys — Encoding of Unified Addresses](zip-0316.rst#encoding-of-unified-addresses)

[^zip-0316-consumers]: [ZIP 316: Unified Addresses and Unified Viewing Keys — Requirements for both Unified Addresses and Unified Viewing Keys](zip-0316.rst#requirements-for-both-unified-addresses-and-unified-viewing-keys)

[^zip-0316-mu]: [ZIP 316: Unified Addresses and Unified Viewing Keys — MUST-understand Typecodes](zip-0316.rst#must-understand-typecodes)

[^zip-0316-expiry]: [ZIP 316: Unified Addresses and Unified Viewing Keys — Address Expiration Metadata](zip-0316.rst#address-expiration-metadata)

[^zip-0316-uivk]: [ZIP 316: Unified Addresses and Unified Viewing Keys — Deriving a Unified Address from a UIVK](zip-0316.rst#deriving-a-unified-address-from-a-uivk)

[^zip-0316-rev2]: [ZIP 316: Unified Addresses and Unified Viewing Keys — Revision 2 rationale on transparent fallback](zip-0316.rst#rationale-for-removing-transparent-receivers-from-zu-unified-addresses)

[^zip-0333]: [ZIP 333: Post-Quantum Transparent Key and Address Derivation](zip-0333.md)

[^zip-0320]: [ZIP 320: Defining an Address Type to which funds can only be sent from Transparent Addresses](zip-0320.rst)

[^zip-0320-senders]: [ZIP 320 — Design considerations for Senders](zip-0320.rst#design-considerations-for-senders)

[^zip-0326]: [ZIP 326: NU6.3 Consequences for Wallets — Restrictions on sending](zip-0326.md#restrictionsonsending)

[^zip-2006]: [ZIP 2006: Restricting Transfers into the Orchard Pool](zip-2006.md)

[^zips-1567]: [zcash/zips issue 1567: Guidance for wallets that meet a TEX address they can't pay](https://github.com/zcash/zips/issues/1567)

[^zips-470]: [zcash/zips issue 470, comment by str4d, 13 April 2021](https://github.com/zcash/zips/issues/470#issuecomment-818345359)

[^zips-1610]: [zcash/zips issue 1610: ZIP 316: receiver selection for a Sapling + transparent Unified Address after NU8 when the Sender holds no Sapling funds](https://github.com/zcash/zips/issues/1610)

[^zips-1582]: [zcash/zips pull request 1582: Draft ZIP: Closing the Sapling and Orchard Pools to Note Creation](https://github.com/zcash/zips/pull/1582)

[^zips-1582-privacy]: [zcash/zips pull request 1582: Draft ZIP: Closing the Sapling and Orchard Pools to Note Creation — Privacy Implications](https://github.com/zcash/zips/pull/1582)

[^draft-freeze]: [Draft ZIP: Emergency Freeze of Shielded Pools](draft-alchemydc-emergency-shielded-pool-freeze.md)

[^draft-freeze-wallets]: [Draft ZIP: Emergency Freeze of Shielded Pools — Requirements for wallets](draft-alchemydc-emergency-shielded-pool-freeze.md#requirementsforwallets)

[^draft-freeze-templates]: [Draft ZIP: Emergency Freeze of Shielded Pools — Mempool and block templates](draft-alchemydc-emergency-shielded-pool-freeze.md#mempoolandblocktemplates)

[^zebra-coinbase]: [Zebra, zebra-rpc/src/methods/types/transaction.rs, coinbase receiver choice, at commit 14f7cd7](https://github.com/ZcashFoundation/zebra/blob/14f7cd7bb176b89594dc5903b8fd1bbc3b97469f/zebra-rpc/src/methods/types/transaction.rs#L336-L361)

[^librustzcash-select]: [librustzcash, zcash_client_backend/src/data_api/wallet/input_selection.rs, at commit f6d0b0d](https://github.com/zcash/librustzcash/blob/f6d0b0d/zcash_client_backend/src/data_api/wallet/input_selection.rs)

[^librustzcash-builder]: [librustzcash, zcash_primitives/src/transaction/builder.rs, `Error::SaplingPoolDeposit`, at commit f6d0b0d](https://github.com/zcash/librustzcash/blob/f6d0b0d/zcash_primitives/src/transaction/builder.rs)

[^librustzcash-pq-r0]: [librustzcash, components/zcash_address/src/kind/unified.rs, `is_permitted_data_typecode`, at commit f6d0b0d](https://github.com/zcash/librustzcash/blob/f6d0b0d/components/zcash_address/src/kind/unified.rs)
