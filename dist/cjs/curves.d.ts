/** Unkeyed BLAKE2s with an `outLen`-byte digest (1–32) and an optional 8-byte personalization. */
export declare function blake2s(msg: Uint8Array, outLen: number, personal?: Uint8Array): Uint8Array;
export interface JPoint {
    u: bigint;
    v: bigint;
}
/** abst_J: 32 bytes (v little-endian, sign of u in bit 255) to a point, or null for ⊥ or a non-canonical encoding. */
export declare function jubjubDecode(b: Uint8Array): JPoint | null;
/** DiversifyHash^Sapling(d): GroupHash^J(r)*_URS("Zcash_gd", d), or null for ⊥. */
export declare function saplingDiversifyHash(d: Uint8Array): JPoint | null;
/** A 43-byte Sapling raw address: a valid diversifier and pk_d in J^(r)*. No field inversion on this path. */
export declare function saplingReceiverValid(raw: Uint8Array): boolean;
/** GroupHash^J(r)* on the 32-byte hash output, as a yes/no: not ⊥ and not a small-order point. Internal (exported for
 * tests): a diversifier only reaches the small-order case if BLAKE2s outputs one of 8 encodings. */
export declare function groupHashOutputValid(e: Uint8Array): boolean;
/** A 43-byte Orchard raw address: abst_P(pk_d) is neither ⊥ nor the identity. (Every Orchard diversifier is valid.) */
export declare function orchardReceiverValid(raw: Uint8Array): boolean;
