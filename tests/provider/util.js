// Shared util pure-function tests (percent clamping, reset parsing, monthly reset).
// Run with:  gjs -m tests/provider/util.js  (from the project root)

import {test, ok, eq, close, throws, done} from '../helpers.js';
import {
    clampPercent,
    resetToMs,
    formEncode,
    nextMonthlyResetMs,
    parseMonthlyResetSpec,
    mergeMonthlyReset,
} from '../../providers/util.js';


test('util: clampPercent bounds', () => {
    eq(clampPercent(150), 100, 'upper bound');
    eq(clampPercent(-5), 0, 'lower bound');
    eq(clampPercent(42.5), 42.5, 'middle');
    eq(clampPercent(null), null, 'null stays null');
    eq(clampPercent('NaN'), null, 'NaN → null');
});

test('util: resetToMs seconds→ms and -1→null', () => {
    eq(resetToMs(1730500000), 1730500000000, 'epoch seconds scaled');
    eq(resetToMs('1723456789000'), 1723456789000, 'epoch ms string kept');
    eq(resetToMs(-1), null, '-1 → null');
    eq(resetToMs(null), null, 'null → null');
    eq(resetToMs(''), null, 'empty → null');
});

test('util: formEncode escaping', () => {
    eq(formEncode([['a', 'x y'], ['b', '&='], ['c', 1], ['skip', null]]),
        'a=x%20y&b=%26%3D&c=1', 'escapes and skips nulls');
});

test('util: nextMonthlyResetMs day math', () => {
    const now = new Date(2026, 7, 19, 10, 0, 0).getTime();
    eq(nextMonthlyResetMs(1, now), new Date(2026, 8, 1).getTime(), 'day passed → next month');
    eq(nextMonthlyResetMs(25, now), new Date(2026, 7, 25).getTime(), 'day ahead → this month');
    eq(nextMonthlyResetMs(19, now), new Date(2026, 8, 19).getTime(), 'same day 00:00 past → next month');
    eq(nextMonthlyResetMs(31, new Date(2026, 3, 10).getTime()),
        new Date(2026, 3, 30).getTime(), 'clamped to month length');
    eq(nextMonthlyResetMs(31, new Date(2026, 11, 10).getTime()),
        new Date(2026, 11, 31).getTime(), 'december 31 kept');
    eq(nextMonthlyResetMs(15, new Date(2026, 11, 20).getTime()),
        new Date(2027, 0, 15).getTime(), 'year rollover');
    eq(nextMonthlyResetMs(0, now), null, 'too low');
    eq(nextMonthlyResetMs(32, now), null, 'too high');
    eq(nextMonthlyResetMs('x', now), null, 'not a number');
    eq(nextMonthlyResetMs(null, now), null, 'null');

    // 支持配置到秒：`N HH:MM:SS`
    eq(nextMonthlyResetMs('25 08:30:15', now),
        new Date(2026, 7, 25, 8, 30, 15).getTime(), 'day + time this month');
    eq(nextMonthlyResetMs('19 09:00', now),
        new Date(2026, 8, 19, 9, 0, 0).getTime(), 'same day earlier time → next month');
    eq(nextMonthlyResetMs('19 12:00:00', now),
        new Date(2026, 7, 19, 12, 0, 0).getTime(), 'same day later time → this month');
    eq(nextMonthlyResetMs('25 24:00:00', now), null, 'hour out of range');
    eq(nextMonthlyResetMs('25 08:60', now), null, 'minute out of range');
    eq(parseMonthlyResetSpec('17'), {day: 17, hh: 0, mm: 0, ss: 0}, 'bare day');
    eq(nextMonthlyResetMs('17 abc', now), null, 'garbage suffix');
});

test('util: mergeMonthlyReset fills missing month reset', () => {
    const base = [{id: 'per1Week', label: '周', usedPercent: 20, resetAt: 123}];
    eq(mergeMonthlyReset(base, null), base, 'no override → unchanged');

    const added = mergeMonthlyReset(base, 999);
    eq(added.length, 2, 'month window appended');
    eq(added[1].id, 'month', 'month id');
    eq(added[1].resetAt, 999, 'month reset set');
    eq(added[1].usedPercent, null, 'month percent null');
    eq(base.length, 1, 'input not mutated');

    const noReset = [{id: 'month', label: '月', usedPercent: null, resetAt: null}];
    eq(mergeMonthlyReset(noReset, 777)[0].resetAt, 777, 'missing reset filled');

    const withReset = [{id: 'month', label: '月', usedPercent: 5, resetAt: 555}];
    eq(mergeMonthlyReset(withReset, 777)[0].resetAt, 555, 'api reset wins');
});

done();
