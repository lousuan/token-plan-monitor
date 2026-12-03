// Shared parsing/number helpers for provider implementations.
// Deliberately dependency-free so it can be unit-tested with `gjs -m`.

export function toNumber(value) {
    if (value === null || value === undefined || value === '')
        return null;
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : null;
}

// Percentages are clamped to 0..100 by contract.
export function clampPercent(value) {
    const n = toNumber(value);
    if (n === null)
        return null;
    return Math.min(100, Math.max(0, n));
}

// used/limit -> clamped percentage. Returns 0 when not computable so the
// window still carries a well-formed percentage.
export function percentOf(used, limit) {
    const u = toNumber(used);
    const l = toNumber(limit);
    if (u === null || l === null || l <= 0)
        return 0;
    return clampPercent((u / l) * 100);
}

// Normalize a reset timestamp to epoch milliseconds, tolerating epoch
// seconds, ISO-8601 strings, and negative/absent sentinels (e.g. volc
// "reset -1").
export function resetToMs(value) {
    const n = toNumber(value);
    if (n !== null) {
        if (n <= 0)
            return null;
        return n < 1e12 ? n * 1000 : n;
    }
    const ms = Date.parse(String(value));
    return Number.isFinite(ms) ? ms : null;
}

export function looksLikeHtml(text) {
    return /<\s*(?:!doctype\s+)?html[\s>]/i.test(String(text).slice(0, 4096));
}

// Strict JSON parse that raises a short, body-free error.
export function parseJsonOrThrow(body) {
    try {
        return JSON.parse(body);
    } catch (e) {
        throw new Error('unexpected response: not valid json');
    }
}

// Only keep short, plain, single-line messages for surfacing errors.
// Anything that could be HTML, JSON, or a blob is dropped.
export function shortSafeMessage(raw) {
    const m = String(raw ?? '').trim();
    if (!m || m.length > 80)
        return null;
    if (/[<{]/.test(m))
        return null;
    return m;
}

// 解析月度重置配置：`17` 或 `17 08:30` 或 `17 08:30:00`（也接受 T 分隔）。
// 返回 {day, hh, mm, ss}，非法返回 null。
export function parseMonthlyResetSpec(spec) {
    if (typeof spec === 'number')
        spec = String(spec);
    if (typeof spec !== 'string')
        return null;
    const m = /^\s*(\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?\s*$/.exec(spec);
    if (!m)
        return null;
    const day = Number(m[1]);
    const hh = Number(m[2] ?? 0);
    const mm = Number(m[3] ?? 0);
    const ss = Number(m[4] ?? 0);
    if (day < 1 || day > 31 || hh > 23 || mm > 59 || ss > 59)
        return null;
    return {day, hh, mm, ss};
}

// “每月 N 日 [HH:MM[:SS]] 重置”的下一次重置时间（本地）；已过则顺延一个月；
// 日期按当月天数收敛（如 31 日在 4 月按 30 日）。非法取值返回 null。
export function nextMonthlyResetMs(spec, nowMs = Date.now()) {
    const parsed = parseMonthlyResetSpec(spec);
    if (parsed === null)
        return null;
    const {day, hh, mm, ss} = parsed;
    const at = (year, month) => {
        const last = new Date(year, month + 1, 0).getDate();
        return new Date(year, month, Math.min(day, last), hh, mm, ss, 0).getTime();
    };
    const now = new Date(nowMs);
    const current = at(now.getFullYear(), now.getMonth());
    if (current > nowMs)
        return current;
    const nextMonth = now.getMonth() + 1;
    return nextMonth > 11
        ? at(now.getFullYear() + 1, 0)
        : at(now.getFullYear(), nextMonth);
}

// 月度窗口缺失或缺少重置时间时，用配置的月度重置时间补齐（接口返回优先）。
// 纯函数，返回新数组，不修改输入。
export function mergeMonthlyReset(windows, resetMs) {
    if (resetMs === null || resetMs === undefined)
        return windows;
    const list = Array.isArray(windows) ? windows : [];
    const idx = list.findIndex(w =>
        w && (w.id === 'month' || String(w.label ?? '').includes('月')));
    if (idx >= 0) {
        if (list[idx].resetAt !== null && list[idx].resetAt !== undefined)
            return list;
        return list.map((w, i) => (i === idx ? {...w, resetAt: resetMs} : w));
    }
    return [...list,
        {id: 'month', label: '月', usedPercent: null, used: null, limit: null, resetAt: resetMs}];
}

// Minimal application/x-www-form-urlencoded builder (URLSearchParams is not
// available in gjs ESM).
export function formEncode(entries) {
    return entries
        .filter(([, v]) => v !== null && v !== undefined)
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&');
}
