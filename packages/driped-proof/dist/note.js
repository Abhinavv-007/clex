import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { invariant, ProofError } from "./errors.js";
import { decodeBase64, encodeBase64, encodeHex, equalBytes, fromUtf8, utf8 } from "./encoding.js";
/** C2SP signed-note signature type identifiers used by Proof Core. */
export const NOTE_SIGNATURE_TYPE = {
    ed25519: 0x01,
    ed25519Cosignature: 0x04
};
function concat(...parts) {
    const length = parts.reduce((sum, part) => sum + part.length, 0);
    const result = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) {
        result.set(part, offset);
        offset += part.length;
    }
    return result;
}
function validName(name) {
    if (name.length === 0 || /\p{Z}/u.test(name) || new TextEncoder().encode(name).length > 255)
        return false;
    for (const character of name) {
        const code = character.codePointAt(0) ?? 0;
        if (character === "+" || code <= 0x20 || (code >= 0x7f && code <= 0x9f))
            return false;
    }
    return true;
}
function keyIdentifier(name, signatureType, publicKey) {
    return sha256(concat(utf8(name), Uint8Array.of(0x0a, signatureType), publicKey)).slice(0, 4);
}
/** Parse a strict C2SP verifier-key string, `name+hex-key-id+base64(type||key)`. */
export function parseVerifierKey(value) {
    const nameEnd = value.indexOf("+");
    const keyIdEnd = value.indexOf("+", nameEnd + 1);
    invariant(nameEnd > 0 && keyIdEnd > nameEnd + 1 && keyIdEnd < value.length - 1, "Verifier key must have three plus-separated fields", "INVALID_KEY");
    const name = value.slice(0, nameEnd);
    const keyIdText = value.slice(nameEnd + 1, keyIdEnd);
    const encodedKey = value.slice(keyIdEnd + 1);
    invariant(validName(name), "Invalid verifier key name", "INVALID_KEY");
    invariant(/^[0-9a-f]{8}$/.test(keyIdText), "Invalid verifier key ID", "INVALID_KEY");
    const material = decodeBase64(encodedKey);
    invariant(material.length >= 2, "Verifier key material is truncated", "INVALID_KEY");
    const signatureType = material[0] ?? 0;
    const publicKey = material.slice(1);
    if (signatureType === NOTE_SIGNATURE_TYPE.ed25519 ||
        signatureType === NOTE_SIGNATURE_TYPE.ed25519Cosignature) {
        invariant(publicKey.length === 32, "Ed25519 public key must be 32 bytes", "INVALID_KEY");
    }
    else {
        throw new ProofError("Unsupported verifier-key signature type", "INVALID_KEY");
    }
    const keyId = Uint8Array.from(keyIdText.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
    invariant(equalBytes(keyIdentifier(name, signatureType, publicKey), keyId), "Verifier key ID does not match its key", "INVALID_KEY");
    return { name, keyId, signatureType, publicKey };
}
/** Format a C2SP verifier-key string for a supported public key. */
export function formatVerifierKey(name, signatureType, publicKey) {
    invariant(validName(name), "Invalid verifier key name", "INVALID_KEY");
    invariant(signatureType === NOTE_SIGNATURE_TYPE.ed25519 ||
        signatureType === NOTE_SIGNATURE_TYPE.ed25519Cosignature, "Unsupported verifier-key signature type", "INVALID_KEY");
    invariant(publicKey.length === 32, "Ed25519 public key must be 32 bytes", "INVALID_KEY");
    const keyId = encodeHex(keyIdentifier(name, signatureType, publicKey));
    return `${name}+${keyId}+${encodeBase64(concat(Uint8Array.of(signatureType), publicKey))}`;
}
/** Parse and strictly validate a C2SP signed note. */
export function parseSignedNote(signedText) {
    invariant(typeof signedText === "string" && signedText.length > 0, "Signed note is empty", "INVALID_NOTE");
    invariant(utf8(signedText).length <= 1_048_576, "Signed note exceeds 1 MiB", "INVALID_NOTE");
    invariant(!signedText.includes("\r"), "Carriage returns are forbidden in signed notes", "INVALID_NOTE");
    invariant(signedText.endsWith("\n"), "Signed note must end with a newline", "INVALID_NOTE");
    invariant(fromUtf8(utf8(signedText)) === signedText, "Signed note contains invalid Unicode", "INVALID_NOTE");
    for (const character of signedText) {
        const code = character.codePointAt(0) ?? 0;
        invariant(code === 0x0a || code >= 0x20, "Signed note contains an ASCII control character", "INVALID_NOTE");
    }
    const separator = signedText.lastIndexOf("\n\n");
    invariant(separator > 0, "Signed note is missing its signature separator", "INVALID_NOTE");
    const body = signedText.slice(0, separator + 1);
    const signatureText = signedText.slice(separator + 2);
    invariant(body.endsWith("\n"), "Signed note body must end with a newline", "INVALID_NOTE");
    const lines = signatureText.slice(0, -1).split("\n");
    invariant(lines.length >= 1 && lines.length <= 100, "Signed note must contain 1 to 100 signatures", "INVALID_NOTE");
    const signatures = [];
    const seen = new Set();
    for (const line of lines) {
        const match = /^— ([^ ]+) ([A-Za-z0-9+/]+={0,2})$/u.exec(line);
        invariant(match !== null, "Malformed signed-note signature line", "INVALID_NOTE");
        const name = match[1] ?? "";
        const encoded = match[2] ?? "";
        invariant(validName(name), "Invalid signed-note key name", "INVALID_NOTE");
        const value = decodeBase64(encoded);
        invariant(value.length >= 4, "Signed-note signature is truncated", "INVALID_NOTE");
        const keyId = value.slice(0, 4);
        const pair = `${name}+${encodeHex(keyId)}`;
        invariant(!seen.has(pair), "Duplicate signed-note key name and ID", "INVALID_NOTE");
        seen.add(pair);
        signatures.push({ name, keyId, value: value.slice(4) });
    }
    return { body, signatures, signedText };
}
/** Return a deterministic Ed25519 public key from a 32-byte seed. */
export function ed25519PublicKey(seed) {
    invariant(seed instanceof Uint8Array && seed.length === 32, "Ed25519 seed must be 32 bytes");
    return ed25519.getPublicKey(seed);
}
/** Sign a note text using a 32-byte Ed25519 seed and return the complete signed note. */
export function signNote(noteText, name, seed) {
    invariant(validName(name), "Invalid signed-note key name");
    invariant(noteText.endsWith("\n") && !noteText.includes("\r"), "Note text must end in LF");
    invariant(seed instanceof Uint8Array && seed.length === 32, "Ed25519 seed must be 32 bytes");
    const publicKey = ed25519PublicKey(seed);
    const id = keyIdentifier(name, NOTE_SIGNATURE_TYPE.ed25519, publicKey);
    const signature = ed25519.sign(utf8(noteText), seed);
    const output = concat(id, signature);
    return `${noteText}\n— ${name} ${encodeBase64(output)}\n`;
}
/** Return a verifier-key string for a C2SP Ed25519 signing seed. */
export function verifierKeyForSeed(name, seed) {
    return formatVerifierKey(name, NOTE_SIGNATURE_TYPE.ed25519, ed25519PublicKey(seed));
}
/** Return a C2SP Ed25519 cosignature/v1 verifier key for a 32-byte seed. */
export function verifierKeyForCosignerSeed(name, seed) {
    return formatVerifierKey(name, NOTE_SIGNATURE_TYPE.ed25519Cosignature, ed25519PublicKey(seed));
}
/** Create `keyID || uint64be(timestamp) || signature` for a checkpoint body. */
export function cosignCheckpoint(checkpointBody, name, seed, timestampSeconds) {
    invariant(validName(name), "Invalid cosigner name", "INVALID_KEY");
    invariant(checkpointBody.endsWith("\n") && !checkpointBody.includes("\r"), "Checkpoint body must end in LF");
    invariant(seed instanceof Uint8Array && seed.length === 32, "Ed25519 seed must be 32 bytes");
    let timestamp;
    if (typeof timestampSeconds === "number") {
        invariant(Number.isSafeInteger(timestampSeconds) && timestampSeconds >= 0, "Invalid cosignature timestamp");
        timestamp = BigInt(timestampSeconds);
    }
    else {
        timestamp = timestampSeconds;
    }
    invariant(timestamp >= 0n && timestamp <= 0xffffffffffffffffn, "Cosignature timestamp is outside uint64 range");
    const publicKey = ed25519PublicKey(seed);
    const keyId = keyIdentifier(name, NOTE_SIGNATURE_TYPE.ed25519Cosignature, publicKey);
    const message = utf8(`cosignature/v1\ntime ${timestamp}\n${checkpointBody}`);
    return concat(keyId, uint64(timestamp), ed25519.sign(message, seed));
}
/** Verify the signatures from the provided trusted keys; unknown keys are ignored. */
export function verifySignedNote(signedText, verifierKeys) {
    const note = parseSignedNote(signedText);
    const keys = verifierKeys.map((key) => (typeof key === "string" ? parseVerifierKey(key) : key));
    const verified = [];
    for (const signature of note.signatures) {
        for (const key of keys) {
            if (key.name !== signature.name || !equalBytes(key.keyId, signature.keyId))
                continue;
            invariant(key.signatureType === NOTE_SIGNATURE_TYPE.ed25519, "Only Ed25519 note signatures are valid here");
            invariant(signature.value.length === 64, "Invalid Ed25519 note signature length");
            let valid = false;
            try {
                valid = ed25519.verify(signature.value, utf8(note.body), key.publicKey);
            }
            catch {
                valid = false;
            }
            invariant(valid, "A trusted note signature did not verify", "INVALID_SIGNATURE");
            verified.push({ name: key.name, signatureType: key.signatureType });
            break;
        }
    }
    invariant(verified.length > 0, "No trusted signature verified", "INVALID_SIGNATURE");
    return verified;
}
/** Verify a supported Ed25519 log signature or Ed25519 cosignature/v1. */
export function verifyCheckpointSignature(signature, key, checkpoint) {
    if (key.signatureType === NOTE_SIGNATURE_TYPE.ed25519) {
        if (signature.value.length !== 64)
            return false;
        try {
            return ed25519.verify(signature.value, utf8(checkpointNoteText(checkpoint)), key.publicKey);
        }
        catch {
            return false;
        }
    }
    if (key.signatureType === NOTE_SIGNATURE_TYPE.ed25519Cosignature) {
        if (signature.value.length !== 72)
            return false;
        const timestamp = readUint64(signature.value.slice(0, 8));
        const message = utf8(`cosignature/v1\ntime ${timestamp}\n${checkpoint.origin}\n${checkpoint.size}\n${encodeBase64(checkpoint.root)}\n${checkpoint.extensions.map((line) => `${line}\n`).join("")}`);
        try {
            return ed25519.verify(signature.value.slice(8), message, key.publicKey);
        }
        catch {
            return false;
        }
    }
    return false;
}
function checkpointNoteText(checkpoint) {
    return `${checkpoint.origin}\n${checkpoint.size}\n${encodeBase64(checkpoint.root)}\n${checkpoint.extensions.map((line) => `${line}\n`).join("")}`;
}
function readUint64(bytes) {
    let value = 0n;
    for (const byte of bytes)
        value = (value << 8n) | BigInt(byte);
    return value;
}
function uint64(value) {
    const output = new Uint8Array(8);
    for (let index = 7; index >= 0; index -= 1) {
        output[index] = Number(value & 0xffn);
        value >>= 8n;
    }
    return output;
}
//# sourceMappingURL=note.js.map