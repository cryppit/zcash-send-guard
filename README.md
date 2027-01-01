# zcash-send-guard

**Can this Zcash address be paid from the money I'm about to spend, and where will the payment land?**

Since NU6.3 and NU8, a valid Zcash address isn't always payable. The answer depends on the address, the chain height,
the pool your funds are in, and what your wallet can build:

- a Sapling `zs1` address can only be paid from Sapling funds since NU8;
- an older `u1` address with Sapling and transparent receivers can't be paid from Ironwood funds after NU8: ZIP 219
  forbids funding the Sapling receiver, and ZIP 316 forbids skipping it. librustzcash wallets currently fail at build
  time (`SaplingPoolDeposit`) for an address that looks like any other (zcash/librustzcash issue 3788, fix proposed in
  PR 3789);
- a TEX address is paid directly only from transparent funds, or in two steps from shielded funds;
- a `tu` address with only a post-quantum receiver needs a wallet that can write post-quantum outputs;
- a Revision 2 address can carry an expiry height or time.

## The problem

```mermaid
flowchart LR
    A["User pastes an address<br/>u1... with Sapling + transparent receivers"] --> B["Wallet picks the Sapling receiver<br/>(ZIP 316: most preferred it supports)"]
    B --> C{"Funds are in Ironwood,<br/>chain is past NU8"}
    C -->|"without Send Guard"| D["ZIP 219 forbids funding Sapling<br/>from outside Sapling"]
    D --> E["Transaction fails at build time<br/>SaplingPoolDeposit: a confusing error,<br/>after the user pressed send"]
    C -->|"with Send Guard"| F["checkRecipient(address, context)<br/>before the user presses send"]
    F --> G["pay_public to the transparent receiver<br/>(ZIP 316 skips the Sapling receiver),<br/>with a plain message to confirm first"]
```

The same happens to a `zs1` address paid from Ironwood or transparent funds, to a TEX address paid from shielded funds
by a wallet without ZIP 320, to a post-quantum-only address paid by a wallet that can't write PQ outputs, and to an
address whose expiry has passed. Each looks like any other valid address until the send fails.

## How a verdict is decided

```mermaid
flowchart TD
    S["Address + context<br/>network, height, funds, sender features"] --> D{"Decodes?<br/>checksum, lengths, receiver keys on the curve"}
    D -->|no| INV["invalid"]
    D -->|yes| N{"Right network?"}
    N -->|no| WN["wrong_network"]
    N -->|yes| V{"Wallet reads Revision 2<br/>(zu/tu) addresses?"}
    V -->|no| WCP0["wallet_cannot_pay"]
    V -->|yes| U{"Unknown MUST-understand<br/>metadata? (ZIP 316)"}
    U -->|yes| UA["unsupported_address"]
    U -->|no| K{"Expiry checkable?<br/>height given for an expiry height,<br/>time given for an expiry time"}
    K -->|no| CVE["cannot_verify_expiry"]
    K -->|yes| X{"Expired at this height<br/>or time?"}
    X -->|yes| EXP["expired"]
    X -->|no| R["Take receivers in preference order:<br/>Orchard, post-quantum, Sapling, transparent"]
    R --> H{"Payable at this height?<br/>(PQ scheme defined, NU8 active)"}
    H -->|no| NYP["not_yet_payable"]
    H -->|yes| W{"Can this wallet write<br/>that kind of output?"}
    W -->|"no, try the next receiver"| R
    W -->|"no receiver left"| WCP["wallet_cannot_pay"]
    W -->|yes| F{"Allowed from these funds?<br/>ZIP 219 Sapling rule, ZIP 320 TEX,<br/>ZIP 326/2006 Orchard to Ironwood"}
    F -->|no| CP["cannot_pay_from_these_funds"]
    F -->|"yes, shielded"| PAY["pay<br/>+ where it lands"]
    F -->|"yes, transparent"| PUB["pay_public"]
    F -->|"TEX from shielded funds"| TWO["pay_two_steps"]
```

