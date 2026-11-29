import { sha256 } from "@noble/hashes/sha2.js";
import { equalBytes } from "./encoding.js";
import { invariant, ProofError } from "./errors.js";
import { nodeHash } from "./merkle.js";
const MAGIC = Uint8Array.of(0x44, 0x52, 0x50, 0x01);
function readUint64(bytes, offset) {
    let value = 0n;
    for (let index = 0; index < 8; index += 1)
        value = (value << 8n) | BigInt(bytes[offset + index] ?? 0);
    return value;
}
function writeUint64(bytes, offset, value) {
    for (let index = 7; index >= 0; index -= 1) {
        bytes[offset + index] = Number(value & 0xffn);
        value >>= 8n;
    }
}
/**
 * Incremental RFC 6962 right edge. Appended values must already be leaf hashes;
 * its binary peaks are a compact-range representation suitable for persistence.
 */
export class RightEdge {
    count = 0n;
    peaks = [];
    /** Number of appended leaf hashes. */
    get size() {
        return this.count;
    }
    /** Append one RFC 6962 leaf hash to the right edge. */
    append(leaf) {
        invariant(leaf instanceof Uint8Array && leaf.length === 32, "A leaf hash must be 32 bytes");
        invariant(this.count < 0x7fffffffffffffffn, "Tree size exceeds signed 64-bit range");
        let carry = leaf.slice();
        let level = 0;
        let prior = this.count;
        while ((prior & 1n) === 1n) {
            const left = this.peaks[level];
            invariant(left !== undefined, "Corrupt compact range");
            carry = nodeHash(left, carry);
            this.peaks[level] = undefined;
            prior >>= 1n;
            level += 1;
        }
        this.peaks[level] = carry;
        this.count += 1n;
    }
    /** Return the Merkle root of all appended leaves. */
    root() {
        if (this.count === 0n)
            return sha256(new Uint8Array());
        let result;
        for (let level = 0; level < this.peaks.length; level += 1) {
            const peak = this.peaks[level];
            if (peak !== undefined)
                result = result === undefined ? peak : nodeHash(peak, result);
        }
        invariant(result !== undefined, "Corrupt compact range");
        return result;
    }
    /** Serialize the compact range as a versioned, fixed-width binary record. */
    serialize() {
        const peakCount = [...this.peaks].filter((peak) => peak !== undefined).length;
        const output = new Uint8Array(12 + peakCount * 32 + 32);
        output.set(MAGIC);
        writeUint64(output, 4, this.count);
        let offset = 12;
        for (let level = this.peaks.length - 1; level >= 0; level -= 1) {
            const peak = this.peaks[level];
            if (peak !== undefined) {
                output.set(peak, offset);
                offset += 32;
            }
        }
        output.set(sha256(output.subarray(0, offset)), offset);
        return output;
    }
    /** Restore a compact range previously produced by {@link RightEdge.serialize}. */
    static deserialize(bytes) {
        if (!(bytes instanceof Uint8Array) || bytes.length < 12) {
            throw new ProofError("Truncated compact range");
        }
        invariant(MAGIC.every((byte, index) => bytes[index] === byte), "Unknown compact range version");
        const count = readUint64(bytes, 4);
        invariant(count <= 0x7fffffffffffffffn, "Tree size exceeds signed 64-bit range");
        const levels = [];
        for (let bit = 0; bit < 63; bit += 1)
            if (((count >> BigInt(bit)) & 1n) === 1n)
                levels.push(bit);
        const payloadLength = 12 + levels.length * 32;
        invariant(bytes.length === payloadLength + 32, "Invalid compact range length");
        invariant(equalBytes(sha256(bytes.subarray(0, payloadLength)), bytes.subarray(payloadLength)), "Corrupt compact range checksum");
        const edge = new RightEdge();
        edge.count = count;
        let offset = 12;
        for (const level of levels.reverse()) {
            edge.peaks[level] = bytes.slice(offset, offset + 32);
            offset += 32;
        }
        return edge;
    }
}
/** Compatibility alias for callers that use the compact-range name. */
export { RightEdge as CompactRange };
//# sourceMappingURL=right-edge.js.map