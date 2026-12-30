// Prints vectors/rebuild.json: build-time re-check cases any implementation can be checked against.
// Each case is the same payment before and after a rebuild; expect.askAgain and expect.reason come
// from shouldAskAgain (src/rebuild.ts), the same way make-vectors.ts fills expect from checkRecipient.
// A short table of the before/after verdicts is written to stderr for review; only stdout is the file.

import { shouldAskAgain, type Side } from "./rebuild.ts";
import { checkRecipient, ACTIVATION } from "./guard.ts";
import { encodeUnified } from "./decode.ts";
import { base58CheckEncode, bech32Encode, unhex } from "./primitives.ts";

// Receiver bytes from zcash-test-vectors (ZIP 316 unified_address), as in make-vectors.ts.
const ORCHARD = unhex("d4714ee761d1ae823b6972152e20957fefa3f6e3129ea4dfb0a9e98703a63dab929589d6dc51c970f935b3");
const SAPLING = unhex("d8ef8293d26de832e7193f296ba1922d90f122c6135bc231eebd91efdb03b1a8606771cd4fd6480574d43e");
const P2PKH = unhex("7bb83570b8fae146e03c5331a020b1e0892f631d");
const t = { typecode: 0, data: P2PKH };
const s = { typecode: 2, data: SAPLING };
const o = { typecode: 3, data: ORCHARD };

// A mainnet t1 P2PKH address (version 0x1cb8) from a 20-byte hash.
const t1 = (hash: Uint8Array) => base58CheckEncode(Uint8Array.from([0x1c, 0xb8, ...hash]));
const T1_A = t1(P2PKH);
const T1_B = t1(unhex("1111111111111111111111111111111111111111"));
const T1_C = t1(unhex("2222222222222222222222222222222222222222"));

const used = (address: string) => ({ address, fresh: false });
const fresh = (address: string) => ({ address, fresh: true });

// Addresses under test.
const UA_PS = "u1l8xunezsvhq8fgzfl7404m450nwnd76zshscn6nfys7vyz2ywyh4cc5daaq0c7q2su5lqfh23sp7fkf3kt27ve5948mzpfdvckzaect2jtte308mkwlycj2u0eac077wu70vqcetkxf"; // R0 UA, P2PKH + Sapling (zcash-test-vectors unified_address #0)
const UA_TSO = encodeUnified("u", "main", [t, s, o]); // R0 UA, P2PKH + Sapling + Orchard
const T1 = "t1V9mnyk5Z5cTNMCkLbaDwSskgJZucTLdgW"; // t1 P2PKH (zcash-test-vectors zip_0320 #0)
const ZS = bech32Encode("zs", SAPLING, "bech32"); // Sapling zs1

const NU8 = ACTIVATION.nu8.main;
const AFTER = 3_700_000; // comfortably after NU8 on mainnet
const FREEZE = 3_700_050; // a made-up Ironwood freeze height (none is set on any network), as payability.json does
const CLOSE = 3_700_050; // a made-up closure height (none is set on any network), as payability.json does

// A default transaction: one recipient output, one shielded change output, a 10000-zat fee, spending from T1_A.
const build = (over: Partial<Side["build"]> = {}): Side["build"] => ({ tIn: [T1_A], recipientOutputs: 1, changeOutputs: 1, tChange: [], fee: 10000, ...over });

interface RebuildCase { name: string; address: string; before: Side; after: Side; }

