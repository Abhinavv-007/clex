import { sha256 } from "@noble/hashes/sha2.js";
import { invariant, ProofError } from "./errors.js";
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
function checkHash(hash) {
    invariant(hash instanceof Uint8Array && hash.length === 32, "A Merkle hash must be 32 bytes");
}
/** Return SHA-256(0x00 || data), the RFC 6962 leaf hash. */
export function leafHash(data) {
    return sha256(concat(Uint8Array.of(0), data));
}
/** Return SHA-256(0x01 || left || right), the RFC 6962 interior-node hash. */
export function nodeHash(left, right) {
    checkHash(left);
    checkHash(right);
    return sha256(concat(Uint8Array.of(1), left, right));
}
/** Compute the RFC 6962 Merkle Tree Hash from leaf input bytes. */
export function rootFromLeaves(leaves) {
    if (leaves.length === 0)
        return sha256(new Uint8Array());
    if (leaves.length === 1)
        return leafHash(leaves[0] ?? new Uint8Array());
    const split = 2 ** Math.floor(Math.log2(leaves.length - 1));
    return nodeHash(rootFromLeaves(leaves.slice(0, split)), rootFromLeaves(leaves.slice(split)));
}
function largestPowerOfTwoLessThan(size) {
    invariant(size > 1n, "Tree size must be greater than one");
    let power = 1n;
    while (power * 2n < size)
        power *= 2n;
    return power;
}
function toBigInt(value, label) {
    if (typeof value === "number") {
        invariant(Number.isSafeInteger(value) && value >= 0, `${label} must be a non-negative safe integer`);
        return BigInt(value);
    }
    invariant(value >= 0n, `${label} must be non-negative`);
    return value;
}
/** Hash a contiguous sequence of already-hashed leaves using RFC 6962 tree shape. */
export function rootFromLeafHashes(hashes) {
    for (const hash of hashes)
        checkHash(hash);
    if (hashes.length === 0)
        return sha256(new Uint8Array());
    if (hashes.length === 1)
        return hashes[0] ?? new Uint8Array(32);
    const split = 2 ** Math.floor(Math.log2(hashes.length - 1));
    return nodeHash(rootFromLeafHashes(hashes.slice(0, split)), rootFromLeafHashes(hashes.slice(split)));
}
function rangeHash(start, size, hashAt) {
    if (size === 0n)
        return sha256(new Uint8Array());
    if (size === 1n) {
        const hash = hashAt(start);
        checkHash(hash);
        return hash;
    }
    const split = largestPowerOfTwoLessThan(size);
    return nodeHash(rangeHash(start, split, hashAt), rangeHash(start + split, size - split, hashAt));
}
function inclusionPath(start, size, index, hashAt) {
    if (size === 1n)
        return [];
    const split = largestPowerOfTwoLessThan(size);
    if (index < split) {
        return [
            ...inclusionPath(start, split, index, hashAt),
            rangeHash(start + split, size - split, hashAt)
        ];
    }
    return [
        ...inclusionPath(start + split, size - split, index - split, hashAt),
        rangeHash(start, split, hashAt)
    ];
}
/** Build an inclusion path for a leaf using a callback that returns leaf hashes. */
export function inclusionProof(index, size, hashAt) {
    const i = toBigInt(index, "Index");
    const n = toBigInt(size, "Tree size");
    invariant(n > 0n, "Cannot prove inclusion in an empty tree");
    invariant(i < n, "Index is outside the tree");
    return inclusionPath(0n, n, i, hashAt);
}
function inclusionLength(index, size) {
    if (size === 1n)
        return 0;
    const split = largestPowerOfTwoLessThan(size);
    return index < split
        ? inclusionLength(index, split) + 1
        : inclusionLength(index - split, size - split) + 1;
}
/** Verify a leaf hash's RFC 6962 inclusion path and reject noncanonical path lengths. */
export function verifyInclusion(hash, index, size, proof, root) {
    try {
        checkHash(hash);
        checkHash(root);
        const i = toBigInt(index, "Index");
        const n = toBigInt(size, "Tree size");
        invariant(n > 0n && i < n, "Index is outside the tree");
        invariant(proof.length === inclusionLength(i, n), "Wrong inclusion proof length");
        for (const item of proof)
            checkHash(item);
        let fn = i;
        let sn = n - 1n;
        let computed = hash;
        for (const sibling of proof) {
            if (fn % 2n === 1n || fn === sn) {
                computed = nodeHash(sibling, computed);
                while (fn !== 0n && fn % 2n === 0n) {
                    fn >>= 1n;
                    sn >>= 1n;
                }
            }
            else {
                computed = nodeHash(computed, sibling);
            }
            fn >>= 1n;
            sn >>= 1n;
        }
        invariant(sn === 0n, "Wrong inclusion proof length");
        return equalHash(computed, root);
    }
    catch (error) {
        if (error instanceof ProofError)
            return false;
        throw error;
    }
}
function equalHash(left, right) {
    if (left.length !== right.length)
        return false;
    let difference = 0;
    for (let index = 0; index < left.length; index += 1) {
        difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
    }
    return difference === 0;
}
function subproof(m, start, n, complete, hashAt) {
    if (m === n)
        return complete ? [] : [rangeHash(start, n, hashAt)];
    const split = largestPowerOfTwoLessThan(n);
    if (m <= split) {
        return [
            ...subproof(m, start, split, complete, hashAt),
            rangeHash(start + split, n - split, hashAt)
        ];
    }
    return [
        ...subproof(m - split, start + split, n - split, false, hashAt),
        rangeHash(start, split, hashAt)
    ];
}
/** Build an RFC 9162 consistency path between two tree sizes. */
export function consistencyProof(oldSize, newSize, hashAt) {
    const m = toBigInt(oldSize, "Old tree size");
    const n = toBigInt(newSize, "New tree size");
    invariant(m <= n, "Old tree size cannot exceed new tree size");
    if (m === 0n || m === n)
        return [];
    return subproof(m, 0n, n, true, hashAt);
}
/**
 * Verify an RFC 9162 consistency path, including empty-tree and equal-size cases.
 * For an empty old tree, the proof must be empty and `oldRoot` must be SHA-256("").
 */