Simplified: a bare transparent, Sapling, TEX or Sprout address goes through the same steps with its one receiver. A
receiver that another rule forbids for this payment is skipped, and the next one is tried: after NU8 a Sapling receiver
that can't be paid from these funds (ZIP 219) gives way to the address's transparent receiver, as
[ZIP 316](https://zips.z.cash/zip-0316) requires since December 2026. Without a transparent receiver the answer is
`cannot_pay_from_these_funds`. Before 3.0.0 the library refused here unless `sender.allowPublicFallback` was set; that
option now has no effect.

These rules live in seven ZIPs (211, 219, 273, 316, 320, 326, 2006). `zcash-send-guard` puts them in one function,
with no dependencies, no network calls and no keys.

```ts
import { checkRecipient, whoCanPay } from "zcash-send-guard";

checkRecipient("u1l8xunezsvhq8fgzfl7404m450nwnd76zshscn6nfys7vyz2ywyh4cc5daaq0c7q2su5lqfh23sp7fkf3kt27ve5948mzpfdvckzaect2jtte308mkwlycj2u0eac077wu70vqcetkxf", {
  network: "main",
  height: 3_690_000,
  funds: "ironwood",
});
// {
//   verdict: "pay_public", lands: "transparent", receiver: "p2pkh", public: true, memo: false, fallback: true,
//   skipped: [{ receiver: "sapling", reason: "funds_not_allowed" }],
//   rule: "ZIP 219, ZIP 316",
//   message: "Since NU8 this address's Sapling receiver can't be paid from shielded (Ironwood) funds, so the
//             payment goes to its transparent receiver and will be public. Confirm before sending."
// }
```

That address is the first ZIP 316 test vector in zcash-test-vectors.

## Install

```
npm install zcash-send-guard
```

Node.js 18 or later, or any modern browser. No dependencies. Both `import` and `require` work.

## Verdicts

| Verdict | Meaning |
|---|---|
| `pay` | Payable; the payment is shielded |
| `pay_public` | Payable; the amount and recipient are visible on chain |
| `pay_two_steps` | TEX from shielded funds: two transactions (ZIP 320) |
| `cannot_pay_from_these_funds` | Valid address, but not payable from this pool |
| `wallet_cannot_pay` | Valid address, but this wallet lacks a needed feature |
| `not_yet_payable` | Valid address, but its receiver isn't payable at this height |
| `pool_frozen` | Valid address, but every receiver this wallet could pay is in a frozen pool |
| `pool_closed` | Valid address, but every receiver this wallet could pay is in a pool closed to new notes |
| `expired` | The address's expiry height or time has passed, or a payment sent now could confirm after it |
| `cannot_verify_expiry` | The address expires, and the height or current time needed to check it wasn't given |
| `wrong_network` | A Mainnet address on Testnet, or the reverse |
| `unsupported_address` | Carries a MUST-understand rule this software doesn't know |
| `invalid` | Not a Zcash address |

A wallet that can't pay an address should never call it "invalid". Only `invalid` means invalid.

**Check again when you build the transaction.** A verdict holds for one payment height, and an upgrade can change it
between the moment a user enters an address and the moment you build. Run `checkRecipient` again with the height of
the transaction you are building; if the verdict, the receiver or the landing pool changed, show the new result and ask
the user again, whichever way it changed. `recheckAt`, when present, is the next height at which the verdict could
change. Use it to know when a re-check is urgent, never to skip one.

**Say what becomes public.** A `pay` verdict can still reveal an amount. `spentTotalPublic: true` means the funds are in
a pool closed to note creation, so the total spent from it is public. `crossingAmountPublic: true` means the payment
lands in another shielded pool than its funds, so the amount crossing between the pools is public. That is the payment
plus the fee only when the change goes back to the funds' pool; when the change goes to the landing pool too, it is
everything spent from the funds' pool (librustzcash sends the change of a Sapling to Ironwood payment to Ironwood). The
message says so; show the amount on the confirmation screen, taken from the transaction you built, not from the payment
and the fee. (Pointed out by acxxcxx.)

## Context

```ts
interface SendContext {
  network: "main" | "test";
  height?: number;        // block the payment will be mined in; omitted = latest rules, and an address with an
                          // expiry height gets cannot_verify_expiry
  time?: number;          // unix seconds; omitted = an address with an expiry time gets cannot_verify_expiry
  expiryDelta?: number;   // nExpiryHeight = height + expiryDelta: a whole number, 0 or more (default 120 since NU7,
                          // ZIP 203); ignored for coinbase
  funds: "transparent" | "sapling" | "ironwood" | "coinbase";
  sender?: {
    shielded?: boolean;            // can build shielded outputs (false for many exchanges and hardware wallets)
    tex?: boolean;                 // implements ZIP 320
    revision2?: boolean;           // reads zu/tu addresses
    pq?: boolean;                  // can write post-quantum outputs (ZIP 273)
    allowPublicFallback?: boolean; // deprecated, no effect since 3.0.0: ZIP 316 now pays the transparent
                                   // receiver when a Sapling receiver can't be funded after NU8
  };
  freezeHeights?: {       // from freeze announcements you follow (draft ZIP "Emergency Freeze of Shielded Pools");
    sapling?: number;     // a pool is frozen from its height on; omitted = nothing frozen, as on every network today
    orchard?: number;
    ironwood?: number;
  };
  closedHeights?: {       // pools closed to note creation (draft ZIP "Closing the Sapling and Orchard Pools to Note
    sapling?: number;     // Creation"): nothing can be paid into a pool from its height on, but its funds can still be
    orchard?: number;     // spent; omitted = nothing closed, as on every network today
    ironwood?: number;
  };
}
```

`whoCanPay(address, context)` returns the verdict for each funding pool, so an interface can show it before the user
picks which funds to spend.

**Frozen pools.** No freeze is set on any network. If one is ever called, pass its height in `freezeHeights`. Funds in
a frozen pool can't pay anything (`cannot_pay_from_these_funds`). A receiver whose pool is frozen is skipped as if the
address didn't have it, and the next one is paid with `fallback: true`. If none is left, the verdict is `pool_frozen`:
no wallet could pay it, so tell the user the pool is frozen, not that the address is wrong. A future freeze height
shows up in `recheckAt`.

**Pools closed to new notes.** A draft ZIP would close the Sapling and Orchard pools to note creation; no closure
height is set on any network. Pass one in `closedHeights` to see its effect. A receiver whose pool is closed is skipped
as above, and if none is left the verdict is `pool_closed`. Funds in a closed pool can still pay, but no change can go
back into that pool, so the message says the total spent from it will be public. Since NU6.3 an Orchard receiver lands
in Ironwood, so closing the Orchard pool leaves it payable. A freeze of the same pool wins over its closure.

## For mining pools

Since NU8, whether a pool can pay a miner depends on the height and on the pool where the pool's funds sit. Zebra 8
checks the pool's own `miner_address`. The same check helps for the miners' payout addresses.

```js
const { checkRecipient, checkPayoutBatch, minerAddressFromUsername } = require("zcash-send-guard");

// At login: is the address in the Stratum username payable from the pool's funds?
const address = minerAddressFromUsername(workerName);            // "<address>.<worker>" -> "<address>"
checkRecipient(address, { network: "main", height, funds: "ironwood" });

// Before paying out: split the batch into recipients payable from the pool's funds and recipients to hold.
// `twoSteps` lists the payable TEX recipients that need two transactions from shielded funds (ZIP 320).
const { pay, twoSteps, held } = checkPayoutBatch(amounts, { network: "main", height, funds: "ironwood" });

// For the block template's miner address (coinbase rules of ZIPs 213, 219, 248):
checkRecipient(minerAddress, { network: "main", height, funds: "coinbase" });
```

`funds: "coinbase"` applies the block-reward rules:
- no Sapling outputs from NU8 (ZIP 219);
- Orchard receivers land in Ironwood from NU6.3 (ZIP 213);
- post-quantum outputs only in a v7 coinbase from NU8 (ZIP 248);
- no TEX, because a TEX address must receive only funds spent from transparent inputs (ZIP 320).

For a unified address with Sapling and transparent receivers after NU8, it pays the transparent receiver, as Zebra 8
does. A transparent block reward is public, matures after 100 blocks, and must be shielded before it can be spent.
The draft ZIP doesn't cover coinbase; skipping the Sapling receiver follows ZIP 316, as for any other payment. Example: a pool configures the miner
address `u1…` with a Sapling and a P2PKH receiver. Before NU8 its block rewards could go to Sapling; from block
3,685,000 they go to the P2PKH receiver, in public, and the pool sweeps them into Ironwood after 100 blocks, since it
can no longer shield them into Sapling.

The package ships a CommonJS build (`dist/cjs`) and an ES module build (`site/lib`). Build both with `npm run build`.

## When a send fails: an outdated app

From v5 on, every transaction names the network upgrade it was built for (its consensus branch ID). After an upgrade
activates, a node refuses transactions built for the previous one, so an app that missed the upgrade fails every send.
The errors users see are raw node text, for example `incorrect consensus branch id` (an old Zkool build after NU7) or
`transaction did not pass consensus validation: transaction uses an incorrect consensus branch id` (an SDK that predates
NU8). Nothing was sent, but the user can't tell that.

```ts
import { explainSendError, checkTxUpgrade } from "zcash-send-guard";

explainSendError({ error: rawErrorFromTheNode });
// { code: "outdated_app", message: "This app needs an update before it can send. Your ZEC is safe: the network
//   refused the transaction, so nothing was sent." }

explainSendError({ error: rawErrorFromTheNode, txHex, network: "main", height: tipHeight + 1 });
// adds: "It built the transaction for NU7, but the network has been on NU8 since block 3,685,000."
//       appUpgrade: "NU7", networkUpgrade: "NU8"

checkTxUpgrade(txHex, { network: "main", height: tipHeight + 1 });
// Before sending: { ok: false, txUpgrade: "NU7", networkUpgrade: "NU8", message: "..." }
```

Show the plain message first and the raw node error under it, smaller: users read the first, and support and
developers search for the second. (Suggested by Dpeluola, who logs what Zcash users run into.)

`checkTxUpgrade` is for the case with no error at all: a send that stays on "Sending..." because the server dropped a
transaction built for an old upgrade. Checking before sending turns that into a clear message. It reads only the
transaction's first 12 bytes. v4 and older transactions don't carry a branch ID, but NU7 and NU8 accept only v5, v6
and v7, so from NU7 on it answers `ok: false` for them (an app that still builds v4 has failed every send since block
3,543,405); under NU6.3 it answers `ok: null`.
An error it doesn't recognize gets `code: "unknown"` and `message: null`, so the app can show the raw error rather than a
guess. The upgrade heights it knows are Mainnet NU6.3, NU7 and NU8, and Testnet NU6.3, NU7 and NU8.

### Will this signed transaction be accepted?

`checkTxAcceptance` checks everything the header decides, for the block a transaction would go into (`height` is the
tip + 1): the transaction version the upgrade accepts (NU7: v5 and v6; NU8: v5, v6 and v7), the version group ID, the
consensus branch ID and the expiry height. A wallet whose send went from "Sent" to "Failed", or the app behind a
hardware or air-gapped signer, can run it on the signed transaction without broadcasting it.

```ts
import { checkTxAcceptance } from "zcash-send-guard";

checkTxAcceptance(signedTxHex, { network: "main", height: tipHeight + 1 });
// A v5 transaction signed for NU7, checked after NU8:
// { ok: false, version: 5, txUpgrade: "NU7", networkUpgrade: "NU8", expiryHeight: 3679921,
//   problems: [{ code: "wrong_upgrade", message: "This app needs an update ... on NU8 since block 3,685,000." },
//              { code: "expired", message: "The transaction expired at block 3,679,921, so it can never be mined. ..." }],
//   message: <the first problem's message>, unchecked: ["signatures and proofs", ...] }
```

`ok: true` means these checks passed, not that the transaction will be mined: `unchecked` lists what it doesn't look
at (signatures and proofs, whether the coins it spends exist and are unspent, the fee and the rest of the body). The
problem codes are `format_not_accepted`, `wrong_version_group`, `wrong_upgrade`, `expired` and `expiry_too_high`.
It needs the whole transaction (64 bytes or more: a cut-off header is an error, not a pass), and a header that is no
Zcash format, such as a pasted txid, is an error too.

`explainSendError` also reads Zebra's other refusals for these causes, as nodes and light-wallet servers pass them on:
`transaction version 4 not supported by the network upgrade Nu8` (`outdated_app`: the app builds the retired v4
format), `transaction version 7 not supported by the network upgrade Nu7` (`node_behind`: the server's node hasn't
reached NU8, so another server will take it), `transaction has wrong consensus branch id for block network upgrade`
(`outdated_app`), `invalid consensus branch id` (`node_behind` when the transaction is given and names an upgrade
this module knows, since the node is the one that doesn't know it; otherwise `unknown`). Given the transaction and the
height, an `incorrect` or `wrong consensus branch id` refusal of a transaction built for the upgrade the network is on is
`node_behind` too: the server's node is still on an older upgrade (syncing, stuck, or on a chain that stopped there),
so another server will take it. Without the transaction it stays `outdated_app`, the common case. The other refusals: `expiry Height(…) must be less
than the maximum …` (`bad_transaction`), and `transaction must not be mined at a block … greater than its expiry …` or `best chain tip has
reached transaction expiry height` (`expired`).

## Re-checking at build time

A verdict holds for one payment height. A wallet that checks an address when the user enters it and builds the
transaction later can cross an upgrade, a freeze or a closure in between, and a rebuild can change which UTXOs are spent
or where change goes. `shouldAskAgain` compares the payment the user confirmed with the one about to be sent and says
whether the user must be asked again (ZIP 315 consent) or a silent re-check is enough.

```ts
import { shouldAskAgain } from "zcash-send-guard";

const build = { tIn: [], recipientOutputs: 1, changeOutputs: 1, tChange: [], fee: 10000 };
shouldAskAgain(address,
  { context: { network: "main", height: 3684999, funds: "ironwood" }, build },  // what the user confirmed
  { context: { network: "main", height: 3685000, funds: "ironwood" }, build }); // what is about to be sent
// For a u1 address with Sapling and transparent receivers, NU8 activates in between:
// { askAgain: true, reason: "verdict changed" }
```

It asks again, and returns the first reason found, when:

- the verdict, the Receiver or the landing pool changes;
- the pool the funds are in has closed to note creation since the user confirmed, so no change can go back into it and
  the total spent from it becomes public (the verdict marks this with `spentTotalPublic: true`);
- the funds now come from another shielded pool than the one the payment lands in, and didn't before, so the amount
  crossing between the pools becomes public (the verdict marks this with `crossingAmountPublic: true`);
- a transparent input comes from an address the confirmed payment didn't spend from;
- change goes to a transparent address that isn't fresh and wasn't in the confirmed payment;
- transparent change appears where all change was shielded, unless transparent funds pay a transparent receiver (then
  every amount was public already);
- a recipient output is added or removed;
- Sapling or Ironwood funds pay and shielded change now goes to another pool than the funds came from, and didn't
  before, so the change shows in the pools' value balances (set `changePools` in `Build`, the set of shielded pools
  change goes to; with it on one side only, the user is asked unless that side settles it, and with it on neither
  side this rule never fires).

A different fee, extra shielded change, a fresh change address replacing another one, and reshuffling UTXOs among
addresses already spent from need only a re-check. A higher fee still has to be confirmed as a cost; that step is the
wallet's and isn't covered here. In `tChange`, `fresh: true` means the address was never seen on chain or given to
anyone; a wallet that isn't sure passes `false`, and the user is asked.

The verdict, Receiver, landing-pool and closure rules are in the draft ZIP. The input, change and output rules were
agreed in the forum review of the draft ([t/60330](https://forum.zcashcommunity.com/t/60330)) and are ahead of its text.
Contributed by acxxcxx in pull requests #1, #2 and #3.

## Payment links (ZIP 321)

A `zcash:` payment link (ZIP 321) asks a wallet to build one transaction paying one or more addresses, with amounts,
memos, labels and messages. `parsePaymentRequest` reads one and says exactly what it asks for, or refuses it with every
problem found. `checkPaymentRequest` then gives each payment the same verdict as `checkRecipient`.

```ts
import { parsePaymentRequest, checkPaymentRequest } from "zcash-send-guard";

parsePaymentRequest("zcash:u1…?amount=0.25&memo=T3JkZXIgMTA0Mg&label=Corner%20Shop");
// { ok: true, payments: [{ index: 0, address: "u1…", zatoshis: 25000000n, amount: "0.25",
//   memo: Uint8Array(10), memoText: "Order 1042", label: "Corner Shop", message: null, other: [] }], notes: [] }

checkPaymentRequest(link, { network: "main", height: tipHeight + 1, funds: "transparent" });
// { request, payments: [{ payment, verdict, memoLost }], totalZatoshis, payable, notes }
```

A link is refused where ZIP 321 says it must be, or where wallets built on librustzcash's zip321 crate refuse it, and
each problem says which. librustzcash is the stricter of the two in a few places: it reads only a lowercase `zcash:`
and lowercase parameter names, every parameter needs `=`, empty query items are refused, every `req-` parameter is
refused (so a ZIP 321 `req-asset` Custom Asset link is refused too), and a zero amount to a transparent address is
refused. Unknown parameters without `req-` are ignored, as ZIP 321 says, and listed in `notes`; a name that only differs
in case from a real one (`AMOUNT=5`) gets its own note, because wallets ignore it silently. `memoLost` is set when the
link has a memo but the payment would go to a receiver that can't carry one. `payable` is true only when the link is
valid, asks for at least one payment, the amounts add up to at most 21,000,000 ZEC, and every payment can be made from
these funds.

The browser page `site/link.html` does the same: paste a link, pick the funds, see each payment. Labels and messages
are whatever the link's maker wrote, so the page shows them apart from the address and marks them as unchecked.
Cases come from ZIP 321 (zcash/zips 7b9e678) and librustzcash's zip321 tests (790911f7cc), in `test/zip321.test.ts`.

## CLI

```
npx zcash-send-guard <address> [--network main|test] [--height N] [--funds transparent|sapling|ironwood|coinbase] [--json]
```

Without `--funds`, it prints the verdict for each funding pool.

## The ZIP

[`zip/draft-anirudh-recipient-payability.md`](zip/draft-anirudh-recipient-payability.md) is a draft ZIP that specifies
the procedure and the verdicts. For an address whose Sapling receiver can't be funded after NU8, it pays the
transparent receiver (`pay_public`, `fallback: true`), as ZIP 316 now says (we asked in
[zcash/zips#1610](https://github.com/zcash/zips/issues/1610)); with no transparent receiver it returns
`cannot_pay_from_these_funds`. How a wallet asks for the user's consent is left to ZIP 315. It also applies the wallet rules of the draft ZIP for an
emergency freeze of shielded pools: no frozen pool as a destination, and frozen funds shown as frozen; and those of the
draft ZIP closing pools to note creation: no closed pool as a destination. The payability draft hasn't been submitted, and it has no ZIP number; the
ZIP Editors assign numbers.

## Vectors

[`vectors/payability.json`](vectors/payability.json) (schema 2) holds the expected verdict, landing pool, receiver and
fallback flag for 531 cases, and `recheckAt` where one applies. Next to `expect`, each case also gives the address's
`receivers` in preference order, the `branchId` at its height, whether the chosen receiver carries a `memo`, and
`skipped`: each receiver passed over and why (116 cases). 24 cases add a ZIP 321 `request` with a memo and `memoLost`
(true in 5). Every case whose address has an expiry height states its
`expiryDelta`, so no default is assumed. Addresses come from zcash-test-vectors where one exists, or are built from its
receiver bytes.
Every address with a Sapling receiver is tested one block before, at, and one block after the NU6.3 and NU8
activation heights, from every funding pool. Any implementation in any language can be checked against it.
106 cases set `freezeHeights` (with a made-up freeze height, since none is set on any network): each freeze of Sapling,
Ironwood or both from every funding pool, one block before, at and after the freeze height, and the Orchard pool's
freeze before NU6.3. 108 cases set `closedHeights` the same way (5 of them with a freeze as well), including the Orchard
pool's closure before NU6.3 and after it.
129 cases carry `"scope": "library"`: the 125 coinbase cases and the 4 that pass the deprecated `allowPublicFallback`
(they now give the same answers as without it). They test this library's own answers and are not conformance cases for
the draft ZIP; the other 402 are. Each coinbase case that pays a fallback receiver carries a `note` naming every reason a
receiver was skipped: a frozen pool, a closed pool, or the Sapling receiver that can't be paid after NU8 (ZIP 219, ZIP
316). In 3.0.0, 24 conformance cases changed from `cannot_pay_from_these_funds` to `pay_public` at the transparent
receiver.

Next to `expect`, `spentTotalPublic` (24 cases) and `crossingAmountPublic` (46 cases) say what becomes public beyond the
verdict: the total spent from a pool closed to note creation, and the amount crossing between pools when a shielded
payment lands in another pool than its funds. Each is present only where it is true; 3 cases carry both.

[`vectors/rebuild.json`](vectors/rebuild.json) holds 66 before/after rebuild cases with the expected `askAgain` and
reason (see "Re-checking at build time"). Their expected results are generated by `shouldAskAgain`, so matching them
shows agreement with this implementation, not an independent check of the rule.

## Upstream-format vectors

[`upstream/`](upstream/) has the same rules as vectors in the [zcash-test-vectors](https://github.com/zcash/zcash-test-vectors)
format (JSON and Rust): which pools each address can receive in, and where a payment lands around NU6.3 and NU8. They
are generated from the receiver columns of zcash-test-vectors without decoding any address, and this library is
checked against every row.

## Tests

```
node --test test/*.test.ts     # Node 22.18+ (runs the TypeScript directly)
```

Decoding is checked against zcash-test-vectors: all 60 ZIP 316 Revision 2 vectors and the Revision 0 vectors, which
are re-encoded byte for byte, plus the ZIP 320 vectors and the ZIP 333 post-quantum receivers. The fixtures were taken
from zcash-test-vectors master `6a87933`.

Sapling and Orchard receiver keys are validated as the protocol spec requires: a Sapling key must be a point in the
prime-order subgroup and its diversifier must be valid; an Orchard key must decode and not be the identity. This uses
BigInt curve code (BLAKE2s, Jubjub, Pallas) with no dependencies. During development it agreed with the noble-curves
Jubjub implementation on 300 random diversifiers and 300 random point encodings.

## Limits

- Orchard-pool funds aren't a funding pool here yet. See "Open questions" in the draft ZIP.
- Regtest addresses are reported as `wrong_network`.
- Zebra uses a v6 coinbase at heights with lockbox disbursements, where a post-quantum coinbase output can't be
  written. The guard doesn't model those heights.
- This library checks addresses, and with `checkTxUpgrade` reads a transaction's header. It doesn't build, sign or send
  transactions.

## Security

See [SECURITY.md](SECURITY.md). Please report problems privately first.

MIT licence.
