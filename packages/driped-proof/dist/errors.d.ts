/** Error raised when input or proof data does not satisfy the Driped Proof format. */
export declare class ProofError extends Error {
    /** Stable machine-readable failure category. */
    readonly code: string;
    constructor(message: string, code?: string);
}
/** Raise a typed protocol error when a condition is false. */
export declare function invariant(condition: unknown, message: string, code?: string): asserts condition;
//# sourceMappingURL=errors.d.ts.map