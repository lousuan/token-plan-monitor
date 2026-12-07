// Pure topbar formatting tests (no Shell/GI needed).
// Run with:  gjs -m tests/test-panel-format.js  (from the project root)

import {test, ok, eq, done} from './helpers.js';

import {
    normalizeAbbr,
    findWindow,
    resetTimestamp,
    formatCountdown,
    formatMonthlyResetText,
    roundPercent,
    canonicalSlots,
    CANONICAL_SLOTS,
    formatProviderTopbar,
    formatProviderTopbarSegments,
} from '../panel-format.js';

const NOW = Date.parse('2026-08-12T10:00:00Z');
const MIN = 60000;
const HOUR = 3600e3;
const DAY = 86400e3;

// ---------------------------------------------------------------------------
// 1. formatCountdown boundaries
// ---------------------------------------------------------------------------

test('countdown: expired and near-zero → 0m', () => {
    eq(formatCountdown(NOW - 1000, NOW), '0m', 'past reset → 0m');
    eq(formatCountdown(NOW, NOW), '0m', 'exactly now → 0m');
    eq(formatCountdown(NOW + 30 * 1000, NOW), '0m', '30s rounds down to 0m');
});

test('countdown: under 1h → Ym, rounded down', () => {
    eq(formatCountdown(NOW + MIN, NOW), '1m', 'exactly 1 minute');
    eq(formatCountdown(NOW + 45 * MIN + 59 * 1000, NOW), '45m', '45m59s → 45m');
    eq(formatCountdown(NOW + 59 * MIN + 59 * 1000, NOW), '59m', '59m59s → 59m');
});

test('countdown: 1h..1d → XhYm', () => {
    eq(formatCountdown(NOW + HOUR, NOW), '1h0m', 'exactly 1 hour');
    eq(formatCountdown(NOW + 2 * HOUR + 35 * MIN, NOW), '2h35m', 'example value');
    eq(formatCountdown(NOW + 2 * HOUR + 35 * MIN + 59 * 1000, NOW), '2h35m',
        'seconds floored away');
    eq(formatCountdown(NOW + 23 * HOUR + 59 * MIN, NOW), '23h59m', 'just under 1d');
});

test('countdown: at least 1d → XdYh', () => {
    eq(formatCountdown(NOW + DAY, NOW), '1d0h', 'exactly 1 day');
    eq(formatCountdown(NOW + 5 * DAY + 4 * HOUR, NOW), '5d4h', 'example value');
    eq(formatCountdown(NOW + 18 * DAY + 6 * HOUR, NOW), '18d6h', 'monthly example');
    eq(formatCountdown(NOW + 18 * DAY + 6 * HOUR + 59 * MIN, NOW), '18d6h',
        'minutes floored away at day scale');
});

test('countdown: invalid resetAt → empty string', () => {
    eq(formatCountdown(null, NOW), '', 'null');
    eq(formatCountdown('not a date', NOW), '', 'garbage string');
    eq(formatCountdown(NaN, NOW), '', 'NaN');
});

test('countdown: epoch seconds scaled, ISO string parsed', () => {
    eq(resetTimestamp(1730500000), 1730500000000, 'epoch seconds → ms');
    eq(resetTimestamp(1730500000000), 1730500000000, 'epoch ms kept');
    eq(resetTimestamp('2026-08-12T10:00:00Z'), NOW, 'ISO string parsed');
    eq(formatCountdown('2026-08-12T12:35:00Z', NOW), '2h35m', 'ISO countdown');
});

test('monthly reset text: ≥1d → days, <1d → hours', () => {
    eq(formatMonthlyResetText(NOW + 6 * DAY + 4 * HOUR, NOW), '6 天后重置',
        'full days only');
    eq(formatMonthlyResetText(NOW + DAY, NOW), '1 天后重置', 'exactly 1 day');
    eq(formatMonthlyResetText(NOW + DAY + 23 * HOUR, NOW), '1 天后重置',
        'days floored');
    eq(formatMonthlyResetText(NOW + 23 * HOUR + 59 * MIN, NOW), '23 小时后重置',
        'under 1 day → hours');
    eq(formatMonthlyResetText(NOW + 30 * MIN, NOW), '1 小时后重置',
        'under 1 hour → 1 hour');
    eq(formatMonthlyResetText(NOW - 1000, NOW), '即将重置', 'expired');
    eq(formatMonthlyResetText(null, NOW), '', 'missing resetAt → no suffix');
    eq(formatMonthlyResetText('not a date', NOW), '', 'invalid resetAt → no suffix');
});

// ---------------------------------------------------------------------------
// 2. window matching: stable ids, aliases, label fallbacks
// ---------------------------------------------------------------------------

