/** C2SP signed-note signature type identifiers used by Proof Core. */
export declare const NOTE_SIGNATURE_TYPE: {
    readonly ed25519: 1;
    readonly ed25519Cosignature: 4;
};
/** Parsed signed-note signature line, including its raw payload. */
export interface NoteSignature {
    name: string;
    keyId: Uint8Array;
    value: Uint8Array;
}
/** Parsed C2SP signed note with the exact signed note-text bytes. */
export interface ParsedNote {
    body: string;
    signatures: NoteSignature[];
    signedText: string;
}
/** Trusted verifier key parsed from a C2SP vkey string. */
export interface VerifierKey {
    name: string;
    keyId: Uint8Array;
    signatureType: number;
    publicKey: Uint8Array;
}
/** A verified key identity from one signed-note signature. */
export interface VerifiedNoteKey {
    name: string;
    signatureType: number;
}
/** Parse a strict C2SP verifier-key string, `name+hex-key-id+base64(type||key)`. */
export declare function parseVerifierKey(value: string): VerifierKey;
/** Format a C2SP verifier-key string for a supported public key. */
export declare function formatVerifierKey(name: string, signatureType: number, publicKey: Uint8Array): string;
/** Parse and strictly validate a C2SP signed note. */
export declare function parseSignedNote(signedText: string): ParsedNote;
/** Return a deterministic Ed25519 public key from a 32-byte seed. */
export declare function ed25519PublicKey(seed: Uint8Array): Uint8Array;
/** Sign a note text using a 32-byte Ed25519 seed and return the complete signed note. */
export declare function signNote(noteText: string, name: string, seed: Uint8Array): string;
/** Return a verifier-key string for a C2SP Ed25519 signing seed. */
export declare function verifierKeyForSeed(name: string, seed: Uint8Array): string;
/** Return a C2SP Ed25519 cosignature/v1 verifier key for a 32-byte seed. */
export declare function verifierKeyForCosignerSeed(name: string, seed: Uint8Array): string;
/** Create `keyID || uint64be(timestamp) || signature` for a checkpoint body. */
export declare function cosignCheckpoint(checkpointBody: string, name: string, seed: Uint8Array, timestampSeconds: number | bigint): Uint8Array;
/** Verify the signatures from the provided trusted keys; unknown keys are ignored. */
export declare function verifySignedNote(signedText: string, verifierKeys: readonly (VerifierKey | string)[]): VerifiedNoteKey[];
/** Verify a supported Ed25519 log signature or Ed25519 cosignature/v1. */
export declare function verifyCheckpointSignature(signature: NoteSignature, key: VerifierKey, checkpoint: {
    origin: string;
    size: bigint;
    root: Uint8Array;
    extensions: readonly string[];
}): boolean;
//# sourceMappingURL=note.d.ts.map