// Each case changes exactly one thing across the rebuild, so expect.reason is unambiguous.
const specs: RebuildCase[] = [
  {
    name: "P2PKH + Sapling UA from Ironwood, rebuilt across NU8: pay (Sapling) becomes pay_public (its transparent receiver)",
    address: UA_PS,
    before: { context: { network: "main", height: NU8 - 1, funds: "ironwood" }, build: build() },
    after: { context: { network: "main", height: NU8, funds: "ironwood" }, build: build() },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from Sapling, Ironwood frozen at the build height: Receiver falls back orchard -> sapling",
    address: UA_TSO,
    before: { context: { network: "main", height: FREEZE - 1, funds: "sapling", freezeHeights: { ironwood: FREEZE } }, build: build() },
    after: { context: { network: "main", height: FREEZE, funds: "sapling", freezeHeights: { ironwood: FREEZE } }, build: build() },
  },
  {
    name: "t1 from transparent, same context, fee raised: re-check only",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ fee: 10000 }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ fee: 50000 }) },
  },
  {
    name: "t1 from transparent, same context, fee lowered: re-check only",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ fee: 10000 }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ fee: 5000 }) },
  },
  {
    name: "t1 from transparent, rebuild pulls in a UTXO from a new transparent address: ask again",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tIn: [T1_A] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tIn: [T1_A, T1_B] }) },
  },
  {
    name: "t1 from transparent, UTXOs reshuffled among addresses already in the payment: re-check only",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tIn: [T1_A, T1_B] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tIn: [T1_B, T1_A] }) },
  },
  {
    name: "t1 from transparent, one extra change output: re-check only",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changeOutputs: 1 }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changeOutputs: 2 }) },
  },
  {
    name: "t1 from transparent, change moves from shielded to a used transparent address not in the payment: ask again",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tChange: [] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tChange: [used(T1_B)] }) },
  },
  {
    name: "t1 from transparent, change moves from shielded to an address already spent from: re-check only",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tChange: [] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tChange: [used(T1_A)] }) },
  },
  {
    name: "t1 from transparent, change moves from shielded to a fresh transparent address: re-check only",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tChange: [] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tChange: [fresh(T1_B)] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from transparent, change moves from shielded to an address already spent from: ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tChange: [] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tChange: [used(T1_A)] }) },
  },
  {
    name: "t1 from transparent, rebuild spends from an address the payment only sent change to: ask again",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tChange: [used(T1_B)] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tIn: [T1_A, T1_B], tChange: [used(T1_B)] }) },
  },
  {
    name: "t1 from transparent, a fresh change address replaces another transparent one: re-check only",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tChange: [fresh(T1_B)] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tChange: [fresh(T1_C)] }) },
  },
  {
    name: "t1 from transparent, a used change address replaces another transparent one: ask again",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tChange: [fresh(T1_B)] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tChange: [used(T1_C)] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from Ironwood, change moves from shielded to a fresh transparent address: ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "ironwood" }, build: build({ tIn: [], tChange: [] }) },
    after: { context: { network: "main", height: AFTER, funds: "ironwood" }, build: build({ tIn: [], tChange: [fresh(T1_B)] }) },
  },
  {
    name: "t1 from Ironwood, change moves from shielded to a fresh transparent address: ask again",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "ironwood" }, build: build({ tIn: [], tChange: [] }) },
    after: { context: { network: "main", height: AFTER, funds: "ironwood" }, build: build({ tIn: [], tChange: [fresh(T1_B)] }) },
  },
  {
    name: "t1 from transparent, one extra recipient output: ask again",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ recipientOutputs: 1 }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ recipientOutputs: 2 }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from Sapling funds, Sapling closes before the build: the total spent is now public, ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: CLOSE - 1, funds: "sapling", closedHeights: { sapling: CLOSE } }, build: build({ tIn: [] }) },
    after: { context: { network: "main", height: CLOSE, funds: "sapling", closedHeights: { sapling: CLOSE } }, build: build({ tIn: [] }) },
  },
  {
    name: "t1 from Ironwood funds, Ironwood closes before the build: the total spent is now public, ask again",
    address: T1,
    before: { context: { network: "main", height: CLOSE - 1, funds: "ironwood", closedHeights: { ironwood: CLOSE } }, build: build({ tIn: [] }) },
    after: { context: { network: "main", height: CLOSE, funds: "ironwood", closedHeights: { ironwood: CLOSE } }, build: build({ tIn: [] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA, Sapling closes, funds from Ironwood: the payment doesn't touch Sapling, re-check only",
    address: UA_TSO,
    before: { context: { network: "main", height: CLOSE - 1, funds: "ironwood", closedHeights: { sapling: CLOSE } }, build: build({ tIn: [] }) },
    after: { context: { network: "main", height: CLOSE, funds: "ironwood", closedHeights: { sapling: CLOSE } }, build: build({ tIn: [] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from Sapling funds, Sapling already closed when confirmed, rebuilt with a higher fee: re-check only",
    address: UA_TSO,
    before: { context: { network: "main", height: CLOSE, funds: "sapling", closedHeights: { sapling: CLOSE } }, build: build({ tIn: [], fee: 10000 }) },
    after: { context: { network: "main", height: CLOSE + 1, funds: "sapling", closedHeights: { sapling: CLOSE } }, build: build({ tIn: [], fee: 15000 }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA, funds switch from Ironwood to Sapling: the amount crossing into Ironwood is now public, ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "ironwood" }, build: build({ tIn: [] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [] }) },
  },
  {
    name: "Sapling zs1 before NU8, funds switch from Sapling to Ironwood: the amount crossing into Sapling is now public, ask again",
    address: ZS,
    before: { context: { network: "main", height: NU8 - 1, funds: "sapling" }, build: build({ tIn: [] }) },
    after: { context: { network: "main", height: NU8 - 1, funds: "ironwood" }, build: build({ tIn: [] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA, funds switch from Sapling to Ironwood: nothing crosses any more, re-check only",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [] }) },
    after: { context: { network: "main", height: AFTER, funds: "ironwood" }, build: build({ tIn: [] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from Sapling funds, crossing when confirmed, rebuilt with a higher fee: re-check only",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], fee: 10000 }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], fee: 15000 }) },
  },
  {
    name: "t1, funds switch from Ironwood to Sapling: the amount was public already, re-check only",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "ironwood" }, build: build({ tIn: [] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA, funds switch from Ironwood to a closed Sapling pool: the total spent and the amount crossing are both public now, ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: CLOSE, funds: "ironwood", closedHeights: { sapling: CLOSE } }, build: build({ tIn: [] }) },
    after: { context: { network: "main", height: CLOSE, funds: "sapling", closedHeights: { sapling: CLOSE } }, build: build({ tIn: [] }) },
  },
  // The pool change goes to. Sapling and Ironwood funds only; the payment is the same on both sides.
  {
    name: "P2PKH + Sapling + Orchard UA from Sapling funds, crossing when confirmed, change moves from Sapling to Ironwood: everything spent now crosses, ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["sapling"] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["ironwood"] }) },
  },
  {
    name: "Sapling zs1 from Sapling funds, change moves from Sapling to Ironwood: only the change crosses, ask again",
    address: ZS,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["sapling"] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["ironwood"] }) },
  },
  {
    name: "t1 from Sapling funds, change moves from Sapling to Ironwood: ask again",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["sapling"] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["ironwood"] }) },
  },
  {
    name: "t1, funds switch from Ironwood to Sapling and change still goes to Ironwood: it now leaves the funding pool, ask again",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "ironwood" }, build: build({ tIn: [], changePools: ["ironwood"] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["ironwood"] }) },
  },
  {
    name: "t1 from Ironwood funds before NU8, change moves from Ironwood to Sapling: ask again",
    address: T1,
    before: { context: { network: "main", height: NU8 - 1, funds: "ironwood" }, build: build({ tIn: [], changePools: ["ironwood"] }) },
    after: { context: { network: "main", height: NU8 - 1, funds: "ironwood" }, build: build({ tIn: [], changePools: ["sapling"] }) },
  },
  {
    name: "t1 from Sapling funds, one of two change outputs moves to Ironwood: ask again",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changeOutputs: 2, changePools: ["sapling"] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changeOutputs: 2, changePools: ["sapling", "ironwood"] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from Sapling funds, change moves back from Ironwood to Sapling: the payment amount is now public, ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["ironwood"] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["sapling"] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from Sapling funds, change going to Ironwood when confirmed, rebuilt with a higher fee: re-check only",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["ironwood"], fee: 10000 }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["ironwood"], fee: 15000 }) },
  },
  {
    name: "t1 from transparent, change moves from a transparent address to Ironwood: re-check only",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tChange: [fresh(T1_C)], changePools: [] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changePools: ["ironwood"] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from Sapling funds, Sapling closes and change moves to Ironwood: the total spent is reported first, ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: CLOSE - 1, funds: "sapling", closedHeights: { sapling: CLOSE } }, build: build({ tIn: [], changePools: ["sapling"] }) },
    after: { context: { network: "main", height: CLOSE, funds: "sapling", closedHeights: { sapling: CLOSE } }, build: build({ tIn: [], changePools: ["ironwood"] }) },
  },
  // changePools on one side only: ask again, unless the side that has it settles it.
  {
    name: "P2PKH + Sapling + Orchard UA from Sapling funds, change goes to Ironwood after the rebuild, its pool when confirmed unknown: ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["ironwood"] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from Sapling funds, change goes to Sapling when confirmed, its pool after the rebuild unknown: ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["sapling"] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from Sapling funds, change goes to Sapling after the rebuild, its pool when confirmed unknown: the payment amount is now public, ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["sapling"] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from Sapling funds, change goes to Ironwood when confirmed, its pool after the rebuild unknown: the payment amount is now public, ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["ironwood"] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [] }) },
  },
  // Transparent funds paying a shielded receiver: only change into the pool the payment lands in hides the payment amount.
  {
    name: "P2PKH + Sapling + Orchard UA from transparent, the inputs now match exactly and no change is left: the payment amount is now public, ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tIn: [T1_A, T1_B], changePools: ["ironwood"] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tIn: [T1_A], changeOutputs: 0, changePools: [] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from transparent, change below dust is dropped into the fee: the payment amount is now public, ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changePools: ["ironwood"], fee: 10000 }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changeOutputs: 0, changePools: [], fee: 10600 }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from transparent before NU8, the change to Ironwood now goes to Sapling: the payment amount is now public, ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: NU8 - 1, funds: "transparent" }, build: build({ changePools: ["ironwood"] }) },
    after: { context: { network: "main", height: NU8 - 1, funds: "transparent" }, build: build({ changePools: ["sapling"] }) },
  },
  {
    name: "Sapling zs1 from transparent before NU8, the change to Sapling now goes to Ironwood: the payment amount is now public, ask again",
    address: ZS,
    before: { context: { network: "main", height: NU8 - 1, funds: "transparent" }, build: build({ changePools: ["sapling"] }) },
    after: { context: { network: "main", height: NU8 - 1, funds: "transparent" }, build: build({ changePools: ["ironwood"] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from transparent, change to a transparent address stays and the change to Ironwood is dropped: the payment amount is now public, ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changeOutputs: 2, tChange: [fresh(T1_C)], changePools: ["ironwood"] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tChange: [fresh(T1_C)], changePools: [] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from transparent, change moves from Ironwood to a fresh transparent address: the change is reported first, ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changePools: ["ironwood"] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ tChange: [fresh(T1_C)], changePools: [] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from transparent, no change when confirmed, some to Ironwood after the rebuild: re-check only",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changeOutputs: 0, changePools: [] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changePools: ["ironwood"] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from transparent, no change when confirmed, rebuilt with a higher fee: re-check only",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changeOutputs: 0, changePools: [], fee: 10000 }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changeOutputs: 0, changePools: [], fee: 15000 }) },
  },
  {
    name: "t1 from transparent, change to Ironwood is dropped: every amount was public already, re-check only",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changePools: ["ironwood"] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changeOutputs: 0, changePools: [] }) },
  },
  // The same with changePools on one side only, or on neither.
  {
    name: "P2PKH + Sapling + Orchard UA from transparent, change goes to Ironwood when confirmed, its pool after the rebuild unknown: ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changePools: ["ironwood"] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build() },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from transparent, no shielded change after the rebuild, its pool when confirmed unknown: ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build() },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changeOutputs: 0, changePools: [] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from transparent, change goes to Ironwood after the rebuild, its pool when confirmed unknown: re-check only",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build() },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changePools: ["ironwood"] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from transparent, no shielded change when confirmed, its pool after the rebuild unknown: re-check only",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changeOutputs: 0, changePools: [] }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build() },
  },
  {
    name: "t1 from transparent, no shielded change after the rebuild, its pool when confirmed unknown: every amount was public already, re-check only",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build() },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ changeOutputs: 0, changePools: [] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from transparent, changePools on neither side, rebuilt with a higher fee: re-check only",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ fee: 10000 }) },
    after: { context: { network: "main", height: AFTER, funds: "transparent" }, build: build({ fee: 15000 }) },
  },
  // Shielded funds paying into another pool: the amount that crosses is public, so again only change into the pool the
  // payment lands in hides the payment amount.
  {
    name: "P2PKH + Sapling + Orchard UA from Sapling funds, the inputs now match exactly and the change to Ironwood is gone: the payment amount is now public, ask again",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["ironwood"] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changeOutputs: 0, changePools: [] }) },
  },
  {
    name: "Sapling zs1 from Ironwood funds before NU8, change moves back from Sapling to Ironwood: the payment amount is now public, ask again",
    address: ZS,
    before: { context: { network: "main", height: NU8 - 1, funds: "ironwood" }, build: build({ tIn: [], changePools: ["sapling"] }) },
    after: { context: { network: "main", height: NU8 - 1, funds: "ironwood" }, build: build({ tIn: [], changePools: ["ironwood"] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from Sapling funds, the inputs now match exactly and the change to Sapling is gone: the payment amount was public already, re-check only",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["sapling"] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changeOutputs: 0, changePools: [] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from Sapling funds, part of the change to Ironwood moves back to Sapling: re-check only",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changeOutputs: 2, changePools: ["ironwood"] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changeOutputs: 2, changePools: ["sapling", "ironwood"] }) },
  },
  {
    name: "P2PKH + Sapling + Orchard UA from Ironwood funds, the inputs now match exactly and no change is left: the payment stays in its pool, re-check only",
    address: UA_TSO,
    before: { context: { network: "main", height: AFTER, funds: "ironwood" }, build: build({ tIn: [], changePools: ["ironwood"] }) },
    after: { context: { network: "main", height: AFTER, funds: "ironwood" }, build: build({ tIn: [], changeOutputs: 0, changePools: [] }) },
  },
  {
    name: "Sapling zs1 from Sapling funds, change moves back from Ironwood to Sapling: the payment doesn't cross, re-check only",
    address: ZS,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["ironwood"] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["sapling"] }) },
  },
  {
    name: "t1 from Sapling funds, change moves back from Ironwood to Sapling: the payment was public already, re-check only",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["ironwood"] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["sapling"] }) },
  },
  {
    name: "Sapling zs1 from Sapling funds, change goes to Sapling after the rebuild, its pool when confirmed unknown: re-check only",
    address: ZS,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["sapling"] }) },
  },
  {
    name: "Sapling zs1 from Sapling funds, change goes to Ironwood when confirmed, its pool after the rebuild unknown: re-check only",
    address: ZS,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["ironwood"] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [] }) },
  },
  {
    name: "t1 from Sapling funds, change goes to Sapling after the rebuild, its pool when confirmed unknown: the payment was public already, re-check only",
    address: T1,
    before: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [] }) },
    after: { context: { network: "main", height: AFTER, funds: "sapling" }, build: build({ tIn: [], changePools: ["sapling"] }) },
  },
];