test('findWindow: all documented 5h/7d/month aliases match', () => {
    for (const id of ['5h', 'fiveHour', 'rollingUsage', 'per5Hour']) {
        const w = findWindow([{id, label: 'x', usedPercent: 1}], '5h');
        ok(w && w.id === id, `5h alias ${id}`);
    }
    for (const id of ['week', 'weekly', 'weeklyUsage', 'per1Week']) {
        const w = findWindow([{id, label: 'x', usedPercent: 1}], 'week');
        ok(w && w.id === id, `week alias ${id}`);
    }
    for (const id of ['month', 'monthly', 'monthlyUsage']) {
        const w = findWindow([{id, label: 'x', usedPercent: 1}], 'month');
        ok(w && w.id === id, `month alias ${id}`);
    }
});

test('findWindow: Chinese/English label fallbacks when id unknown', () => {
    eq(findWindow([{id: 'custom', label: '5 小时'}], '5h')?.label, '5 小时', '中文 5 小时');
    eq(findWindow([{id: 'custom', label: '5 hours'}], '5h')?.label, '5 hours', 'english 5 hours');
    eq(findWindow([{id: 'custom', label: '周'}], 'week')?.label, '周', '中文 周');
    eq(findWindow([{id: 'custom', label: 'Weekly'}], 'week')?.label, 'Weekly', 'english weekly');
    eq(findWindow([{id: 'custom', label: '月'}], 'month')?.label, '月', '中文 月');
    eq(findWindow([{id: 'custom', label: 'Monthly'}], 'month')?.label, 'Monthly', 'english monthly');
});

test('findWindow: monthTool never matches month (tool usage windows)', () => {
    const windows = [
        {id: 'monthTool', label: '月工具', usedPercent: 30, resetAt: NOW + DAY},
    ];
    eq(findWindow(windows, 'month'), null, 'monthTool id excluded');
    eq(findWindow([{id: 'x', label: '月工具'}], 'month'), null, '月工具 label excluded');
    eq(findWindow([{id: 'x', label: 'Monthly tool calls'}], 'month'), null,
        'english tool label excluded');
});

test('findWindow: id match wins over label fallback order', () => {
    const windows = [
        {id: 'blob', label: '5 小时', usedPercent: 99},
        {id: 'per5Hour', label: 'whatever', usedPercent: 1},
    ];
    eq(findWindow(windows, '5h').id, 'per5Hour', 'stable id preferred');
});

// ---------------------------------------------------------------------------
// 3. formatProviderTopbar: exact text, order, omission
// ---------------------------------------------------------------------------

test('topbar: remaining math, no month window → 月 ∞', () => {
    const result = {
        id: 'demoPlan-1', type: 'demoPlan', abbr: 'DM', status: 'ok',
        windows: [
            {id: '5h', label: '5 小时', usedPercent: 12.4, resetAt: NOW + 2 * HOUR + 35 * MIN},
            {id: 'week', label: '周', usedPercent: 28, resetAt: NOW + 5 * DAY + 4 * HOUR},
        ],
    };
    // used 12.4 → 已用 12 → 剩余 88；used 28 → 剩余 72；无月窗口 → ∞
    eq(formatProviderTopbar(result, NOW), 'DM 5小时 88% 周 72% 月 ∞',
        'exact remaining order; missing month slot shows ∞, never hidden');
});

test('topbar: month window with real percent shows remaining', () => {
    const result = {
        id: 'volcengineAgentPlan-1', type: 'volcengineAgentPlan', abbr: 'VE', status: 'ok',
        windows: [
            {id: 'fiveHour', label: '5 小时', usedPercent: 12, resetAt: NOW + 2 * HOUR + 35 * MIN},
            {id: 'week', label: '周', usedPercent: 28, resetAt: NOW + 5 * DAY + 4 * HOUR},
            {id: 'month', label: '月', usedPercent: 55, resetAt: NOW + 18 * DAY + 6 * HOUR},
        ],
    };
    eq(formatProviderTopbar(result, NOW),
        'VE 5小时 88% 周 72% 月 45% | 18 天后重置',
        'month remaining = 100 - 55 = 45; monthly reset suffix appended');
});

test('topbar: monthTool is not the month slot (month → ∞)', () => {
    const result = {
        id: 'demoPlan-1', type: 'demoPlan', abbr: 'DM', status: 'ok',
        windows: [
            {id: '5h', label: '5 小时', usedPercent: 12.5, resetAt: NOW + HOUR},
            {id: 'week', label: '周', usedPercent: 42.5, resetAt: null},
            {id: 'monthTool', label: '月工具', usedPercent: 30, resetAt: NOW + 10 * DAY},
        ],
    };
    // used 12.5 → 13 → 剩余 87；used 42.5 → 43 → 剩余 57；monthTool 不算月槽位
    eq(formatProviderTopbar(result, NOW), 'DM 5小时 87% 周 57% 月 ∞',
        'monthTool ignored; month slot ∞');
});

