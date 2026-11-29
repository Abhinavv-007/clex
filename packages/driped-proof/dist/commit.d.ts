/** Result of committing to an event with an owner-held salt. */
export interface Commitment {
    /** Lowercase hexadecimal SHA-256 commitment. */
    c: string;
    /** Secret 32-byte random salt, retained by the event owner. */
    salt: Uint8Array;
}
/** Compute SHA-256(salt || UTF8(JCS(event))) using a fresh 32-byte salt by default. */
export declare function commit(event: unknown, salt?: Uint8Array): Commitment;
/** Verify an event commitment against an explicit 32-byte salt. */
export declare function verifyCommitment(event: unknown, salt: Uint8Array, expected: string): boolean;
/** A versioned, privacy-preserving entry stored in the log. */
export interface LogEntry {
    /** Format version. */
    v: 1;
    /** Application-specific event kind. */
    kind: string;
    /** Unix timestamp in integer seconds. */
    t: number;
    /** Lowercase SHA-256 commitment. */
    c: string;
}
/** Encode a log entry as strict JCS UTF-8 bytes. */
export declare function encodeEntry(entry: LogEntry): Uint8Array;
/** Decode and validate an entry, rejecting noncanonical JSON or an invalid schema. */
export declare function decodeEntry(bytes: Uint8Array): LogEntry;
/** Make a 32-byte SHA-256 digest of a salt and canonicalized event. */
export declare function commitmentDigest(event: unknown, salt: Uint8Array): Uint8Array;
/** Encode raw text to bytes using UTF-8 for protocol construction. */
export declare function entryTextBytes(text: string): Uint8Array;
//# sourceMappingURL=commit.d.ts.map