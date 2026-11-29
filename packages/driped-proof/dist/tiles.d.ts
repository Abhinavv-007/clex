import { type Hash } from "./merkle.js";
/** Height in the C2SP tlog-tiles v1.0.0 format. */
export declare const TILE_HEIGHT = 8;
/** Number of hashes in a complete C2SP tile. */
export declare const TILE_WIDTH = 256;
/** Tile reader suitable for browsers, Workers, and Node runtimes. */
export interface TileReader {
    /** Fetch resources in the same order as `paths`; each response must be one tile body. */
    readTiles(paths: readonly string[]): Promise<Uint8Array[]>;
}
/** Resource descriptor for a full or partial hash tile. */
export interface TileResource {
    level: number;
    index: bigint;
    width: number;
    path: string;
}
/** Encode a tile number as C2SP's padded, `x`-prefixed 3-digit path groups. */
export declare function encodeTileIndex(index: number | bigint): string;
/** Return the immutable hash-tile path at a level and tile index. */
export declare function tilePath(level: number, index: number | bigint, partialWidth?: number): string;
/** Return the immutable entry-bundle path for a tile number and optional partial width. */
export declare function entryBundlePath(index: number | bigint, partialWidth?: number): string;
/** Enumerate every full and non-empty partial tile required by a checkpoint size. */
export declare function tileResourcesForSize(size: number | bigint): TileResource[];
/** Enumerate entry bundles for a tree size, including its rightmost partial bundle. */
export declare function entryBundlePathsForSize(size: number | bigint): string[];
/** Concatenate one to 256 32-byte hashes into a tile body. */
export declare function buildTileBytes(hashes: readonly Hash[]): Uint8Array;
/** Decode tile bytes, requiring the expected width when supplied. */
export declare function parseTileBytes(bytes: Uint8Array, expectedWidth?: number): Hash[];
/** Encode entries into a C2SP sequence of uint16 big-endian length-prefixed records. */
export declare function encodeEntryBundle(entries: readonly Uint8Array[]): Uint8Array;
/**
 * Strictly parse a C2SP entry bundle, rejecting truncated data, counts over 256,
 * and an optional expected-count mismatch.
 */
export declare function parseEntryBundle(bytes: Uint8Array, expectedCount?: number): Uint8Array[];
/**
 * Plan immutable R2 tile and entry-bundle writes for an append-only batch.
 * Existing partial tiles and bundles are read and extended before their new
 * partial or full objects are returned.
 */
export declare function planTileWrites(prevSize: bigint, readTile: (path: string) => Promise<Uint8Array | null>, newLeafHashes: Hash[], newEntries: Uint8Array[]): Promise<Map<string, Uint8Array>>;
/** Compute the RFC 6962 root using only C2SP hash tiles. */
export declare function rootFromTiles(size: number | bigint, reader: TileReader): Promise<Hash>;
/** Compute an RFC 6962 inclusion path by fetching only the needed tiles. */
export declare function inclusionProofFromTiles(index: number | bigint, size: number | bigint, reader: TileReader): Promise<Hash[]>;
/** Compute an RFC 9162 consistency path using only C2SP hash tiles. */
export declare function consistencyProofFromTiles(oldSize: number | bigint, newSize: number | bigint, reader: TileReader): Promise<Hash[]>;
/** Hash entry bytes to the corresponding RFC 6962 leaf hash. */
export declare function hashTileEntry(entry: Uint8Array): Hash;
//# sourceMappingURL=tiles.d.ts.map