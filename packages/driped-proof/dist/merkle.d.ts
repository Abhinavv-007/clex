/** A 32-byte RFC 6962 SHA-256 Merkle Tree Hash. */
export type Hash = Uint8Array;
/** Return SHA-256(0x00 || data), the RFC 6962 leaf hash. */
export declare function leafHash(data: Uint8Array): Hash;
/** Return SHA-256(0x01 || left || right), the RFC 6962 interior-node hash. */
export declare function nodeHash(left: Hash, right: Hash): Hash;
/** Compute the RFC 6962 Merkle Tree Hash from leaf input bytes. */
export declare function rootFromLeaves(leaves: readonly Uint8Array[]): Hash;
/** Hash a contiguous sequence of already-hashed leaves using RFC 6962 tree shape. */
export declare function rootFromLeafHashes(hashes: readonly Hash[]): Hash;
/** Fetch the Merkle tree hash for one consecutive range of leaf hashes. */
export type HashAt = (index: bigint) => Hash;
/** Build an inclusion path for a leaf using a callback that returns leaf hashes. */
export declare function inclusionProof(index: number | bigint, size: number | bigint, hashAt: HashAt): Hash[];
/** Verify a leaf hash's RFC 6962 inclusion path and reject noncanonical path lengths. */
export declare function verifyInclusion(hash: Hash, index: number | bigint, size: number | bigint, proof: readonly Hash[], root: Hash): boolean;
/** Build an RFC 9162 consistency path between two tree sizes. */
export declare function consistencyProof(oldSize: number | bigint, newSize: number | bigint, hashAt: HashAt): Hash[];
/**
 * Verify an RFC 9162 consistency path, including empty-tree and equal-size cases.
 * For an empty old tree, the proof must be empty and `oldRoot` must be SHA-256("").
 */
export declare function verifyConsistency(oldSize: number | bigint, newSize: number | bigint, oldRoot: Hash, newRoot: Hash, proof: readonly Hash[]): boolean;
/** Split a byte sequence into no copies except for its returned leaf references. */
export declare function assertHash(hash: Hash): void;
//# sourceMappingURL=merkle.d.ts.map