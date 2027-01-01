// Is a transaction built for the network upgrade it will be sent under, and what does a node's "incorrect consensus
// branch id" rejection mean for the user?
//
// From v5 on, a transaction names the upgrade it was built for (its consensus branch ID, bytes 8..11). A node rejects
// one built for any other upgrade. An app that missed an upgrade therefore fails every send, with errors like
// "incorrect consensus branch id" (an old Zkool build after NU7) or "transaction did not pass consensus validation:
// transaction uses an incorrect consensus branch id" (an SDK that predates NU8). Nothing is sent, so the funds are safe,
// but users can't tell that from the raw text.
//
// The same holds for the transaction format: NU7 and NU8 accept only versions 5, 6 and 7 (v7 from NU8), so an app that
// still builds v4 has failed every send since NU7, and for expiry: a transaction can't be mined after its expiry height.
// The version and expiry rules are protocol spec § 7.1.2 as amended by ZIP 229, ZIP 2003 (NU7) and ZIP 248 (NU8), and
// Zebra's verify_v{4,5,6,7}_transaction_network_upgrade and non_coinbase_expiry_height (Zebra 8277a9f).
import { ACTIVATION } from "./guard.ts";
import type { Network } from "./decode.ts";

/** Consensus branch IDs and the upgrade each names (zcash_protocol 0.12.0 BranchId). */
export const BRANCH_IDS: ReadonlyMap<number, string> = new Map([
  [0x5ba8_1b19, "Overwinter"], [0x76b8_09bb, "Sapling"], [0x2bb4_0e60, "Blossom"], [0xf5b9_230b, "Heartwood"],
  [0xe9ff_75a6, "Canopy"], [0xc2d6_d0b4, "NU5"], [0xc8e7_1055, "NU6"], [0x4dec_4df0, "NU6.1"],
  [0x5437_f330, "NU6.2"], [0x37a5_165b, "NU6.3"], [0x7719_0ad9, "NU7"], [0x42e1_3092, "NU8"],
]);

/**
 * Upgrade activation heights this module knows, newest first. Mainnet NU6.3, NU7 and NU8 are the heights real blocks
 * switch branch ID at; Testnet's are Zebra's (zebra-chain parameters/constants.rs: NU6.3 4,134,000, NU7 4,465,026
 * from ZIP 259, NU8 4,726,000).
 */
const EPOCHS: Record<Network, ReadonlyArray<{ height: number; name: string; branchId: number }>> = {
  main: [
    { height: ACTIVATION.nu8.main, name: "NU8", branchId: 0x42e1_3092 },
    { height: 3_543_405, name: "NU7", branchId: 0x7719_0ad9 },
    { height: ACTIVATION.nu6_3.main, name: "NU6.3", branchId: 0x37a5_165b },
  ],
  test: [
    { height: ACTIVATION.nu8.test, name: "NU8", branchId: 0x42e1_3092 },
    { height: 4_465_026, name: "NU7", branchId: 0x7719_0ad9 },
    { height: ACTIVATION.nu6_3.test, name: "NU6.3", branchId: 0x37a5_165b },
  ],
};

/**
 * Every upgrade from NU5 on, oldest first, as in librustzcash (zcash_protocol consensus.rs). Only branchIdAt reads it:
 * upgradeAt keeps its narrower list, since the send checks built on it only judge transactions from NU6.3 on.
 */
const SCHEDULE: Record<Network, ReadonlyArray<readonly [number, number]>> = {
  main: [[1_687_104, 0xc2d6_d0b4], [2_726_400, 0xc8e7_1055], [3_146_400, 0x4dec_4df0], [3_364_600, 0x5437_f330], [ACTIVATION.nu6_3.main, 0x37a5_165b], [3_543_405, 0x7719_0ad9], [ACTIVATION.nu8.main, 0x42e1_3092]],
  test: [[1_842_420, 0xc2d6_d0b4], [2_976_000, 0xc8e7_1055], [3_536_500, 0x4dec_4df0], [4_052_000, 0x5437_f330], [ACTIVATION.nu6_3.test, 0x37a5_165b], [4_465_026, 0x7719_0ad9], [ACTIVATION.nu8.test, 0x42e1_3092]],
};

