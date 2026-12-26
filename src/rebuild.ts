// Build-time re-check for recipient payability (draft ZIP "Recipient Payability", section
// "Re-checking at build time"). A Sender re-runs checkRecipient when it builds the transaction;
// this decides whether the difference from what the user confirmed needs their consent again
// ("ask again"), or only a silent re-check.
//
// The rule, as agreed on the Zcash Community Forum (topic 60330, posts #22–#27) and in the review of
// cryppit/zcash-send-guard#1:
//   Ask again when what the payment reveals changes — the verdict, the Receiver, or the landing
//   pool (the draft's current rule) — or when the rebuild reveals more about the user:
//   - the total spent becomes public: the funds' pool closed to note creation in between, so no
//     change can go back into it (topic 60330, post #31: closures are left to this check, which
//     must compare what becomes public, not only the verdict, Receiver and pool);
//   - the amount crossing between pools becomes public: the rebuild takes the funds from another
//     shielded pool than the one the payment lands in, where before it didn't (posts #33–#35);
//   - a transparent input from an address the confirmed payment didn't spend from;
//   - change to a used transparent address that is not in the confirmed payment;
//   - transparent change, to any address, when the confirmed payment had none, unless the change amount
//     was public already (transparent funds paying a transparent receiver);
//   - a recipient-facing output added or removed;
//   - shielded change that goes to another pool than the Sapling or Ironwood funds came from, where
//     before it didn't: the pools' value balances then show it (posts #40–#43);
//   - the payment amount becomes public: transparent funds, or shielded funds from another pool, pay a
//     shielded receiver, and no change goes to the pool the payment lands in any more, where before
//     some did (posts #44–#51).
//   A lower or higher fee, extra shielded change outputs, a fresh change address replacing another
//   transparent one, and reshuffling UTXOs among addresses already spent from reveal nothing more, so
//   a re-check is enough.
//
// Only the privacy consent is decided here. Confirming a higher fee is a separate cost step that
// lives outside this function: "the fee never asks again" does not mean "the fee is never confirmed".
//
// The fee, count and transparent-address rules are ahead of the written draft (they are being
// moved into a ZIP 315 issue); vectors/rebuild.json freezes the rule so any implementation can be
// checked against it, the same way vectors/payability.json does for checkRecipient.

import { checkRecipient, type SendContext } from "./guard.ts";

/** A transparent address change is sent to. */
export interface ChangeAddress {
  address: string;
  /**
   * True only if the address was never seen on chain and never given to anyone, so it has no history to link.
   * A wallet that isn't sure says false, and the user is asked.
   */
  fresh: boolean;
}

/**
 * The transaction facts a rebuild can change that bear on consent. Counts are split into the
 * recipient's outputs and the sender's own change, because only the former reveals more about the
 * recipient.
 */
export interface Build {
  /** Transparent input addresses whose UTXOs are spent. A new entry links more of the user's history. */
  tIn: string[];
  /** Outputs paying the recipient. */
  recipientOutputs: number;
  /** The sender's own change outputs, shielded and transparent. The count alone never asks again. */
  changeOutputs: number;
  /** Every transparent address change is sent to, fresh or not; empty when all change is shielded. */
  tChange: ChangeAddress[];
  /**
   * The set of shielded pools change is sent to; empty when there is no shielded change. A wallet that fills this in
   * does so on both sides: a side without it is unknown, and the user is asked unless the other side settles it.
   */
  changePools?: ("sapling" | "orchard" | "ironwood")[];
  /** The fee in zatoshi. Never a reason to ask again here; confirming a higher cost is the caller's separate step. */
  fee: number;
}

/** One side of a rebuild: the payability inputs (context) and the transaction facts. */
export interface Side {
  context: SendContext;
  build: Build;
}

export type AskAgainReason =
  | "verdict changed"
  | "receiver changed"
  | "landing pool changed"
  | "the total spent is now public"
  | "the amount crossing between pools is now public"
  | "a new transparent address is linked"
  | "change is now public"
  | "a recipient output was added or removed"
  | "change now leaves the funding pool"
  | "the payment amount is now public"
  | "nothing that needs consent changed";

export interface AskAgain {
  askAgain: boolean;
  /** The first reason found, in the order the rule checks them; the "nothing…" reason when none applies. */
  reason: AskAgainReason;
}

/** The parts of the verdict consent is bound to (draft ZIP: the verdict, the Receiver, the landing pool), and whether it pays publicly. */
function confirmed(address: string, ctx: SendContext) {
  const v = checkRecipient(address, ctx);
  return { verdict: v.verdict, receiver: v.receiver ?? null, lands: v.lands ?? null, public: v.public === true, spentTotalPublic: v.spentTotalPublic === true, crossingAmountPublic: v.crossingAmountPublic === true };
}

