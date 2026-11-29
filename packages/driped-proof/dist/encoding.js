import { ProofError } from "./errors.js";
const utf8Encoder = new TextEncoder();
/** Encode text using UTF-8. */
export function utf8(text) {
    return utf8Encoder.encode(text);
}
/** Decode UTF-8 and reject malformed byte sequences. */
export function fromUtf8(bytes) {
    try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    }
    catch {
        throw new ProofError("Invalid UTF-8", "INVALID_ENCODING");
    }
}
/** Encode bytes as canonical padded RFC 4648 base64. */
export function encodeBase64(bytes) {
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
    }
    return btoa(binary);
}
/** Decode canonical padded RFC 4648 base64. */
export function decodeBase64(value) {
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
        throw new ProofError("Invalid base64", "INVALID_ENCODING");
    }
    try {
        const binary = atob(value);
        const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
        if (encodeBase64(bytes) !== value)
            throw new Error("Non-canonical base64");
        return bytes;
    }
    catch {
        throw new ProofError("Invalid base64", "INVALID_ENCODING");
    }
}
/** Encode bytes as lowercase hexadecimal. */
export function encodeHex(bytes) {
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
/** Decode an even-length lowercase or uppercase hexadecimal string. */
export function decodeHex(value) {
    if (!/^(?:[0-9a-fA-F]{2})*$/.test(value)) {
        throw new ProofError("Invalid hexadecimal", "INVALID_ENCODING");
    }
    return Uint8Array.from({ length: value.length / 2 }, (_, index) => Number.parseInt(value.slice(index * 2, index * 2 + 2), 16));
}
/** Constant-time equality for equal-length byte strings. */
export function equalBytes(left, right) {
    if (left.length !== right.length)
        return false;
    let difference = 0;
    for (let index = 0; index < left.length; index += 1) {
        difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
    }
    return difference === 0;
}
//# sourceMappingURL=encoding.js.map