/** The consensus branch ID for a block at `height` from NU5 on, or null before NU5. */
export function branchIdAt(network: Network, height: number): number | null {
  let id: number | null = null;
  for (const [h, b] of SCHEDULE[network]) if (height >= h) id = b;
  return id;
}

/** The upgrade in effect for a block at `height`, or null when this module can't say. */
export function upgradeAt(network: Network, height: number): { name: string; branchId: number; height: number } | null {
  const list = EPOCHS[network];
  for (let i = 0; i < list.length; i++) {
    if (height >= list[i].height) return list[i];
  }
  return null;
}

const fmt = (n: number) => n.toLocaleString("en-US");
const nameOf = (id: number) => BRANCH_IDS.get(id) ?? `unknown branch ID 0x${id.toString(16).padStart(8, "0")}`;

const NU7_MAIN = 3_543_405;

/** Transaction versions each upgrade accepts, and the version group ID each version must carry. */
const VERSIONS: Readonly<Record<string, readonly number[]>> = { "NU6.3": [4, 5, 6], NU7: [5, 6], NU8: [5, 6, 7] };
const VERSION_GROUP_IDS: Readonly<Record<number, number>> = { 3: 0x03c4_8270, 4: 0x892f_2085, 5: 0x26a7_270a, 6: 0xd884_b698, 7: 0x8787_a320 };
const MAX_EXPIRY_HEIGHT = 499_999_999;
/** Fewer bytes than this can't be a whole signed transaction: the header, plus at least one input (a transparent input
 *  alone is 41 bytes or more; ZIP 225/229/248 each require an input or a spend). Only the header is read beyond this. */
const MIN_TX_BYTES = 64;
const hex8 = (n: number) => `0x${(n >>> 0).toString(16).padStart(8, "0")}`;

interface TxHeader { overwintered: boolean; version: number; versionGroupId: number | null; branchId: number | null; expiryHeight: number | null }

/**
 * The header fields of a raw transaction (hex). v5 and v6: header, version group ID, branch ID, lock time, expiry
 * height (ZIP 225, ZIP 229). v7: header, version group ID, branch ID, expiry height (ZIP 248). v4 and older carry no
 * branch ID, and v4's expiry height comes after its inputs and outputs, so neither is read for them; nor is the expiry
 * height of a later version this module doesn't know.
 */
function readHeader(txHex: string): TxHeader {
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(txHex)) throw new Error("transaction is not hex");
  const b = Uint8Array.from((txHex.match(/../g) ?? []).map((h) => parseInt(h, 16)));
  const u32 = (o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  if (b.length < 4) throw new Error("transaction is too short to have a header");
  const header = u32(0);
  const overwintered = header >>> 31 === 1;
  const version = header & 0x7fff_ffff;
  // Sprout transactions are v1 or v2 without the fOverwintered flag; every later one sets it, with versions 3 to 7.
  if (overwintered ? version < 3 || version > 7 : version < 1 || version > 2) {
    throw new Error(`not a Zcash transaction: its header (${hex8(header)}) is no transaction format (is it a txid or an address?)`);
  }
  if (!overwintered || version < 5) return { overwintered, version, versionGroupId: overwintered && b.length >= 8 ? u32(4) : null, branchId: null, expiryHeight: null };
  if (b.length < 12) throw new Error("transaction is too short to have a consensus branch ID");
  // A header cut short after the branch ID still names its upgrade; the expiry height is then unknown (null).
  const expiryAt = version === 7 ? 12 : 16;
  const expiryHeight = version <= 7 && b.length >= expiryAt + 4 ? u32(expiryAt) : null;
  return { overwintered, version, versionGroupId: u32(4), branchId: u32(8), expiryHeight };
}

