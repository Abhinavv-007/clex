import { invariant } from "./errors.js";
import { decodeBase64, encodeBase64, encodeHex, utf8 } from "./encoding.js";
import { NOTE_SIGNATURE_TYPE, parseSignedNote, parseVerifierKey, verifyCheckpointSignature } from "./note.js";
/** Maximum signed-note checkpoint tree size, per C2SP tlog-checkpoint. */
export const MAX_CHECKPOINT_SIZE = 0x7fffffffffffffffn;
function validOrigin(origin) {
    if (origin.length === 0 || /\p{Z}/u.test(origin) || utf8(origin).length > 255)
        return false;
    for (const character of origin) {
        const code = character.codePointAt(0) ?? 0;
        if (character === "+" || code <= 0x20 || (code >= 0x7f && code <= 0x9f))
            return false;
    }
    return true;
}
function hasControlCharacter(value) {
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0;
        if (code <= 0x1f || (code >= 0x7f && code <= 0x9f))
            return true;
    }
    return false;
}
function checkpointBody(input) {
    invariant(typeof input === "string" && input.length > 0, "Checkpoint is empty", "INVALID_CHECKPOINT");
    invariant(!input.includes("\r"), "Carriage returns are forbidden", "INVALID_CHECKPOINT");
    if (input.includes("\n\n"))
        return parseSignedNote(input).body;
    invariant(input.endsWith("\n"), "Checkpoint must end with a newline", "INVALID_CHECKPOINT");
    return input;
}
function parseBody(body) {
    invariant(body.endsWith("\n"), "Checkpoint body must end with a newline", "INVALID_CHECKPOINT");
    const lines = body.slice(0, -1).split("\n");
    invariant(lines.length >= 3, "Checkpoint requires origin, size, and root lines", "INVALID_CHECKPOINT");
    const origin = lines[0] ?? "";
    const sizeText = lines[1] ?? "";
    const encodedRoot = lines[2] ?? "";
    invariant(validOrigin(origin), "Invalid checkpoint origin", "INVALID_CHECKPOINT");
    invariant(/^(0|[1-9][0-9]*)$/.test(sizeText), "Checkpoint size is not canonical decimal", "INVALID_CHECKPOINT");
    const size = BigInt(sizeText);
    invariant(size <= MAX_CHECKPOINT_SIZE, "Checkpoint size exceeds 2^63-1", "INVALID_CHECKPOINT");
    const root = decodeBase64(encodedRoot);
    invariant(root.length === 32, "Checkpoint root hash must be 32 bytes", "INVALID_CHECKPOINT");
    const extensions = lines.slice(3);
    invariant(extensions.length <= 100, "Checkpoint has more than 100 extension lines", "INVALID_CHECKPOINT");
    for (const extension of extensions) {
        invariant(extension.length > 0, "Checkpoint extension lines cannot be empty", "INVALID_CHECKPOINT");
        invariant(!hasControlCharacter(extension), "Checkpoint extension contains a control character", "INVALID_CHECKPOINT");
    }
    return { origin, size, root, extensions };
}
/** Parse a checkpoint body or a full signed-note checkpoint. */
export function parseCheckpoint(input) {
    return parseBody(checkpointBody(input));
}
/** Format a checkpoint note body with canonical decimal and base64 fields. */
export function formatCheckpoint(checkpoint) {
    invariant(validOrigin(checkpoint.origin), "Invalid checkpoint origin", "INVALID_CHECKPOINT");
    invariant(checkpoint.size >= 0n && checkpoint.size <= MAX_CHECKPOINT_SIZE, "Invalid checkpoint size");
    invariant(checkpoint.root instanceof Uint8Array && checkpoint.root.length === 32, "Root hash must be 32 bytes");
    invariant(checkpoint.extensions.length <= 100, "Checkpoint has more than 100 extension lines");
    for (const extension of checkpoint.extensions) {
        invariant(extension.length > 0 && !hasControlCharacter(extension), "Invalid checkpoint extension");
    }
    return `${checkpoint.origin}\n${checkpoint.size}\n${encodeBase64(checkpoint.root)}\n${checkpoint.extensions.map((line) => `${line}\n`).join("")}`;
}
function parseKeys(keys) {
    return keys.map((key) => (typeof key === "string" ? parseVerifierKey(key) : key));
}
/** Verify a signed checkpoint against a log key and optional C2SP cosigner keys. */
export function verifyCheckpoint(signedCheckpoint, verifierKeys, cosignerKeys = [], options = {}) {
    const note = parseSignedNote(signedCheckpoint);
    const checkpoint = parseBody(note.body);
    const logKeys = parseKeys(verifierKeys);
    const cosigners = parseKeys(cosignerKeys);
    invariant(logKeys.length > 0, "At least one log verifier key is required", "INVALID_KEY");
    invariant(logKeys.every((key) => key.signatureType === NOTE_SIGNATURE_TYPE.ed25519), "Log keys must use Ed25519 signature type 0x01", "INVALID_KEY");
    invariant(cosigners.every((key) => key.signatureType === NOTE_SIGNATURE_TYPE.ed25519Cosignature), "Cosigner keys must use Ed25519 cosignature type 0x04", "INVALID_KEY");
    const now = options.now ?? Date.now() / 1000;
    invariant(Number.isFinite(now) && now >= 0 && now <= Number.MAX_SAFE_INTEGER, "Invalid verification time", "INVALID_KEY");
    const latestTimestamp = BigInt(Math.floor(now + 600));
    const trusted = [...logKeys, ...cosigners];
    const verifiedKeys = [];
    const verifiedCosigners = new Map();
    let verifiedLog = false;
    for (const signature of note.signatures) {
        const matching = trusted.filter((key) => key.name === signature.name &&
            key.keyId.length === signature.keyId.length &&
            key.keyId.every((byte, index) => byte === signature.keyId[index]));
        for (const key of matching) {
            const valid = verifyCheckpointSignature(signature, key, checkpoint);
            invariant(valid, `Trusted signature from ${key.name} did not verify`, "INVALID_SIGNATURE");
            verifiedKeys.push({ name: key.name, signatureType: key.signatureType });
            if (logKeys.includes(key))
                verifiedLog = true;
            else {
                const timestamp = signature.value.length >= 8 ? readTimestamp(signature.value.subarray(0, 8)) : 0n;
                invariant(timestamp <= latestTimestamp, `Cosignature from ${key.name} is more than 10 minutes in the future`, "INVALID_SIGNATURE");
                const keyId = encodeHex(signature.keyId);
                verifiedCosigners.set(`${key.name}+${keyId}`, { name: key.name, keyId, timestamp });
            }
            break;
        }
    }
    invariant(verifiedLog, "No trusted log signature verified", "INVALID_SIGNATURE");
    return { checkpoint, note, verifiedKeys, cosigners: [...verifiedCosigners.values()] };
}
/** Validate a C2SP cosigner key type for an application-level threshold. */
export function isCosignerKey(key) {
    const parsed = typeof key === "string" ? parseVerifierKey(key) : key;
    return parsed.signatureType === NOTE_SIGNATURE_TYPE.ed25519Cosignature;
}
function readTimestamp(bytes) {
    let value = 0n;
    for (const byte of bytes)
        value = (value << 8n) | BigInt(byte);
    return value;
}
/** Parse a root hash from canonical base64 without an associated checkpoint. */
export function parseCheckpointRoot(encoded) {
    const root = decodeBase64(encoded);
    invariant(root.length === 32, "Checkpoint root hash must be 32 bytes", "INVALID_CHECKPOINT");
    return root;
}
//# sourceMappingURL=checkpoint.js.map