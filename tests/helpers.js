// Tiny assertion helper for gjs -m test files.
// Prints PASS/FAIL per case and exits nonzero on any failure.

import System from 'system';

let passed = 0;
let failed = 0;

export function test(name, fn) {
    try {
        fn();
        passed++;
        print(`PASS: ${name}`);
    } catch (err) {
        failed++;
        print(`FAIL: ${name}: ${err?.message ?? err}`);
    }
}

export function ok(condition, message = 'expected truthy') {
    if (!condition)
        throw new Error(message);
}

export function eq(actual, expected, message = 'eq') {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e)
        throw new Error(`${message}: got ${a}, expected ${e}`);
}

// Approximate equality for floats (e.g. 0.412 * 100 = 41.199999999999996).
export function close(actual, expected, eps = 1e-9, message = 'close') {
    if (typeof actual !== 'number' || Math.abs(actual - expected) > eps)
        throw new Error(`${message}: got ${actual}, expected ~${expected} (±${eps})`);
}

// Asserts fn() throws; if `pattern` is non-null the thrown message must
// contain it.
export function throws(fn, pattern, message = 'throws') {
    let threw = null;
    try {
        fn();
    } catch (err) {
        threw = err;
    }
    if (threw === null)
        throw new Error(`${message}: did not throw`);
    const text = String(threw?.message ?? threw);
    if (pattern !== null && !text.includes(pattern))
        throw new Error(`${message}: threw "${text}", wanted pattern "${pattern}"`);
}

export function done() {
    print(`\n${passed} passed, ${failed} failed`);
    System.exit(failed > 0 ? 1 : 0);
}