const NEEDS_UPDATE = "This app needs an update before it can send. Your ZEC is safe: the network refused the transaction, so nothing was sent.";
const SAFE = "Your ZEC is safe: the network refused the transaction, so nothing was sent.";
const OLD_V4 = `This app builds transactions in the old v4 format, which the network has refused since NU7 (block ${fmt(NU7_MAIN)}). It needs an update before it can send. ${SAFE}`;

/** Why `version` is not accepted under `upgrade` (a known epoch), or null when it is. readHeader has already refused
 *  anything that is not Sprout (v1, v2) or v3 to v7. */
function formatProblem(version: number, overwintered: boolean, upgrade: { name: string }, network: Network): string | null {
  const accepted = VERSIONS[upgrade.name];
  if (overwintered && accepted.includes(version)) return null;
  const update = `It needs an update before it can send. ${SAFE}`;
  if (!overwintered) return `This app builds transactions in the old Sprout format (v${version}), which the network has refused since Overwinter (2018). ${update}`;
  if (version === 3) return `This app builds transactions in the old v3 format, which the network has refused since Sapling (2018). ${update}`;
  if (version < accepted[0]) {
    return network === "main" ? OLD_V4 : `This app builds transactions in the old v4 format, which the network has refused since NU7. ${update}`;
  }
  const from = EPOCHS[network].slice().reverse().find((e) => VERSIONS[e.name]?.includes(version));
  return from
    ? `The transaction is in the v${version} format, which the network accepts only from ${from.name} (block ${fmt(from.height)}). Until then it is on ${upgrade.name} and will refuse it.`
    : `The transaction is in the v${version} format, which no upgrade this module knows accepts.`;
}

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
export function checkTxUpgrade(txHex: string, ctx: { network: Network; height: number }): TxUpgradeCheck {
  const h = readHeader(txHex);
  const id = h.branchId;
  const current = upgradeAt(ctx.network, ctx.height);
  if (id === null && current) {
    const bad = formatProblem(h.version, h.overwintered, current, ctx.network);
    if (bad) return { ok: false, txUpgrade: null, networkUpgrade: current.name, message: bad };
  }
  if (id === null) return { ok: null, txUpgrade: null, networkUpgrade: current?.name ?? null, message: "This transaction format (v4 or older) does not carry a consensus branch ID, so it can't be checked here." };
  const txUpgrade = nameOf(id);
  if (!current) return { ok: null, txUpgrade, networkUpgrade: null, message: `Can't tell which upgrade is in effect at block ${fmt(ctx.height)} on ${ctx.network === "main" ? "Mainnet" : "Testnet"}.` };
  if (id === current.branchId) return { ok: true, txUpgrade, networkUpgrade: current.name, message: null };
  if (!BRANCH_IDS.has(id)) return { ok: false, txUpgrade, networkUpgrade: current.name, message: `The transaction names consensus branch ID ${hex8(id)}, which no network upgrade uses, so the network will refuse it. ${SAFE}` };
  const later = EPOCHS[ctx.network].find((e) => e.branchId === id && e.height > ctx.height);
  if (later) return { ok: false, txUpgrade, networkUpgrade: current.name, message: `The transaction is built for ${later.name}, which activates at block ${fmt(later.height)}. Until then the network is on ${current.name} and will refuse it.` };
  return { ok: false, txUpgrade, networkUpgrade: current.name, message: `${NEEDS_UPDATE} It built the transaction for ${txUpgrade}, but the network has been on ${current.name} since block ${fmt(current.height)}.` };
}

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
  problems: Array<{ code: AcceptanceProblemCode; message: string }>;
  /** The first problem's message, the reason it can't tell, or null. */
  message: string | null;
  /** What this check does not look at, so ok: true never reads as "will be mined". */
  unchecked: string[];
}

