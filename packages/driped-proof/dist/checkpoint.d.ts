import { type ParsedNote, type VerifierKey, type VerifiedNoteKey } from "./note.js";
/** Maximum signed-note checkpoint tree size, per C2SP tlog-checkpoint. */
export declare const MAX_CHECKPOINT_SIZE = 9223372036854775807n;
/** Parsed mandatory fields and optional extension lines from a checkpoint. */
export interface Checkpoint {
    origin: string;
    size: bigint;
    root: Uint8Array;
    extensions: string[];
}
/** Result of verifying a signed checkpoint and any explicitly trusted cosigners. */
export interface VerifiedCheckpoint {
    checkpoint: Checkpoint;
    note: ParsedNote;
    verifiedKeys: VerifiedNoteKey[];
    cosigners: VerifiedCosigner[];
}
/** Identity and timestamp of a successfully verified cosignature. */
export interface VerifiedCosigner {
    name: string;
    keyId: string;
    timestamp: bigint;
}
/** Verification policy for timestamped cosignatures. */
export interface VerifyCheckpointOptions {
    now?: number;
}
/** Parse a checkpoint body or a full signed-note checkpoint. */
export declare function parseCheckpoint(input: string): Checkpoint;
/** Format a checkpoint note body with canonical decimal and base64 fields. */
export declare function formatCheckpoint(checkpoint: Checkpoint): string;
/** Verify a signed checkpoint against a log key and optional C2SP cosigner keys. */
export declare function verifyCheckpoint(signedCheckpoint: string, verifierKeys: readonly (VerifierKey | string)[], cosignerKeys?: readonly (VerifierKey | string)[], options?: VerifyCheckpointOptions): VerifiedCheckpoint;
/** Validate a C2SP cosigner key type for an application-level threshold. */
export declare function isCosignerKey(key: VerifierKey | string): boolean;
/** Parse a root hash from canonical base64 without an associated checkpoint. */
export declare function parseCheckpointRoot(encoded: string): Uint8Array;
//# sourceMappingURL=checkpoint.d.ts.map