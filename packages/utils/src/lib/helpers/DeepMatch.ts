/**
 * Whether two values are the same as primitives: SameValueZero (`NaN` is `NaN`, `0` is `-0`)
 * @param a
 * @param b
 */
function sameValueZero(a: unknown, b: unknown): boolean {
    return a === b || (a !== a && b !== b)
}

/**
 * Whether a value is one of the views of an `ArrayBuffer` holding numbers (a typed array, not a `DataView`)
 * @param value
 */
function isTypedArray(value: unknown): value is ArrayLike<number | bigint> & ArrayBufferView {
    return ArrayBuffer.isView(value) && !(value instanceof DataView)
}

/**
 * Whether the value matches the subset, the pairs being compared kept to stop at circular references
 * @param subset
 * @param value
 * @param seen
 */
function matches(subset: unknown, value: unknown, seen: WeakMap<object, WeakSet<object>>): boolean {
    if (typeof subset !== 'object' || subset === null) return sameValueZero(subset, value)
    if (typeof value !== 'object' || value === null) return false
    //A pair being compared further up (a circular reference): it matches unless another part does not
    let comparing: WeakSet<object> | undefined = seen.get(subset)
    if (comparing?.has(value)) return true
    if (!comparing) seen.set(subset, comparing = new WeakSet())
    comparing.add(value)
    try {
        return matchesObject(subset, value, seen)
    } finally {
        //Only the pairs being compared are kept: a pair which did not match (a candidate of a set) is compared again
        comparing.delete(value)
    }
}

/**
 * Whether the value (an object) matches the subset (an object)
 * @param subset
 * @param value
 * @param seen
 */
function matchesObject(subset: object, value: object, seen: WeakMap<object, WeakSet<object>>): boolean {
    if (subset instanceof Date) return value instanceof Date && sameValueZero(subset.getTime(), value.getTime())
    if (subset instanceof RegExp) return value instanceof RegExp && subset.source === value.source && subset.flags === value.flags
    if (isTypedArray(subset)) {
        if (!isTypedArray(value) || Object.getPrototypeOf(subset) !== Object.getPrototypeOf(value) || subset.length !== value.length) return false
        for (let index: number = 0; index < subset.length; index++) if (!sameValueZero(subset[index], value[index])) return false
        return true
    }
    if (subset instanceof DataView) {
        if (!(value instanceof DataView) || subset.byteLength !== value.byteLength) return false
        for (let index: number = 0; index < subset.byteLength; index++) if (subset.getUint8(index) !== value.getUint8(index)) return false
        return true
    }
    if (subset instanceof Map) {
        if (!(value instanceof Map)) return false
        for (const [key, entry] of subset) if (!value.has(key) || !matches(entry, value.get(key), seen)) return false
        return true
    }
    if (subset instanceof Set) {
        if (!(value instanceof Set)) return false
        for (const element of subset) {
            if (value.has(element)) continue
            if (typeof element !== 'object' || element === null) return false
            let found: boolean = false
            for (const candidate of value) {
                if (matches(element, candidate, seen)) {
                    found = true
                    break
                }
            }
            if (!found) return false
        }
        return true
    }
    if (Array.isArray(subset)) {
        if (!Array.isArray(value) || subset.length !== value.length) return false
        for (let index: number = 0; index < subset.length; index++) if (!matches(subset[index], value[index], seen)) return false
        return true
    }
    for (const key of Reflect.ownKeys(subset)) {
        if (!Object.prototype.propertyIsEnumerable.call(subset, key)) continue
        if (!(key in value) || !matches((subset as Record<PropertyKey, unknown>)[key], (value as Record<PropertyKey, unknown>)[key], seen)) return false
    }
    return true
}

/**
 * Tell whether a value contains a subset: every enumerable field of the subset (string and symbol keys) is present in
 * the value with a matching value, at every depth; the value may have additional fields. The comparisons:
 * - primitives: SameValueZero (`NaN` matches `NaN`, `0` matches `-0`); functions: the same function;
 * - arrays: an array of the same length, each element matching (an element may be a subset of the value's element);
 * - `Date`: the same time; `RegExp`: the same source and flags; typed arrays: the same type, length and elements;
 * - `Map`: every key of the subset present in the value, with a matching value; `Set`: every element of the subset
 *   present in the value (an object element must match one of the value's elements);
 * - other objects, including class instances: their fields, whatever their prototypes (a field the value inherits
 *   counts).
 *
 * Circular references are compared once.
 * @param subset The expected fields.
 * @param value The value to check.
 * @returns `true` when the value contains the subset.
 * @example
 * ```typescript
 * import {deepMatch} from 'lakutata/utils'
 *
 * const order: object = {id: 7, customer: {name: 'Ada', country: 'GB'}, items: [{sku: 'A1', quantity: 2}]}
 * console.log(deepMatch({customer: {country: 'GB'}}, order), deepMatch({items: [{sku: 'A1'}]}, order), deepMatch({id: 8}, order))
 * //true true false
 * ```
 */
export function deepMatch(subset: unknown, value: unknown): boolean {
    return matches(subset, value, new WeakMap())
}