const UNCHECKED = [
  "signatures and proofs",
  "that the coins it spends exist and are unspent",
  "the fee (ZIP 317) and the rest of the transaction body",
];

/**
 * Will the network accept this signed transaction in the block at `height` (the next block, tip + 1)? Checks what the
 * header decides: the transaction version the upgrade in effect accepts, the version group ID, the consensus branch ID
 * and the expiry height. A wallet whose send went from "Sent" to "Failed", or a signer (hardware or air-gapped) that
 * built the transaction, can paste it here; nothing is broadcast.
 */
export function checkTxAcceptance(txHex: string, ctx: { network: Network; height: number }): TxAcceptance {
  const h = readHeader(txHex);
  const bytes = txHex.length / 2;
  if (bytes < MIN_TX_BYTES) throw new Error(`transaction is too short to be a whole transaction: ${bytes} bytes, when any signed transaction has an input of over 40 bytes on its own`);
  const current = upgradeAt(ctx.network, ctx.height);
  const txUpgrade = h.branchId === null ? null : nameOf(h.branchId);
  const base = { version: h.version, txUpgrade, networkUpgrade: current?.name ?? null, expiryHeight: h.expiryHeight, unchecked: UNCHECKED };
  if (!current) {
    return { ...base, ok: null, problems: [], message: `Can't tell which upgrade is in effect at block ${fmt(ctx.height)} on ${ctx.network === "main" ? "Mainnet" : "Testnet"}.` };
  }
  const problems: TxAcceptance["problems"] = [];
  const format = formatProblem(h.version, h.overwintered, current, ctx.network);
  if (format) problems.push({ code: "format_not_accepted", message: format });
  const vgid = VERSION_GROUP_IDS[h.version];
  if (!format && vgid !== undefined && h.versionGroupId !== vgid) {
    problems.push({ code: "wrong_version_group", message: `The transaction says v${h.version} but carries version group ID ${hex8(h.versionGroupId ?? 0)}, not ${hex8(vgid)}, so it is not a valid v${h.version} transaction.` });
  }
  if (h.branchId !== null) {
    const u = checkTxUpgrade(txHex, ctx);
    if (u.ok === false && u.message) problems.push({ code: "wrong_upgrade", message: u.message });
  }
  if (h.expiryHeight !== null && h.expiryHeight > MAX_EXPIRY_HEIGHT) {
    problems.push({ code: "expiry_too_high", message: `Its expiry height ${fmt(h.expiryHeight)} is above the maximum, ${fmt(MAX_EXPIRY_HEIGHT)}, so no block can include it.` });
  } else if (h.expiryHeight && ctx.height > h.expiryHeight) {
    problems.push({ code: "expired", message: `The transaction expired at block ${fmt(h.expiryHeight)}, so it can never be mined. Your ZEC was not sent; the wallet has to build and sign it again.` });
  }
  if (problems.length) return { ...base, ok: false, problems, message: problems[0].message };
  if (h.branchId === null) {
    return { ...base, ok: null, problems, message: "This transaction format (v4 or older) does not carry a consensus branch ID, so it can't be checked here." };
  }
  return { ...base, ok: true, problems, message: null };
}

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

/** The upgrade that first accepted each transaction version. */
const VERSION_FROM: Readonly<Record<number, string>> = { 3: "Overwinter", 4: "Sapling", 5: "NU5", 6: "NU6.3", 7: "NU8" };
const UPGRADE_ORDER = ["Overwinter", "Sapling", "Blossom", "Heartwood", "Canopy", "NU5", "NU6", "NU6.1", "NU6.2", "NU6.3", "NU7", "NU8"];
/** Zebra prints NetworkUpgrade with Debug: Nu6_3 -> NU6.3. */
const zebraUpgrade = (s: string) => s.replace(/^Nu/, "NU").replace(/_/g, ".");

/**
 * Turns a node's or light-wallet server's error for a failed send into a plain message. Give the transaction and the
 * height too, and it says which upgrade the app is behind. The texts matched are Zebra's own (zebra-consensus error.rs,
 * zebrad's mempool), as nodes and light-wallet servers pass them on.
 */
