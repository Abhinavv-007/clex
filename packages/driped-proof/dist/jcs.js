import { ProofError } from "./errors.js";
function assertUnicode(value) {
    for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        if (code >= 0xd800 && code <= 0xdbff) {
            const next = value.charCodeAt(index + 1);
            if (next < 0xdc00 || next > 0xdfff)
                throw new ProofError("Lone surrogate in JSON string");
            index += 1;
        }
        else if (code >= 0xdc00 && code <= 0xdfff) {
            throw new ProofError("Lone surrogate in JSON string");
        }
    }
}
function canonical(value, active) {
    if (value === null)
        return "null";
    if (typeof value === "string") {
        assertUnicode(value);
        return JSON.stringify(value);
    }
    if (typeof value === "boolean")
        return value ? "true" : "false";
    if (typeof value === "number") {
        if (!Number.isFinite(value))
            throw new ProofError("JCS does not support non-finite numbers");
        return JSON.stringify(value);
    }
    if (typeof value !== "object")
        throw new ProofError("Value is not representable as JSON");
    if (active.has(value))
        throw new ProofError("Cyclic value is not valid JSON");
    active.add(value);
    try {
        if (Array.isArray(value)) {
            const descriptors = Object.getOwnPropertyDescriptors(value);
            const fields = [];
            for (let index = 0; index < value.length; index += 1) {
                const descriptor = descriptors[String(index)];
                if (descriptor === undefined || !("value" in descriptor)) {
                    throw new ProofError("Sparse arrays and accessors are not valid JSON values");
                }
                fields.push(canonical(descriptor.value, active));
            }
            for (const key of Reflect.ownKeys(value)) {
                if (typeof key === "symbol" || (key !== "length" && !/^(0|[1-9]\d*)$/.test(key))) {
                    throw new ProofError("Arrays cannot have extra JSON properties");
                }
            }
            return `[${fields.join(",")}]`;
        }
        const prototype = Object.getPrototypeOf(value);
        if (prototype !== Object.prototype && prototype !== null) {
            throw new ProofError("Only plain objects are valid JSON values");
        }
        if (Object.getOwnPropertySymbols(value).length !== 0) {
            throw new ProofError("Symbol keys are not valid JSON values");
        }
        const descriptors = Object.getOwnPropertyDescriptors(value);
        const keys = Object.keys(descriptors).sort();
        const fields = [];
        for (const key of keys) {
            assertUnicode(key);
            const descriptor = descriptors[key];
            if (descriptor === undefined || !descriptor.enumerable || !("value" in descriptor)) {
                throw new ProofError("Non-enumerable and accessor properties are not valid JSON values");
            }
            fields.push(`${JSON.stringify(key)}:${canonical(descriptor.value, active)}`);
        }
        return `{${fields.join(",")}}`;
    }
    finally {
        active.delete(value);
    }
}
/** Canonicalize a JSON-compatible value according to RFC 8785 JCS. */
export function jcs(value) {
    return canonical(value, new Set());
}
/** Return the canonical UTF-8 encoding of a JSON-compatible value. */
export function jcsBytes(value) {
    return new TextEncoder().encode(jcs(value));
}
//# sourceMappingURL=jcs.js.map