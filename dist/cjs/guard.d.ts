import { type Network } from "./decode.ts";
/** The pool funding the payment, or "coinbase" for a block reward (the miner address in a block template). */
export type Funds = "transparent" | "sapling" | "ironwood" | "coinbase";
export type Lands = "ironwood" | "orchard" | "sapling" | "transparent" | "pq";
/** A pool the emergency freeze draft can freeze (zcash/zips PR 1540). */
export type FreezablePool = "sapling" | "orchard" | "ironwood";
/** A pool the draft ZIP "Closing the Sapling and Orchard Pools to Note Creation" can close (zcash/zips PR 1582). */
export type ClosablePool = "sapling" | "orchard" | "ironwood";
export type ReceiverKind = "orchard" | "pq" | "sapling" | "sprout" | "p2pkh" | "p2sh" | "tex";
export type VerdictCode = "pay" | "pay_public" | "pay_two_steps" | "cannot_pay_from_these_funds" | "wallet_cannot_pay" | "not_yet_payable" | "pool_frozen" | "pool_closed" | "expired" | "cannot_verify_expiry" | "wrong_network" | "unsupported_address" | "invalid";
export interface SenderCapabilities {
    /** Can build shielded (Sapling and Orchard-protocol) outputs. Exchanges and hardware wallets often can't. Default true. */
    shielded?: boolean;
    /** Implements ZIP 320: pays TEX addresses, from shielded funds in two transactions. Default true. */
    tex?: boolean;
    /** Reads ZIP 316 Revision 2 (`zu`/`tu`) addresses. Default true. */
    revision2?: boolean;
    /** Can write post-quantum outputs (ZIP 273). Default true. */
    pq?: boolean;
    /**
     * @deprecated No effect since 3.0.0. ZIP 316 now requires the transparent receiver of a Unified Address when the
     * Sapling receiver can't be paid from these funds after NU8 (ZIP 219), so the guard always returns `pay_public`
     * with `fallback: true` for that case. Kept so existing callers still compile.
     */
    allowPublicFallback?: boolean;
}
export interface SendContext {
    network: Network;
    /**
     * Height of the block the transaction is expected to be mined in. Omitted: the latest rules apply, and an address
     * with an expiry height gets `cannot_verify_expiry`, since its expiry can't be ruled out.
     */
    height?: number;
    /**
     * Current Unix time in seconds, for address expiry times. Omitted: an address with an expiry time gets
     * `cannot_verify_expiry`, since its expiry can't be ruled out.
     */
    time?: number;
    /**
     * The sender's transaction expiry delta in blocks: nExpiryHeight = height + expiryDelta (ZIP 203). A whole number,
     * 0 or more (0 still sets an expiry; only nExpiryHeight = 0 disables it). Default 120, the default since NU7 (ZIP 203,
     * ZIP 218). Ignored for coinbase, whose nExpiryHeight is its own height.
     */
    expiryDelta?: number;
    funds: Funds;
    sender?: SenderCapabilities;
    /**
     * Freeze heights from the restriction announcements the wallet follows (draft ZIP "Emergency Freeze of Shielded
     * Pools"). A pool is frozen from its height on: nothing can be spent from it, sent to it or moved in it. Omitted: no
     * pool is frozen, as on every network today. With no `height`, a pool that has a freeze height counts as frozen.
     */
    freezeHeights?: Partial<Record<FreezablePool, number>>;
    /**
     * Heights from which pools are closed to note creation (draft ZIP "Closing the Sapling and Orchard Pools to Note
     * Creation"). From its height no note can be created in a pool, so nothing can be paid into it, but its funds can
     * still be spent, with no change back into it. Omitted: no pool is closed, as on every network today. With no
     * `height`, a pool that has a closure height counts as closed. A freeze of the same pool is stronger and wins.
     */
    closedHeights?: Partial<Record<ClosablePool, number>>;
}
/** Why a receiver of a Unified Address was passed over (Verdict.skipped). */
export type SkipReason = "pool_frozen" | "pool_closed" | "sender_cannot_build" | "funds_not_allowed" | "coinbase_not_allowed";
export interface Verdict {
    verdict: VerdictCode;
    lands?: Lands;
    receiver?: ReceiverKind;
    /** The amount and the recipient's output are visible on chain. */
    public?: boolean;
    /** The payment can carry a memo. */
    memo?: boolean;
    /**
     * The funds are in a pool closed to note creation, so no change can go back into it and the total spent from it is
     * visible on chain. Set only then; transparent funds, public anyway, don't set it.
     */
    spentTotalPublic?: boolean;
    /**
     * A shielded payment that lands in another pool than its funds, so the amount crossing between the pools is visible in
     * their value balances. With the change back in the funds' pool that is the payment plus the fee. Set only on `pay`:
     * other payments are public anyway. Can be set together with `spentTotalPublic`.
     */
    crossingAmountPublic?: boolean;
    /** A more preferred receiver in the Unified Address was skipped (because its pool is frozen or closed, the sender
     *  can't build shielded outputs, or after NU8 its Sapling receiver can't be paid from these funds: ZIP 219, ZIP 316). */
    fallback?: boolean;
    /**
     * Unified Addresses: each receiver passed over before the one this verdict is about (or all of them, when none can be
     * paid), in preference order, with the reason. Receivers after the chosen one are never reached and aren't listed.
     * Absent when nothing was passed over.
     */
    skipped?: {
        receiver: ReceiverKind;
        reason: SkipReason;
    }[];
    /** The ZIP rule(s) behind the verdict. */
    rule: string;
    /** One or two plain sentences for the user. */
    message: string;
    expiryHeight?: number;
    expiryTime?: number;
    /**
     * A scheduling hint: the next payment height at which this verdict could change (an upgrade activation, a freeze
     * height in `freezeHeights`, a closure height in `closedHeights`, or the address's expiry height coming into reach). It tells a wallet when a re-check becomes urgent, never when one
     * becomes unnecessary: the check must still be run again when the transaction is built. Absent when no height was
     * given, when no change is scheduled in these rules, or when the verdict can't change with height.
     */
    recheckAt?: number;
}
/** Activation heights: NU5 (ZIP 252), NU6.3 (ZIP 258), NU8 (ZIP 280). */
export declare const ACTIVATION: {
    readonly nu5: {
        readonly main: 1687104;
        readonly test: 1842420;
    };
    readonly nu6_3: {
        readonly main: 3428143;
        readonly test: 4134000;
    };
    readonly nu8: {
        readonly main: 3685000;
        readonly test: 4726000;
    };
};
export declare function checkRecipient(address: string, ctx: SendContext): Verdict;
/** The verdict for each funding pool that can exist at the given height, for UIs that ask before the user picks funds. */
export declare function whoCanPay(address: string, ctx: Omit<SendContext, "funds">): Partial<Record<Funds, Verdict>>;