export function explainSendError(input: { error: string; txHex?: string; network?: Network; height?: number }): SendErrorExplanation {
  const unsupported = /transaction version (\d+) not supported by the network upgrade (\w+)/i.exec(input.error);
  if (unsupported) {
    const version = Number(unsupported[1]);
    const upgrade = zebraUpgrade(unsupported[2]);
    const from = VERSION_FROM[version];
    if (from && UPGRADE_ORDER.indexOf(upgrade) !== -1 && UPGRADE_ORDER.indexOf(upgrade) < UPGRADE_ORDER.indexOf(from)) {
      return { code: "node_behind", networkUpgrade: upgrade, message: `The server this app sends through is behind: its node is still on ${upgrade} and refuses v${version} transactions, which the network has accepted since ${from}. ${SAFE} Try another server, or ask its operator to update or finish syncing.` };
    }
    const since = version === 4 ? "has refused since NU7" : `no longer accepts (the node is on ${upgrade})`;
    return { code: "outdated_app", networkUpgrade: upgrade, message: `This app builds transactions in the old v${version} format, which the network ${since}. It needs an update before it can send. ${SAFE}` };
  }
  if (/expiry Height\(\d+\) must be less than the maximum/i.test(input.error)) {
    return { code: "bad_transaction", message: `The app built a transaction with an expiry height above the maximum (${fmt(MAX_EXPIRY_HEIGHT)}), so no node will accept it. ${SAFE} Report it to the app's developers.` };
  }
  if (/invalid consensus branch id/i.test(input.error)) {
    // Zebra's parse error for a branch ID it doesn't know. With a transaction built for an upgrade we know, the node is
    // the one that's out of date; without one, this module doesn't guess.
    let id: number | null = null;
    try { id = input.txHex ? readHeader(input.txHex).branchId : null; } catch { /* not a transaction: no guess */ }
    const up = id === null ? undefined : BRANCH_IDS.get(id);
    if (up) {
      return { code: "node_behind", appUpgrade: up, message: `The server's node doesn't know ${up}, the upgrade this transaction was built for: its software is older than ${up}. ${SAFE} Try another server, or ask its operator to update.` };
    }
    return { code: "unknown", message: null };
  }
  if (/must not be mined at a block .* greater than its expiry|reached transaction expiry height/i.test(input.error)) {
    return { code: "expired", message: "The transaction expired before it was mined, so it can never be mined now. Your ZEC was not sent. The wallet may show it as pending until it notices; then send again." };
  }
  if (!/(?:incorrect|wrong) consensus branch id/i.test(input.error)) return { code: "unknown", message: null };
  if (input.txHex && input.network && input.height !== undefined) {
    const c = checkTxUpgrade(input.txHex, { network: input.network, height: input.height });
    if (c.ok === true && c.txUpgrade) {
      // Built for the upgrade the network is on, yet refused for its branch ID: the node validates against an older
      // upgrade (still syncing, stuck, or on a chain that stopped there). The app is right; the server is behind.
      return { code: "node_behind", appUpgrade: c.txUpgrade, networkUpgrade: c.networkUpgrade ?? undefined, message: `The server this app sends through is behind: the transaction is built for ${c.txUpgrade}, the upgrade the network is on, but the server's node refused it as built for the wrong upgrade, so it is still on an older one. ${SAFE} Try another server, or ask its operator to update or finish syncing.` };
    }
    if (c.ok === false && c.txUpgrade && c.networkUpgrade) {
      const known = [...BRANCH_IDS.values()].includes(c.txUpgrade);
      return { code: known ? "outdated_app" : "bad_transaction", message: c.message, appUpgrade: c.txUpgrade, networkUpgrade: c.networkUpgrade };
    }
  }
  return { code: "outdated_app", message: NEEDS_UPDATE };
}
