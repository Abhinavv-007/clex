/** Encode text using UTF-8. */
export declare function utf8(text: string): Uint8Array;
/** Decode UTF-8 and reject malformed byte sequences. */
export declare function fromUtf8(bytes: Uint8Array): string;
/** Encode bytes as canonical padded RFC 4648 base64. */
export declare function encodeBase64(bytes: Uint8Array): string;
/** Decode canonical padded RFC 4648 base64. */
export declare function decodeBase64(value: string): Uint8Array;
/** Encode bytes as lowercase hexadecimal. */
export declare function encodeHex(bytes: Uint8Array): string;
/** Decode an even-length lowercase or uppercase hexadecimal string. */
export declare function decodeHex(value: string): Uint8Array;
/** Constant-time equality for equal-length byte strings. */
export declare function equalBytes(left: Uint8Array, right: Uint8Array): boolean;
//# sourceMappingURL=encoding.d.ts.map