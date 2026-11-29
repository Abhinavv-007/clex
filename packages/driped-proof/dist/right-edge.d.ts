import { type Hash } from "./merkle.js";
/**
 * Incremental RFC 6962 right edge. Appended values must already be leaf hashes;
 * its binary peaks are a compact-range representation suitable for persistence.
 */
export declare class RightEdge {
    private count;
    private peaks;
    /** Number of appended leaf hashes. */
    get size(): bigint;
    /** Append one RFC 6962 leaf hash to the right edge. */
    append(leaf: Hash): void;
    /** Return the Merkle root of all appended leaves. */
    root(): Hash;
    /** Serialize the compact range as a versioned, fixed-width binary record. */
    serialize(): Uint8Array;
    /** Restore a compact range previously produced by {@link RightEdge.serialize}. */
    static deserialize(bytes: Uint8Array): RightEdge;
}
/** Compatibility alias for callers that use the compact-range name. */
export { RightEdge as CompactRange };
//# sourceMappingURL=right-edge.d.ts.map