test('topbar: missing 5h and null-percent month both render ∞', () => {
    const result = {
        abbr: 'XW',
        windows: [
            {id: 'per1Week', label: '周', usedPercent: 41.2, resetAt: null},
            {id: 'month', label: '月', usedPercent: null, resetAt: NOW + 18 * DAY},
        ],
    };
    // used 41.2 → 41 → 剩余 59；5h 缺失与月 null 百分比都是 ∞
    eq(formatProviderTopbar(result, NOW), 'XW 5小时 ∞ 周 59% 月 ∞ | 18 天后重置',
        'missing window and null percent both ∞; monthly reset still appended');
});

test('topbar: empty/null results still show all three slots as ∞', () => {
    eq(formatProviderTopbar({abbr: 'OC', windows: []}, NOW), 'OC 5小时 ∞ 周 ∞ 月 ∞',
        'no windows → all ∞');
    eq(formatProviderTopbar(null, NOW), 'AI 5小时 ∞ 周 ∞ 月 ∞',
        'null result → fallback abbr + all ∞');
});

// ---------------------------------------------------------------------------
// 3b. formatProviderTopbarSegments: roles, per-percent values, omission
// ---------------------------------------------------------------------------

test('segments: exact roles, remaining values, infinite flags', () => {
    const result = {
        id: 'demoPlan-1', type: 'demoPlan', abbr: 'DM', status: 'ok',
        windows: [
            {id: '5h', label: '5 小时', usedPercent: 95},
            {id: 'week', label: '周', usedPercent: 30},
        ],
    };
    // used 95 → 剩余 5；used 30 → 剩余 70；无月窗口 → ∞
    eq(formatProviderTopbarSegments(result), [
        {text: 'DM', role: 'abbr'},
        {text: '5小时', role: 'label'},
        {text: '5%', role: 'percent', percent: 5, infinite: false},
        {text: '周', role: 'label'},
        {text: '70%', role: 'percent', percent: 70, infinite: false},
        {text: '月', role: 'label'},
        {text: '∞', role: 'percent', percent: null, infinite: true},
    ], 'each percent carries its own remaining value; ∞ carries null + infinite flag');
});

test('segments: every slot always present (no hiding)', () => {
    // 5h 无百分比 → ∞；monthTool 不算月；无月窗口 → ∞
    eq(formatProviderTopbarSegments({
        abbr: 'OC',
        windows: [
            {id: 'rollingUsage', label: '5 小时', usedPercent: null},
            {id: 'weeklyUsage', label: '周', usedPercent: 45.6},
        ],
    }), [
        {text: 'OC', role: 'abbr'},
        {text: '5小时', role: 'label'},
        {text: '∞', role: 'percent', percent: null, infinite: true},
        {text: '周', role: 'label'},
        {text: '54%', role: 'percent', percent: 54, infinite: false},
        {text: '月', role: 'label'},
        {text: '∞', role: 'percent', percent: null, infinite: true},
    ], 'null-percent 5h → ∞; used 45.6 → 46 → remaining 54');
});

test('segments: string version is derived from segments (always in sync)', () => {
    const result = {
        abbr: 'DM',
        windows: [
            {id: '5h', label: '5 小时', usedPercent: 12.4},
            {id: 'week', label: '周', usedPercent: 28},
        ],
    };
    const segments = formatProviderTopbarSegments(result);
    eq(formatProviderTopbar(result, NOW),
        segments.map(s => s.text).join(' '),
        'formatProviderTopbar === segment texts joined with single spaces');
    eq(formatProviderTopbar(result, NOW), 'DM 5小时 88% 周 72% 月 ∞',
        'topbar string: remaining values + ∞ month');
});

test('segments: monthly reset suffix uses plain role', () => {
    const result = {
        abbr: 'OC',
        windows: [
            {id: 'rollingUsage', label: '5 小时', usedPercent: 1},
            {id: 'weeklyUsage', label: '周', usedPercent: 0},
            {id: 'monthlyUsage', label: '月', usedPercent: 9, resetAt: NOW + 6 * DAY + 4 * HOUR},
        ],
    };
    const segments = formatProviderTopbarSegments(result, NOW);
    eq(segments.slice(-2), [
        {text: '|', role: 'plain'},
        {text: '6 天后重置', role: 'plain'},
    ], 'separator and countdown are plain text');
    eq(formatProviderTopbar(result, NOW),
        'OC 5小时 99% 周 100% 月 91% | 6 天后重置',
        'suffix appended after the three quota slots');
});

