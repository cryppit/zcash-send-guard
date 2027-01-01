"use strict";
// Recipient payability: can this address be paid from these funds, by this sender, at this height, and where does
// the payment land? One procedure over ZIPs 316, 320, 326, 2006, 219, 211 and 273, the draft ZIP for an emergency
// freeze of shielded pools and the draft ZIP closing pools to note creation (see zip/draft-anirudh-recipient-payability.md).
Object.defineProperty(exports, "__esModule", { value: true });
exports.ACTIVATION = void 0;
exports.checkRecipient = checkRecipient;
exports.whoCanPay = whoCanPay;
const decode_ts_1 = require("./decode.js");
/** Activation heights: NU5 (ZIP 252), NU6.3 (ZIP 258), NU8 (ZIP 280). */
exports.ACTIVATION = {
    nu5: { main: 1_687_104, test: 1_842_420 },
    nu6_3: { main: 3_428_143, test: 4_134_000 },
    nu8: { main: 3_685_000, test: 4_726_000 },
};
/** PQ (format 0, scheme) pairs defined by ZIP 273, with the upgrade that defines them. Scheme 1 is Bonsai. */
const PQ_SCHEMES = { 1: "nu8" };
const DEFAULT_EXPIRY_DELTA = 120;
const COINBASE_TRANSPARENT = "Block rewards sent to a transparent address are public, can be spent only after 100 blocks, and must be shielded before they can be spent.";
const FUNDS_NAME = { transparent: "transparent", sapling: "Sapling", ironwood: "shielded (Ironwood)", coinbase: "block reward" };
const FREEZE_RULE = "draft ZIP Emergency Freeze of Shielded Pools";
const CLOSE_RULE = "draft ZIP Closing the Sapling and Orchard Pools to Note Creation";
const POOL_NAME = { sapling: "Sapling", orchard: "Orchard", ironwood: "Ironwood" };
const PAYS = new Set(["pay", "pay_public", "pay_two_steps"]);
/** Whether a restriction height in `heights` applies to `pool` at `height` (with no height, the latest rules apply). */
function inEffect(heights, pool, height) {
    const at = heights?.[pool];
    return at !== undefined && (height === undefined || height >= at);
}
const FIXED = new Set(["invalid", "wrong_network", "expired", "unsupported_address"]);
function checkRecipient(address, ctx) {
    if (ctx.expiryDelta !== undefined && !(Number.isInteger(ctx.expiryDelta) && ctx.expiryDelta >= 0)) {
        throw new RangeError("expiryDelta must be a whole number of blocks, 0 or more");
    }
    for (const [pool, fh] of Object.entries(ctx.freezeHeights ?? {})) {
        if (!(Number.isInteger(fh) && fh > 0))
            throw new RangeError(`freezeHeights.${pool} must be a positive whole block height`);
    }
    for (const [pool, ch] of Object.entries(ctx.closedHeights ?? {})) {
        if (!(Number.isInteger(ch) && ch > 0))
            throw new RangeError(`closedHeights.${pool} must be a positive whole block height`);
    }
    let v = verdictFor(address, ctx);
    // Funds in a closed pool can still pay, but no change can go back into that pool, so the total spent is public.
    if ((ctx.funds === "sapling" || ctx.funds === "ironwood") && PAYS.has(v.verdict) && inEffect(ctx.closedHeights, ctx.funds, ctx.height)) {
        const name = POOL_NAME[ctx.funds];
        v = { ...v, spentTotalPublic: true, rule: `${v.rule}, ${CLOSE_RULE}`, message: `${v.message} Your ${name} funds can still be spent, but no change can go back into the ${name} pool, so the total of the ${name} notes spent will be public.` };
    }
    // A shielded payment into another pool shows the amount that crosses, in the pools' value balances. In a closed pool
    // that amount is the total spent, which the message already says is public.
    if ((ctx.funds === "sapling" || ctx.funds === "ironwood") && v.verdict === "pay" && v.lands !== ctx.funds) {
        const [from, to] = [POOL_NAME[ctx.funds], POOL_NAME[v.lands]];
        v = { ...v, crossingAmountPublic: true };
        if (!v.spentTotalPublic)
            v = { ...v, rule: `${v.rule}, ZIP 315`, message: `${v.message} It crosses from the ${from} pool to the ${to} pool, so the amount that crosses will be public.` };
    }
    if (ctx.height === undefined || FIXED.has(v.verdict))
        return v;
    const h = ctx.height;
    const next = [...Object.values(exports.ACTIVATION).map((a) => a[ctx.network]), ...Object.values(ctx.freezeHeights ?? {}), ...Object.values(ctx.closedHeights ?? {})].filter((a) => a > h);
    if (v.expiryHeight !== undefined) {
        const first = v.expiryHeight - (ctx.funds === "coinbase" ? 0 : (ctx.expiryDelta ?? DEFAULT_EXPIRY_DELTA)) + 1;
        if (first > h)
            next.push(first);
    }
    return next.length ? { ...v, recheckAt: Math.min(...next) } : v;
}
function verdictFor(address, ctx) {
    const active = (up) => ctx.height === undefined || ctx.height >= exports.ACTIVATION[up][ctx.network];
    if (!active("nu5"))
        throw new RangeError("Payment heights before NU5 are out of scope");
    if (ctx.funds === "ironwood" && !active("nu6_3"))
        throw new RangeError("Ironwood funds can't exist before NU6.3 (ZIP 258)");
    const coinbase = ctx.funds === "coinbase";
    const caps = { shielded: true, tex: true, revision2: true, pq: true, ...ctx.sender };
    const frozen = (pool) => inEffect(ctx.freezeHeights, pool, ctx.height);
    const closed = (pool) => inEffect(ctx.closedHeights, pool, ctx.height);
    const d = (0, decode_ts_1.decodeRecipient)(address);
    if (!d.ok) {
        if (d.regtest)
            return { verdict: "wrong_network", rule: "protocol §3.12", message: "This is a Regtest address. It can't be paid on this network." };
        return { verdict: "invalid", rule: "ZIP 316, ZIP 320, protocol §5.6", message: `This isn't a valid Zcash address. Check that it was copied in full. (Detail: ${d.error}.)` };
    }
    if (d.network !== ctx.network) {
        const other = d.network === "main" ? "Mainnet" : "Testnet";
        return { verdict: "wrong_network", rule: "protocol §3.12", message: `This is a ${other} address. It can't be paid on this network.` };
    }
    // Funds in a frozen pool can't be spent at all.
    if ((ctx.funds === "sapling" || ctx.funds === "ironwood") && frozen(ctx.funds)) {
        return { verdict: "cannot_pay_from_these_funds", rule: FREEZE_RULE, message: `Your ${FUNDS_NAME[ctx.funds]} funds are frozen: nothing can be spent from that pool until a network upgrade ends the freeze. Pay from funds in another pool.` };
    }
    switch (d.kind) {
        case "sprout":
            return { verdict: "cannot_pay_from_these_funds", receiver: "sprout", rule: "ZIP 211", message: "This is a Sprout address. Since Canopy, only Sprout funds can pay it. Ask the recipient for a current address." };
        case "p2pkh":
        case "p2sh":
            return { verdict: "pay_public", lands: "transparent", receiver: d.kind, public: true, memo: false, rule: coinbase ? "ZIP 213" : "protocol §5.6.1", message: coinbase ? COINBASE_TRANSPARENT : "This is a transparent address: the payment and the amount will be public." };
        case "tex":
            if (coinbase)
                return { verdict: "cannot_pay_from_these_funds", receiver: "tex", rule: "ZIP 320", message: "A TEX address must only receive funds spent from transparent inputs, and a block reward has none. Mine to a transparent or unified address instead." };
            if (!caps.tex)
                return { verdict: "wallet_cannot_pay", receiver: "tex", rule: "ZIP 320", message: "This is a valid TEX address, but this wallet can't pay TEX addresses yet. Pay it from a wallet that supports TEX, or ask the recipient for another address." };
            if (ctx.funds === "transparent") {
                return { verdict: "pay_public", lands: "transparent", receiver: "tex", public: true, memo: false, rule: "ZIP 320", message: "This is a TEX address. It is paid from transparent funds, so the payment will be public." };
            }
            return { verdict: "pay_two_steps", lands: "transparent", receiver: "tex", public: true, memo: false, rule: "ZIP 320", message: "This is a TEX address. The wallet first moves the amount to a new transparent address of yours, then pays from it. Both steps are public." };
        case "sapling":
            if (frozen("sapling"))
                return { verdict: "pool_frozen", receiver: "sapling", rule: FREEZE_RULE, message: "This Sapling address can't be paid: the Sapling pool is frozen. Ask the recipient for an address in a pool that isn't frozen." };
            if (closed("sapling"))
                return { verdict: "pool_closed", receiver: "sapling", rule: CLOSE_RULE, message: "This Sapling address can't be paid: the Sapling pool is closed to new notes, so no wallet can pay into it. Ask the recipient for a unified address." };
            if (!caps.shielded)
                return { verdict: "wallet_cannot_pay", receiver: "sapling", rule: "protocol §5.6.3", message: "This is a valid Sapling address, but this wallet can only send transparent payments." };
            if (active("nu8") && ctx.funds !== "sapling") {
                if (coinbase)
                    return { verdict: "cannot_pay_from_these_funds", receiver: "sapling", rule: "ZIP 219", message: "Since NU8, block rewards can't be paid into Sapling. Mine to a unified address with an Orchard or transparent receiver." };
                return { verdict: "cannot_pay_from_these_funds", receiver: "sapling", rule: "ZIP 219", message: "Since NU8, a Sapling address can only be paid from Sapling funds. Ask the recipient for a unified address." };
            }
            return { verdict: "pay", lands: "sapling", receiver: "sapling", public: false, memo: true, rule: active("nu8") ? "ZIP 219" : "protocol §5.6.3", message: "This is a Sapling address; the payment will be shielded." };
        case "unified":
            break;
    }
    // Unified addresses. A sender that can't read Revision 2 can't read its Metadata Items either, so it stops first.
    if (d.revision === 2 && !caps.revision2) {
        return { verdict: "wallet_cannot_pay", rule: "ZIP 316 Revision 2", message: "This is a valid new-style unified address, but this wallet can't read it yet." };
    }
    if (d.unknownMustUnderstand.length > 0) {
        return { verdict: "unsupported_address", rule: "ZIP 316 Revision 2", message: "This address carries a rule this software doesn't know, so it must not be paid. Update the software, or ask the recipient for another address." };
    }
    // Expiry (ZIP 316 Revision 2). The chain height is h - 1, and the address has expired once it is above E_h.
    // A transaction whose nExpiryHeight (h + delta) would be above E_h MUST NOT be sent.
    const expiry = {};
    if (d.expiryTime !== undefined)
        expiry.expiryTime = Number(d.expiryTime);
    if (d.expiryHeight !== undefined) {
        expiry.expiryHeight = d.expiryHeight;
        if (ctx.height === undefined) {
            // ZIP 316: the address MUST NOT be paid past its expiry height. Without the height, that can't be ruled out.
            return { verdict: "cannot_verify_expiry", ...expiry, rule: "ZIP 316 Revision 2", message: "This address stops working at a set block height, and the payment height wasn't given, so it can't be confirmed that the address is still valid. Check again with the current height." };
        }
        else if (ctx.height - 1 > d.expiryHeight) {
            return { verdict: "expired", ...expiry, rule: "ZIP 316 Revision 2", message: "This address has expired. Ask the recipient for a new address." };
        }
        else if (ctx.height + (coinbase ? 0 : (ctx.expiryDelta ?? DEFAULT_EXPIRY_DELTA)) > d.expiryHeight) {
            return { verdict: "expired", ...expiry, rule: "ZIP 316 Revision 2, ZIP 203", message: "This address expires before a payment sent now could be safely confirmed. Ask the recipient for a new address." };
        }
    }
    if (d.expiryTime !== undefined && ctx.time === undefined) {
        // ZIP 316: the address MUST be considered expired once the current time is past E_t. Without the time, that
        // can't be ruled out, so fail closed.
        return { verdict: "cannot_verify_expiry", ...expiry, rule: "ZIP 316 Revision 2", message: "This address stops working at a set time, and the current time wasn't given, so it can't be confirmed that the address is still valid. Check again with the current time." };
    }
    if (d.expiryTime !== undefined && ctx.time !== undefined && BigInt(Math.floor(ctx.time)) > d.expiryTime) {
        return { verdict: "expired", ...expiry, rule: "ZIP 316 Revision 2", message: "This address has expired. Ask the recipient for a new address." };
    }
    const r = d.receivers;
    const passed = [];
    const done = (v) => (passed.length ? { ...v, skipped: [...passed] } : v);
    // Priority list: ZIP 316 (Orchard, Sapling, transparent), with the ZIP 273 PQ receiver after Orchard. A UA with a
    // PQ receiver holds no Sapling or transparent receiver, so the PQ receiver's place relative to them never matters.
    // A receiver whose landing pool is frozen or closed to note creation is skipped as if the address didn't have it: no
    // sender can pay it.
    let skippedUnsupported = false;
    const skipped = new Set();
    const skip = (pool, receiver) => {
        if (frozen(pool)) {
            skipped.add("frozen");
            passed.push({ receiver, reason: "pool_frozen" });
        }
        else if (closed(pool)) {
            skipped.add("closed");
            passed.push({ receiver, reason: "pool_closed" });
        }
        else
            return false;
        return true;
    };
    const skipRule = () => [skipped.has("frozen") ? FREEZE_RULE : "", skipped.has("closed") ? CLOSE_RULE : ""].filter(Boolean).join(", ");
    const inPool = () => (skipped.has("frozen") ? "a frozen pool" : "a pool closed to new notes");
    const inPools = () => (skipped.has("frozen") && skipped.has("closed") ? "pools that are frozen or closed to new notes" : skipped.has("frozen") ? "frozen pools" : "pools closed to new notes");
    const orchardLands = active("nu6_3") ? "ironwood" : "orchard";
    if (r.orchard && skip(orchardLands, "orchard")) { /* skipped */ }
    else if (r.orchard && !caps.shielded) {
        skippedUnsupported = true;
        passed.push({ receiver: "orchard", reason: "sender_cannot_build" });
    }
    else if (r.orchard) {
        const ironwood = active("nu6_3");
        return done({ verdict: "pay", lands: ironwood ? "ironwood" : "orchard", receiver: "orchard", public: false, memo: true, ...expiry, rule: ironwood ? "ZIP 316, ZIP 326" : "ZIP 316", message: "The payment will be shielded." });
    }
    if (r.pq) {
        const definedAt = PQ_SCHEMES[r.pq.scheme];
        if (definedAt === undefined) {
            return done({ verdict: "not_yet_payable", receiver: "pq", ...expiry, rule: "ZIP 273", message: `This post-quantum address uses signature scheme ${r.pq.scheme}, which isn't defined yet, so a payment to it would be rejected.` });
        }
        if (!active(definedAt)) {
            return done({ verdict: "not_yet_payable", receiver: "pq", ...expiry, rule: "ZIP 273, ZIP 280", message: "This post-quantum address can be paid only once NU8 is active." });
        }
        if (!caps.pq) {
            return done({ verdict: "wallet_cannot_pay", receiver: "pq", ...expiry, rule: "ZIP 273", message: "This is a valid post-quantum address, but this wallet can't pay post-quantum addresses yet." });
        }
        if (skipped.size) {
            return done({ verdict: "pay_public", lands: "pq", receiver: "pq", public: true, memo: false, fallback: true, ...expiry, rule: `${skipRule()}, ZIP 273`, message: `This address's Orchard receiver is in ${inPool()}, so the payment goes to its post-quantum receiver: the payment and the amount will be public. Confirm before sending.` });
        }
        return done({ verdict: "pay_public", lands: "pq", receiver: "pq", public: true, memo: false, ...expiry, rule: "ZIP 273", message: "This is a post-quantum transparent address: the payment and the amount will be public." });
    }
    const transparent = r.p2pkh ? "p2pkh" : r.p2sh ? "p2sh" : undefined;
    let fallback = false;
    // If the Orchard receiver was skipped, a later message says so first, so the user knows why it wasn't paid.
    const orchardWhy = skipped.size ? `This address's Orchard receiver is in ${inPool()}. ` : "";
    const ruleWhy = skipped.size ? `${skipRule()}, ` : "";
    if (r.sapling && skip("sapling", "sapling")) { /* skipped */ }
    else if (r.sapling && !caps.shielded) {
        skippedUnsupported = true;
        passed.push({ receiver: "sapling", reason: "sender_cannot_build" });
    }
    else if (r.sapling) {
        if (!active("nu8") || ctx.funds === "sapling") {
            if (skipped.size)
                return done({ verdict: "pay", lands: "sapling", receiver: "sapling", public: false, memo: true, fallback: true, ...expiry, rule: `${skipRule()}, ZIP 316`, message: `This address's Orchard receiver is in ${inPool()}, so the payment goes to its Sapling receiver. It will be shielded (Sapling).` });
            return done({ verdict: "pay", lands: "sapling", receiver: "sapling", public: false, memo: true, ...expiry, rule: "ZIP 316", message: "The payment will be shielded (Sapling)." });
        }
        if (coinbase && transparent) {
            passed.push({ receiver: "sapling", reason: "coinbase_not_allowed" });
            return done({ verdict: "pay_public", lands: "transparent", receiver: transparent, public: true, memo: false, fallback: true, ...expiry, rule: `${ruleWhy}ZIP 219, ZIP 213`, message: `${orchardWhy}Since NU8 a block reward can't go to this address's Sapling receiver, so it goes to the transparent receiver. ${COINBASE_TRANSPARENT}` });
        }
        // ZIP 316: a Sender skips a receiver that another rule forbids it to pay (here ZIP 219) and uses the next one.
        if (!transparent) {
            return done({ verdict: "cannot_pay_from_these_funds", receiver: "sapling", ...expiry, rule: `${ruleWhy}ZIP 219, ZIP 316`, message: `${orchardWhy}Since NU8, this address's Sapling receiver can only be paid from Sapling funds. Pay from Sapling funds, or ask the recipient for a new unified address.` });
        }
        passed.push({ receiver: "sapling", reason: "funds_not_allowed" });
        fallback = true;
    }
    if (transparent && skipped.size && !fallback) {
        return done({ verdict: "pay_public", lands: "transparent", receiver: transparent, public: true, memo: false, fallback: true, ...expiry, rule: `${skipRule()}, ZIP 316`, message: coinbase ? `This address's shielded receivers are in ${inPools()}, so the block reward goes to its transparent receiver. ${COINBASE_TRANSPARENT}` : `This address's shielded receivers are in ${inPools()}, so the payment goes to its transparent receiver and will be public. Confirm before sending.` });
    }
    if (transparent && skippedUnsupported) {
        return done({ verdict: "pay_public", lands: "transparent", receiver: transparent, public: true, memo: false, fallback: true, ...expiry, rule: "ZIP 316", message: "This wallet can only send transparent payments, so it pays this address's transparent receiver. The payment will be public, although the recipient can also receive shielded payments." });
    }
    if (transparent) {
        const plain = "The payment will go to this address's transparent receiver and will be public.";
        const saplingSkipped = `${orchardWhy}Since NU8 this address's Sapling receiver can't be paid from ${FUNDS_NAME[ctx.funds]} funds, so the payment goes to its transparent receiver and will be public. Confirm before sending.`;
        return done({
            verdict: "pay_public",
            lands: "transparent",
            receiver: transparent,
            public: true,
            memo: false,
            fallback,
            ...expiry,
            rule: fallback ? `${ruleWhy}ZIP 219, ZIP 316` : "ZIP 316",
            message: fallback ? saplingSkipped : plain,
        });
    }
    if (skipped.has("frozen")) {
        const also = skipped.has("closed") ? " or closed to new notes" : "";
        return done({ verdict: "pool_frozen", ...expiry, rule: skipRule(), message: `This address can't be paid: its receivers are in frozen pools${also}. Ask the recipient for an address in a pool that isn't frozen${also}.` });
    }
    if (skipped.has("closed")) {
        return done({ verdict: "pool_closed", ...expiry, rule: CLOSE_RULE, message: "This address can't be paid: its receivers are in pools closed to new notes, so no wallet can pay into them. Ask the recipient for an address with a receiver that can still be paid." });
    }
    return done({ verdict: "wallet_cannot_pay", ...expiry, rule: "ZIP 316", message: skippedUnsupported ? "This address only has shielded receivers, and this wallet can only send transparent payments." : "This address has no receiver this software can pay. Ask the recipient for another address." });
}
/** The verdict for each funding pool that can exist at the given height, for UIs that ask before the user picks funds. */
function whoCanPay(address, ctx) {
    const out = {};
    for (const funds of ["transparent", "sapling", "ironwood"]) { // coinbase is a separate question
        try {
            out[funds] = checkRecipient(address, { ...ctx, funds });
        }
        catch (e) {
            if (!(e instanceof RangeError))
                throw e;
        }
    }
    return out;
}
