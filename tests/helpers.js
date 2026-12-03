// Tiny assertion helper for gjs -m test files.
// Prints PASS/FAIL per case and exits nonzero on any failure.
// test() 支持异步用例：按注册顺序依次 await 执行。
// gjs -m 在模块求值后不会为 pending promise/GIO 回调驻留事件循环，
// 因此 done() 显式跑一个 GLib 主循环，直到队列清空后输出汇总并退出。

import GLib from 'gi://GLib';
import System from 'system';

let passed = 0;
let failed = 0;
let chain = Promise.resolve();

export function test(name, fn) {
    chain = chain.then(async () => {
        try {
            await fn();
            passed++;
            print(`PASS: ${name}`);
        } catch (err) {
            failed++;
            print(`FAIL: ${name}: ${err?.message ?? err}`);
        }
    });
    return chain;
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
    // 注意：System.exit 在 promise 回调内会被 GJS 吞成未处理 rejection，
    // 因此回调里只 quit 主循环，退出码在 loop.run() 返回后于模块层设置。
    const loop = GLib.MainLoop.new(null, false);
    chain.then(() => loop.quit());
    loop.run();
    print(`\n${passed} passed, ${failed} failed`);
    System.exit(failed > 0 ? 1 : 0);
}