test('segments: no monthly reset time keeps the old format', () => {
    const result = {
        abbr: 'VE',
        windows: [
            {id: 'month', label: '月', usedPercent: 55, resetAt: null},
        ],
    };
    eq(formatProviderTopbarSegments(result, NOW), [
        {text: 'VE', role: 'abbr'},
        {text: '5小时', role: 'label'},
        {text: '∞', role: 'percent', percent: null, infinite: true},
        {text: '周', role: 'label'},
        {text: '∞', role: 'percent', percent: null, infinite: true},
        {text: '月', role: 'label'},
        {text: '45%', role: 'percent', percent: 45, infinite: false},
    ], 'no separator or countdown when resetAt is missing');
    eq(formatProviderTopbar(result, NOW), 'VE 5小时 ∞ 周 ∞ 月 45%',
        'old topbar string unchanged');
});

// ---------------------------------------------------------------------------
// 4. canonicalSlots: 槽位恒为三个，remaining/infinite 语义
// ---------------------------------------------------------------------------

test('canonicalSlots: slot list is fixed 5小时/周/月', () => {
    eq(CANONICAL_SLOTS, [
        {kind: '5h', label: '5 小时'},
        {kind: 'week', label: '周'},
        {kind: 'month', label: '月'},
    ], 'canonical slot order and labels');
    eq(canonicalSlots(null).map(s => s.kind), ['5h', 'week', 'month'],
        'null result still yields all three slots');
});

test('canonicalSlots: remaining/infinite per slot', () => {
    const result = {
        windows: [
            {id: '5h', label: '5 小时', usedPercent: 12, resetAt: NOW + HOUR},
            {id: 'month', label: '月', usedPercent: null, resetAt: NOW + DAY},
        ],
    };
    const slots = canonicalSlots(result);
    eq(slots.length, 3, 'three slots');
    eq(slots[0].remaining, 88, '5h remaining = 100 - 12');
    eq(slots[0].infinite, false, '5h not infinite');
    eq(slots[0].window.id, '5h', '5h window matched');
    eq(slots[1].window, null, 'week window missing');
    eq(slots[1].remaining, null, 'week remaining null');
    eq(slots[1].infinite, true, 'week infinite');
    eq(slots[2].infinite, true, 'month with null percent → infinite');
    ok(slots[2].window !== null, 'month window still matched (resetAt usable for popup)');
});

test('canonicalSlots: used clamped before remaining math', () => {
    const slots = canonicalSlots({windows: [{id: '5h', label: '5 小时', usedPercent: 150}]});
    eq(slots[0].remaining, 0, 'used 150 → clamped 100 → remaining 0');
    const negative = canonicalSlots({windows: [{id: '5h', label: '5 小时', usedPercent: -5}]});
    eq(negative[0].remaining, 100, 'used -5 → clamped 0 → remaining 100');
});

// ---------------------------------------------------------------------------
// 5. normalizeAbbr: instance-resolved abbr display normalization
// ---------------------------------------------------------------------------

test('normalizeAbbr: trim and empty fallback', () => {
    eq(normalizeAbbr('  KM2 '), 'KM2', 'trimmed');
    eq(normalizeAbbr('DM'), 'DM', 'kept as-is');
    eq(normalizeAbbr(''), 'AI', 'empty → AI fallback');
    eq(normalizeAbbr('   '), 'AI', 'whitespace → AI fallback');
    eq(normalizeAbbr(null), 'AI', 'null → AI fallback');
    eq(normalizeAbbr(undefined), 'AI', 'undefined → AI fallback');
});

test('normalizeAbbr: display limited to first 8 Unicode chars', () => {
    eq(normalizeAbbr('ABCDEFGHIJK'), 'ABCDEFGH', 'ascii cut at 8');
    eq(normalizeAbbr('一二三四五六七八九十'), '一二三四五六七八',
        'CJK cut at 8 characters');
    eq(normalizeAbbr('短'), '短', 'short value untouched');
});

test('normalizeAbbr: result.abbr drives the topbar abbr segment', () => {
    // 同一类型两个实例可有不同缩写（多订阅场景）；分段首元素始终是缩写
    eq(formatProviderTopbarSegments({abbr: 'DM', windows: []})[0],
        {text: 'DM', role: 'abbr'}, 'instance abbr (instance A)');
    eq(formatProviderTopbarSegments({abbr: 'DM-I', windows: []})[0],
        {text: 'DM-I', role: 'abbr'}, 'instance abbr (instance B)');
    eq(formatProviderTopbarSegments({abbr: '  我的套餐  ', windows: []})[0],
        {text: '我的套餐', role: 'abbr'}, 'custom instance abbr trimmed');
});

test('roundPercent: integer rounding with clamping', () => {
    eq(roundPercent(12.4), 12, 'round down');
    eq(roundPercent(12.5), 13, 'round half up');
    eq(roundPercent(150), 100, 'clamped to 100');
    eq(roundPercent(-3), 0, 'clamped to 0');
    eq(roundPercent('bad'), null, 'non-numeric → null');
    eq(roundPercent(null), null, 'null → null');
});

done();