/**
 * Whether shielded change goes to another pool than the Sapling or Ironwood funds came from; `unknown` when
 * changePools isn't filled in. Only for Sapling and Ironwood funds: transparent inputs are public already.
 */
function changeLeaves({ context: { funds }, build }: Side, unknown: boolean): boolean {
  if (funds !== "sapling" && funds !== "ironwood") return false;
  return build.changePools?.some((pool) => pool !== funds) ?? unknown;
}

/** Whether some change goes to the pool the payment lands in; `unknown` when changePools isn't filled in. */
function changeJoins({ build }: Side, lands: string | null, unknown: boolean): boolean {
  return build.changePools?.some((pool) => pool === lands) ?? unknown;
}

/**
 * Does a rebuild of a payment to `address` need the user's consent again?
 *
 * Compares the payment the user confirmed (`before`) with the one about to be sent (`after`), both
 * paying the same recipient string. Returns the first reason that forces an "ask again", or that
 * nothing that needs consent changed. The recipient string is the same on both sides because a
 * change of recipient is a different payment, not a rebuild of this one.
 */
export function shouldAskAgain(address: string, before: Side, after: Side): AskAgain {
  const b = confirmed(address, before.context);
  const a = confirmed(address, after.context);

  if (a.verdict !== b.verdict) return { askAgain: true, reason: "verdict changed" };
  if (a.receiver !== b.receiver) return { askAgain: true, reason: "receiver changed" };
  if (a.lands !== b.lands) return { askAgain: true, reason: "landing pool changed" };
  // The same payment can reveal more with the same verdict: once the funds' pool is closed to note creation, no change
  // goes back into it, so the total spent from it is public. Only that direction asks; becoming private reveals less.
  if (a.spentTotalPublic && !b.spentTotalPublic) return { askAgain: true, reason: "the total spent is now public" };
  // Likewise when the rebuild takes the funds from another shielded pool: the payment lands in the same place, but its
  // value now crosses between pools, and their value balances show how much.
  if (a.crossingAmountPublic && !b.crossingAmountPublic) return { askAgain: true, reason: "the amount crossing between pools is now public" };

  // Spending from an address says more than sending change to it: it ties the address and its history to the
  // other inputs. So a new input is compared only with the addresses the confirmed payment spent from, while
  // change may go to any address the confirmed payment already showed.
  const spent = new Set(before.build.tIn);
  const shown = new Set([...before.build.tIn, ...before.build.tChange.map((c) => c.address)]);
  const newChange = after.build.tChange.filter((c) => !shown.has(c.address));
  if (after.build.tIn.some((addr) => !spent.has(addr)) || newChange.some((c) => c.fresh !== true)) {
    return { askAgain: true, reason: "a new transparent address is linked" };
  }

  // Transparent change where there was none makes the change amount public, whatever the address. When transparent
  // funds pay a shielded receiver it gives away the payment amount too: before, only the total entering the pool
  // showed. If transparent funds pay a transparent receiver, every amount was public already.
  const amountsPublic = before.context.funds === "transparent" && b.public;
  if (before.build.tChange.length === 0 && after.build.tChange.length > 0 && !amountsPublic) {
    return { askAgain: true, reason: "change is now public" };
  }

  if (after.build.recipientOutputs !== before.build.recipientOutputs) {
    return { askAgain: true, reason: "a recipient output was added or removed" };
  }

  // Change that goes back into the funds' pool is hidden; change to another pool shows in the pools' value balances, on
  // its own or, when the payment leaves too, as part of everything spent. The verdict can't tell: checkRecipient doesn't
  // see the change. Checked last, so filling in changePools never replaces another reason.
  const known = before.build.changePools !== undefined || after.build.changePools !== undefined;
  if (known && changeLeaves(after, true) && !changeLeaves(before, false)) {
    return { askAgain: true, reason: "change now leaves the funding pool" };
  }

  // When a shielded payment comes from transparent funds or crosses from another pool, the total entering the landing
  // pool is public, so only change into that pool hides how much of it is the payment. It can go elsewhere, back to the
  // funding pool included, or be dropped: the inputs match exactly, or it is dust and goes to the fee.
  const entryPublic = a.crossingAmountPublic || (after.context.funds === "transparent" && a.verdict === "pay");
  if (known && entryPublic && changeJoins(before, a.lands, true) && !changeJoins(after, a.lands, false)) {
    return { askAgain: true, reason: "the payment amount is now public" };
  }

  // A higher or lower fee, extra shielded change outputs, and reshuffling UTXOs among addresses already
  // spent from reveal nothing more: a re-check is enough, no new consent. The caller still confirms
  // a higher fee as a cost.
  return { askAgain: false, reason: "nothing that needs consent changed" };
}
