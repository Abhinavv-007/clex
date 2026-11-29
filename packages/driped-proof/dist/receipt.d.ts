import type { VerifierKey } from "./note.js";
import type { Checkpoint, VerifiedCosigner } from "./checkpoint.js";
import type { LogEntry } from "./commit.js";
/** JSON receipt format returned for one committed log entry. */
export interface Receipt {
    v: 1;
    origin: string;
    index: number;
    entry: string;
    checkpoint: string;
    proof: string[];
}
/** Optional witness threshold applied while verifying a receipt. */
export interface VerifyReceiptOptions {
    cosignerKeys?: readonly (VerifierKey | string)[];
    minCosigners?: number;
    expectedOrigin?: string;
    expectedCommitment?: string;
    now?: number;
}
/** Result returned by receipt verification. Failures are reported, not thrown. */
export type VerifyReceiptResult = {
    ok: true;
    entry: LogEntry;
    checkpoint: Checkpoint;
    cosigners: VerifiedCosigner[];
} | {
    ok: false;
    reason: string;
};
/** Verify the signed checkpoint, optional witness threshold, entry bytes, and inclusion proof. */
export declare function verifyReceipt(input: unknown, verifierKeys: readonly (VerifierKey | string)[], options?: VerifyReceiptOptions): VerifyReceiptResult;
//# sourceMappingURL=receipt.d.ts.map