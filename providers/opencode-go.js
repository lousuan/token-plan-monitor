// opencodeGo provider: official Go plan usage API.
// GET https://opencode.ai/zen/go/v1/usage with a Bearer Go API key
// (merged in anomalyco/opencode PR #16513, live since 2026-08-11).
//
// Response shape:
// { "usage": {
//     "rolling":  { "status": "ok"|"rate-limited", "percent": 0-100, "resetsAt": "<ISO>" },
//     "weekly":   { ... },
//     "monthly":  { ... } } }
//
// 官方接口不返回套餐到期时间或 API Key 过期时间；只有各窗口的 resetsAt。
// monthly.resetsAt 是当前付费周期的结束/续费时刻（月窗口重置），不是独立的过期字段。

import {send, statusError} from './http.js';
import {
    clampPercent,
    parseJsonOrThrow,
    resetToMs,
    shortSafeMessage,
    toNumber,
} from './util.js';

export const id = 'opencodeGo';
export const name = 'opencode Go';

const USAGE_URI = 'https://opencode.ai/zen/go/v1/usage';

// 窗口 id 沿用旧抓取实现的 id，顶栏/下拉的槽位映射保持不变。
const WINDOW_DEFS = [
    {key: 'rolling', id: 'rollingUsage', label: '5 小时'},
    {key: 'weekly', id: 'weeklyUsage', label: '周'},
    {key: 'monthly', id: 'monthlyUsage', label: '月'},
];

export function isConfigured(credentials) {
    return !!credentials
        && typeof credentials.apiKey === 'string' && credentials.apiKey.length > 0;
}

export function buildRequest(credentials) {
    return {
        method: 'GET',
        uri: USAGE_URI,
        headers: [['Authorization', `Bearer ${credentials.apiKey}`]],
    };
}

export async function refresh(credentials, session, cancellable) {
    const {status, body} = await send(session, buildRequest(credentials), cancellable);
    if (status >= 400) {
        // 错误体可能带 {"error":{"message":...}}，优先展示短的安全文案。
        const detail = bodyErrorMessage(body);
        throw detail ?? statusError(status);
    }
    return {plan: null, windows: parseOpencodeGoUsage(body)};
}

function bodyErrorMessage(body) {
    try {
        const root = JSON.parse(typeof body === 'string' ? body : String(body));
        return shortSafeMessage(root?.error?.message ?? root?.message);
    } catch (e) {
        return null;
    }
}

/**
 * Parse the usage response. Pure function: returns
 * [{id, label, usedPercent, used, limit, resetAt}] or throws a sanitized
 * error. `rate-limited` windows are reported as 100% used.
 */
export function parseOpencodeGoUsage(body) {
    const root = parseJsonOrThrow(typeof body === 'string' ? body : String(body));
    const usage = root && typeof root === 'object' && !Array.isArray(root)
        ? root.usage : null;
    if (usage === null || typeof usage !== 'object' || Array.isArray(usage))
        throw new Error('unexpected response: no usage data');

    const windows = [];
    for (const def of WINDOW_DEFS) {
        const w = usage[def.key];
        if (w === null || typeof w !== 'object')
            continue;
        const limited = String(w.status ?? '') === 'rate-limited';
        const percent = toNumber(w.percent);
        windows.push({
            id: def.id,
            label: def.label,
            usedPercent: limited ? 100 : (percent === null ? null : clampPercent(percent)),
            used: null,
            limit: null,
            resetAt: resetToMs(w.resetsAt),
        });
    }
    if (windows.length === 0)
        throw new Error('unexpected response: no usage data');
    return windows;
}
