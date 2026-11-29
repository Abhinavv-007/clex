import { sha256 } from "@noble/hashes/sha2.js";
import { ProofError, invariant } from "./errors.js";
import { decodeHex, equalBytes, fromUtf8, utf8 } from "./encoding.js";
import { jcs, jcsBytes } from "./jcs.js";
/** Compute SHA-256(salt || UTF8(JCS(event))) using a fresh 32-byte salt by default. */
export function commit(event, salt) {
    const canonical = jcsBytes(event);
    let secret = salt;
    if (secret === undefined) {
        const cryptoProvider = globalThis.crypto;
        if (cryptoProvider === undefined || typeof cryptoProvider.getRandomValues !== "function") {
            throw new ProofError("A cryptographically secure random source is unavailable");
        }
        secret = cryptoProvider.getRandomValues(new Uint8Array(32));
    }
    invariant(secret instanceof Uint8Array && secret.length === 32, "A commitment salt must be 32 bytes");
    const saltCopy = secret.slice();
    const input = new Uint8Array(saltCopy.length + canonical.length);
    input.set(saltCopy);
    input.set(canonical, saltCopy.length);
    const digest = sha256(input);
    return {
        c: Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join(""),
        salt: saltCopy
    };
}
/** Verify an event commitment against an explicit 32-byte salt. */
export function verifyCommitment(event, salt, expected) {
    if (!/^[0-9a-f]{64}$/.test(expected) || !(salt instanceof Uint8Array) || salt.length !== 32) {
        return false;
    }
    try {
        return equalBytes(decodeHex(commit(event, salt).c), decodeHex(expected));
    }
    catch (error) {
        if (error instanceof ProofError)
            return false;
        throw error;
    }
}
function validateEntry(value) {
    invariant(value !== null && typeof value === "object" && !Array.isArray(value), "Entry must be an object");
    const record = value;
    const keys = Object.keys(record).sort();
    invariant(keys.join(",") === "c,kind,t,v", "Entry has missing or unknown fields");
    invariant(record.v === 1, "Unsupported entry version");
    invariant(typeof record.kind === "string" && record.kind.length > 0, "Entry kind must be a non-empty string");
    invariant(Number.isSafeInteger(record.t), "Entry timestamp must be an integer");
    invariant(typeof record.c === "string" && /^[0-9a-f]{64}$/.test(record.c), "Invalid entry commitment");
}
/** Encode a log entry as strict JCS UTF-8 bytes. */
export function encodeEntry(entry) {
    validateEntry(entry);
    return jcsBytes(entry);
}
/** Decode and validate an entry, rejecting noncanonical JSON or an invalid schema. */
export function decodeEntry(bytes) {
    let text;
    let parsed;
    try {
        text = fromUtf8(bytes);
        parsed = JSON.parse(text);
    }
    catch (error) {
        if (error instanceof ProofError)
            throw error;
        throw new ProofError("Invalid entry JSON", "INVALID_ENTRY");
    }
    validateEntry(parsed);
    invariant(jcs(parsed) === text, "Entry JSON is not canonical JCS", "INVALID_ENTRY");
    return parsed;
}
/** Make a 32-byte SHA-256 digest of a salt and canonicalized event. */
export function commitmentDigest(event, salt) {
    return decodeHex(commit(event, salt).c);
}
/** Encode raw text to bytes using UTF-8 for protocol construction. */
export function entryTextBytes(text) {
    return utf8(text);
}
//# sourceMappingURL=commit.js.map