const cases = specs.map((c) => ({ name: c.name, address: c.address, before: c.before, after: c.after, expect: shouldAskAgain(c.address, c.before, c.after) }));

// Review table (stderr): confirm each rebuild changes what its name says.
const show = (address: string, ctx: Side["context"]) => { const v = checkRecipient(address, ctx); return `${v.verdict}/${v.lands ?? "-"}/${v.receiver ?? "-"}`; };
for (const c of cases) {
  process.stderr.write(`${c.expect.askAgain ? "ASK " : "ok  "} ${c.expect.reason}\n     before ${show(c.address, c.before.context)}  after ${show(c.address, c.after.context)}  | ${c.name}\n`);
}

const description =
  "Build-time re-check vectors (draft ZIP Recipient Payability, section \"Re-checking at build time\"). " +
  "Each case is the same payment to one recipient before and after a rebuild. before/after each carry a payability " +
  "context (as in payability.json) and a build: tIn is the set of transparent input addresses whose UTXOs are spent, " +
  "recipientOutputs and changeOutputs are the output counts, tChange lists every transparent address change is sent to " +
  "(empty when all change is shielded), changePools is the set of shielded pools change is sent to " +
  "(optional; an absent changePools means unknown), fee is in zatoshi. In tChange, fresh is true only if the address was never seen on " +
  "chain and never given to anyone; a wallet that isn't sure says false. expect.askAgain is whether the Sender must obtain " +
  "the user's consent again (ZIP 315), and expect.reason is the first change that requires it. A Sender asks again when " +
  "the verdict, the Receiver or the landing pool changes (the draft's current rule), when the funds' pool has closed to " +
  "note creation since the user confirmed, so the total spent becomes public (context.closedHeights, as in payability.json), " +
  "when a shielded payment now takes its funds from another pool than the one it lands in and didn't before, so the amount crossing between pools becomes public, " +
  "when a transparent input comes from an " +
  "address not in before.tIn, when change goes to an address that isn't fresh and is in neither before.tIn nor " +
  "before.tChange, when before.tChange is empty and after.tChange isn't (unless transparent funds pay a transparent " +
  "receiver, so the change amount was public already), when a recipient output is added or removed, when Sapling or Ironwood funds pay and shielded change " +
  "goes to another pool than context.funds and didn't before, so its amount becomes public (with changePools on one side only, " +
  "unless that side shows that no change leaves after the rebuild or that some already did before; with it on neither side, never), or when transparent funds, or shielded funds from another pool, pay a shielded receiver and no change " +
  "goes to the pool the payment lands in, where before some did, so the payment amount becomes public (with changePools on one side only, " +
  "unless that side shows that some still does after the rebuild or that none did before; with it on neither side, never); a changed fee, " +
  "extra shielded change outputs, a fresh change address replacing another transparent one, and reshuffling UTXOs among " +
  "addresses in before.tIn need only a re-check. " +
  "Confirming a higher fee is a separate cost step, not covered " +
  "here. expect is generated by shouldAskAgain in src/rebuild.ts, so matching it shows agreement with that implementation, " +
  "not an independent check of the rule. The fee, count and transparent-address rules are being moved into a ZIP 315 issue; see https://forum.zcashcommunity.com/t/60330.";

console.log(JSON.stringify({ description, source: "https://github.com/cryppit/zcash-send-guard", cases }, null, 2));
