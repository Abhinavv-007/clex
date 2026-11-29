import { invariant, ProofError } from "./errors.js";
import { decodeBase64, decodeHex, equalBytes } from "./encoding.js";
import { verifyCheckpoint } from "./checkpoint.js";
import { decodeEntry } from "./commit.js";
import { leafHash, verifyInclusion } from "./merkle.js";
function parseReceipt(value) {
    invariant(value !== null && typeof value === "object" && !Array.isArray(value), "Receipt must be an object");
    const record = value;
    invariant(Object.keys(record).sort().join(",") === "checkpoint,entry,index,origin,proof,v", "Receipt has missing or unknown fields");
    invariant(record.v === 1, "Unsupported receipt version");
    invariant(typeof record.origin === "string" && record.origin.length > 0, "Invalid receipt origin");
    invariant(Number.isSafeInteger(record.index) && record.index >= 0, "Invalid receipt index");
    invariant(typeof record.entry === "string", "Receipt entry must be base64");
    invariant(typeof record.checkpoint === "string", "Receipt checkpoint must be a signed note");
    invariant(Array.isArray(record.proof) && record.proof.every((hash) => typeof hash === "string"), "Receipt proof must be base64 hashes");
    return record;
}
/** Verify the signed checkpoint, optional witness threshold, entry bytes, and inclusion proof. */
export function verifyReceipt(input, verifierKeys, options = {}) {
    try {
        const receipt = parseReceipt(input);
        const minCosigners = options.minCosigners ?? 0;
        invariant(Number.isSafeInteger(minCosigners) && minCosigners >= 0, "Invalid minimum cosigner count");
        const cosignerKeys = options.cosignerKeys ?? [];
        const verified = verifyCheckpoint(receipt.checkpoint, verifierKeys, cosignerKeys, {
            ...(options.now === undefined ? {} : { now: options.now })
        });
        invariant(verified.checkpoint.origin === receipt.origin, "Receipt origin does not match checkpoint");
        if (options.expectedOrigin !== undefined) {
            invariant(receipt.origin === options.expectedOrigin, "Receipt origin does not match expected origin");
        }
        invariant(BigInt(receipt.index) < verified.checkpoint.size, "Receipt index is outside checkpoint tree");
        invariant(verified.cosigners.length >= minCosigners, "Checkpoint does not have enough trusted cosignatures");
        const entryBytes = decodeBase64(receipt.entry);
        const entry = decodeEntry(entryBytes);
        if (options.expectedCommitment !== undefined) {
            invariant(/^[0-9a-f]{64}$/.test(options.expectedCommitment), "Expected commitment must be lowercase SHA-256 hex");
            invariant(equalBytes(decodeHex(entry.c), decodeHex(options.expectedCommitment)), "Receipt commitment does not match expected commitment");
        }
        const proof = receipt.proof.map((hash) => {
            invariant(typeof hash === "string", "Inclusion proof element must be base64");
            const decoded = decodeBase64(hash);
            invariant(decoded.length === 32, "Inclusion proof hash must be 32 bytes");
            return decoded;
        });
        invariant(verifyInclusion(leafHash(entryBytes), receipt.index, verified.checkpoint.size, proof, verified.checkpoint.root), "Receipt inclusion proof does not verify");
        return {
            ok: true,
            entry,
            checkpoint: verified.checkpoint,
            cosigners: verified.cosigners
        };
    }
    catch (error) {
        return {
            ok: false,
            reason: error instanceof ProofError ? error.message : "Receipt verification failed"
        };
    }
}
//# sourceMappingURL=receipt.js.map