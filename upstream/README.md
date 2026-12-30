# Upstream-format payability vectors

Test vectors in the format of [zcash-test-vectors](https://github.com/zcash/zcash-test-vectors): a JSON file whose
first row says where it came from and whose second row names the columns, and a Rust file of `const` test vectors.
Any wallet or library can check itself against them without depending on this package.

```
python3 upstream/payability_vectors.py                              # writes upstream/test-vectors/{json,rust,zcash}/
python3 -m unittest discover -s upstream -p 'test_*.py'             # the generator's own tests
node --test test/upstream.test.ts                                   # this library against every row
```

Python 3, standard library only. `rustfmt` formats the Rust output when it is installed.

## The two sets

**`receiver_pools`** (159 addresses). For each address: can it receive in `legacy_transparent`, `pq_transparent`,
`sapling`, `orchard`, `ironwood`? The pool types and the mapping follow librustzcash's `can_receive_as` as unified in
[zcash/librustzcash#3792](https://github.com/zcash/librustzcash/pull/3792) (draft, head `0289eedb0`): an Orchard
receiver can receive in Orchard and Ironwood, a Sapling receiver in Sapling, a P2PKH or P2SH receiver and a TEX
address in legacy transparent, a post-quantum receiver in post-quantum transparent, and an unknown receiver in none.
On librustzcash `main` at `7c48add`, `zcash_address`'s `has_receiver_of_type` answers false for an Orchard receiver
and `IRONWOOD`, while `zcash_keys`'s `can_receive_as` answers true; #3792 makes them agree.

| Example | legacy_transparent | pq_transparent | sapling | orchard | ironwood |
|---|---|---|---|---|---|
| `u1l8xun…` (unified_address #0: P2PKH + Sapling) | true | false | true | false | false |
| a TEX address | true | false | false | false | false |
| a `tu` address with only a PQ receiver | false | true | false | false | false |

**`nu8_payment_pool`** (459 rows, 27 addresses: one per address prefix and receiver combination, without expiry
metadata). For each address, network, payment height and funding pool: the pool the payment lands in, or `none` and
why. Heights are one block before, at and after the NU6.3 and NU8 activation heights, on Mainnet and Testnet. The
funding pools are legacy transparent, Sapling and Ironwood (no Ironwood funds before NU6.3). The Sender supports every
receiver type. The rules are steps 4 to 7 of the draft ZIP in [`zip/`](../zip/).

| Address | Height | Funds | Lands in | Reason |
|---|---|---|---|---|
| `u1l8xun…` (P2PKH + Sapling) | 3,684,999 | Ironwood | `sapling` | `ok` |
| `u1l8xun…` | 3,685,000 (NU8) | Ironwood | `legacy_transparent` | `ok` |
| `u1l8xun…` | 3,685,000 | Sapling | `sapling` | `ok` |
| a Sapling-only `u1…` | 3,685,000 | Ironwood | `none` | `sapling_needs_sapling_funds` |
| an Orchard-only `u1…` | 3,428,142 | transparent | `orchard` | `ok` |
| the same | 3,428,143 (NU6.3) | transparent | `ironwood` | `ok` |
| a PQ-only `tu1…` | 3,684,999 | Ironwood | `none` | `pq_not_yet_active` |
| a TEX address | any | Ironwood | `legacy_transparent` | `tex_two_transactions` |

A Sapling receiver that can't be funded after NU8 is skipped and the address's transparent receiver, if it has one,
is paid, as [ZIP 316](https://zips.z.cash/zip-0316) now requires (we asked in
[zcash/zips#1610](https://github.com/zcash/zips/issues/1610)). Until 30 Dec 2026 these rows said `none`,
`sapling_needs_sapling_funds`; 12 rows changed. Coinbase is not covered.

## Where the inputs come from

- `sources/unified_address.json`, `sources/unified_address_r2.json`, `sources/zip_0320.json`: copied unchanged from
  zcash-test-vectors at commit `6a87933` (dual MIT / Apache-2.0 licensed; `sources/LICENSE-MIT.zcash-test-vectors`).
  Their receiver columns (`p2pkh_bytes`, `sapling_raw_addr`, …) say which receivers each address has, so the generator
  never decodes an address.
- `sources/extra.json`: nine addresses those files don't have (P2SH + Sapling, PQ receivers, a Sapling `zs1`, Testnet
  forms), taken from this library's `vectors/payability.json`, where they were built from upstream receiver bytes.
  Their receivers are declared by construction; `test/upstream.test.ts` checks them with the decoder.

## Checking both ways

The generator and this library are separate implementations. `test/upstream.test.ts` runs the library on every row
and fails on any difference; a deliberately altered row makes it fail. These vectors have not been submitted to
zcash-test-vectors.
