import type { Network } from "./decode.ts";
/** Consensus branch IDs and the upgrade each names (zcash_protocol 0.12.0 BranchId). */
export declare const BRANCH_IDS: ReadonlyMap<number, string>;
/** The consensus branch ID for a block at `height` from NU5 on, or null before NU5. */
export declare function branchIdAt(network: Network, height: number): number | null;
/** The upgrade in effect for a block at `height`, or null when this module can't say. */
export declare function upgradeAt(network: Network, height: number): {
    name: string;
    branchId: number;
    height: number;
} | null;
export interface TxUpgradeCheck {
    /** true: built for the network's current upgrade; false: it will be refused; null: can't tell. */
    ok: boolean | null;
    txUpgrade: string | null;
    networkUpgrade: string | null;
    message: string | null;
}
/**
 * Before sending: is `txHex` built for the upgrade in effect at the next block (`height`)? Catches an outdated app
 * before the node refuses the transaction, including a node or light-wallet server that drops it without an error.
 */
export declare function checkTxUpgrade(txHex: string, ctx: {
    network: Network;
    height: number;
}): TxUpgradeCheck;
export type AcceptanceProblemCode = "format_not_accepted" | "wrong_version_group" | "wrong_upgrade" | "expired" | "expiry_too_high";
export interface TxAcceptance {
    /** true: every check here passed; false: the network will refuse it (see problems); null: can't tell (see message). */
    ok: boolean | null;
    version: number;
    /** The upgrade its consensus branch ID names; null for v4 and older. */
    txUpgrade: string | null;
    networkUpgrade: string | null;
    /** 0 means no expiry; null when not read (v4 and older). */
    expiryHeight: number | null;
    /** Every reason the network will refuse it: format, version group, upgrade, expiry. */
    problems: Array<{
        code: AcceptanceProblemCode;
        message: string;
    }>;
    /** The first problem's message, the reason it can't tell, or null. */
    message: string | null;
    /** What this check does not look at, so ok: true never reads as "will be mined". */
    unchecked: string[];
}
/**
 * Will the network accept this signed transaction in the block at `height` (the next block, tip + 1)? Checks what the
 * header decides: the transaction version the upgrade in effect accepts, the version group ID, the consensus branch ID
 * and the expiry height. A wallet whose send went from "Sent" to "Failed", or a signer (hardware or air-gapped) that
 * built the transaction, can paste it here; nothing is broadcast.
 */
export declare function checkTxAcceptance(txHex: string, ctx: {
    network: Network;
    height: number;
}): TxAcceptance;
export interface SendErrorExplanation {
    /**
     * outdated_app: the node refused a transaction built for another upgrade or in a retired format (the app needs an
     * update). node_behind: the node refused a format the network accepts, or a transaction built for the upgrade the network is on,
     * so the server's node is the one out of date.
     * expired: the transaction passed its expiry height before it was mined. bad_transaction: the app built a transaction
     * no node accepts (an expiry above the maximum, a branch ID no upgrade uses). unknown: not an error this module knows.
     */
    code: "outdated_app" | "node_behind" | "expired" | "bad_transaction" | "unknown";
    /** A message for the user, or null when the error isn't recognized (show the raw error then). */
    message: string | null;
    appUpgrade?: string;
    networkUpgrade?: string;
}
/**
 * Turns a node's or light-wallet server's error for a failed send into a plain message. Give the transaction and the
 * height too, and it says which upgrade the app is behind. The texts matched are Zebra's own (zebra-consensus error.rs,
 * zebrad's mempool), as nodes and light-wallet servers pass them on.
 */
export declare function explainSendError(input: {
    error: string;
    txHex?: string;
    network?: Network;
    height?: number;
}): SendErrorExplanation;