export function verifyConsistency(oldSize, newSize, oldRoot, newRoot, proof) {
    try {
        const m = toBigInt(oldSize, "Old tree size");
        const n = toBigInt(newSize, "New tree size");
        checkHash(oldRoot);
        checkHash(newRoot);
        invariant(m <= n, "Old tree size cannot exceed new tree size");
        for (const hash of proof)
            checkHash(hash);
        if (m === 0n)
            return proof.length === 0 && equalHash(oldRoot, sha256(new Uint8Array()));
        if (m === n)
            return proof.length === 0 && equalHash(oldRoot, newRoot);
        invariant(proof.length > 0, "Consistency proof is empty");
        const path = [...proof];
        if ((m & (m - 1n)) === 0n)
            path.unshift(oldRoot);
        let fn = m - 1n;
        let sn = n - 1n;
        while ((fn & 1n) === 1n) {
            fn >>= 1n;
            sn >>= 1n;
        }
        let first = path[0];
        let second = path[0];
        invariant(first !== undefined && second !== undefined, "Consistency proof is empty");
        for (const item of path.slice(1)) {
            if (sn === 0n)
                throw new ProofError("Wrong consistency proof length");
            if ((fn & 1n) === 1n || fn === sn) {
                first = nodeHash(item, first);
                second = nodeHash(item, second);
                while ((fn & 1n) === 0n && fn !== 0n) {
                    fn >>= 1n;
                    sn >>= 1n;
                }
            }
            else {
                second = nodeHash(second, item);
            }
            fn >>= 1n;
            sn >>= 1n;
        }
        return sn === 0n && equalHash(first, oldRoot) && equalHash(second, newRoot);
    }
    catch (error) {
        if (error instanceof ProofError)
            return false;
        throw error;
    }
}
/** Split a byte sequence into no copies except for its returned leaf references. */
export function assertHash(hash) {
    checkHash(hash);
}
//# sourceMappingURL=merkle.js.map