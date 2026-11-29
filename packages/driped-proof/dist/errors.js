/** Error raised when input or proof data does not satisfy the Driped Proof format. */
export class ProofError extends Error {
    /** Stable machine-readable failure category. */
    code;
    constructor(message, code = "INVALID_PROOF") {
        super(message);
        this.name = "ProofError";
        this.code = code;
    }
}
/** Raise a typed protocol error when a condition is false. */
export function invariant(condition, message, code) {
    if (!condition)
        throw new ProofError(message, code);
}
//# sourceMappingURL=errors.js.map