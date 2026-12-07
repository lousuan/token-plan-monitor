// Pure topbar formatting helpers for token-plan-usage.
// No GI imports: this module must stay loadable under plain `gjs -m` so the
// formatting logic can be unit-tested without a Shell session.

const MAX_ABBR_CHARS = 8;

// 顶栏显示用缩写：实例结果里的 abbr 已由后端解析（含类型默认值），
// 这里只做去空白与前 8 个 Unicode 字符截断；空值兜底 'AI'。
export function normalizeAbbr(value) {
    const trimmed = String(value ?? '').trim();
    if (!trimmed)
        return 'AI';
    return [...trimmed].slice(0, MAX_ABBR_CHARS).join('');
}

// 各窗口类型的稳定 id 与标签兜底匹配
const WINDOW_IDS = {
    '5h': ['5h', 'fiveHour', 'rollingUsage', 'per5Hour'],
    'week': ['week', 'weekly', 'weeklyUsage', 'per1Week'],
    'month': ['month', 'monthly', 'monthlyUsage'],
};

const WINDOW_LABELS = {
    '5h': /^\s*(5\s*(小时|h(our)?s?)|五小时)/i,
    'week': /(周|星期|week|7\s*(天|d))/i,
    'month': /(月|month)/i,
};

// 某些数据源会把 MCP/工具类月度用量窗口混进窗口列表；这类带「工具/tool」
// 的月度窗口不是套餐月度到期，必须排除，避免误配到月槽位。
const MONTH_TOOL_RE = /(工具|tool)/i;

// 按 id 优先、标签兜底匹配窗口；找不到返回 null。
export function findWindow(windows, kind) {
    const list = Array.isArray(windows) ? windows : [];
    const ids = WINDOW_IDS[kind] ?? [];
    const byId = list.find(w => w && ids.includes(w.id));
    if (byId)
        return byId;
    const labelRe = WINDOW_LABELS[kind];
    if (!labelRe)
        return null;
    return list.find(w => {
        if (!w || typeof w.label !== 'string')
            return false;
        if (kind === 'month' && (w.id === 'monthTool' || MONTH_TOOL_RE.test(w.label)))
            return false;
        return labelRe.test(w.label);
    }) ?? null;
}

// resetAt 归一化为毫秒时间戳；无效返回 null。
export function resetTimestamp(resetAt) {
    let ts;
    if (typeof resetAt === 'number')
        ts = resetAt < 1e12 ? resetAt * 1000 : resetAt;
    else if (typeof resetAt === 'string')
        ts = Date.parse(resetAt);
    return Number.isFinite(ts) ? ts : null;
}

// 紧凑倒计时：向下取整、非负；<1h → Ym，<1d → XhYm，≥1d → XdYh，过期 → 0m。
// resetAt 无效返回 ''。
export function formatCountdown(resetAt, now = Date.now()) {
    const ts = resetTimestamp(resetAt);
    if (ts === null)
        return '';
    const diff = Math.max(0, ts - now);
    const minutes = Math.floor(diff / 60000);
    if (minutes < 60)
        return `${minutes}m`;
    const hours = Math.floor(diff / 3600e3);
    if (hours < 24)
        return `${hours}h${Math.floor((diff % 3600e3) / 60000)}m`;
    const days = Math.floor(diff / 86400e3);
    return `${days}d${Math.floor((diff % 86400e3) / 3600e3)}h`;
}

// 顶栏月度重置文案：≥1 天只显示整天，<1 天显示小时（不足 1 小时按 1 小时）；
// 已到期显示“即将重置”。resetAt 无效返回 ''（顶栏保持原样式，不追加后缀）。
export function formatMonthlyResetText(resetAt, now = Date.now()) {
    const ts = resetTimestamp(resetAt);
    if (ts === null)
        return '';
    const diff = ts - now;
    if (diff <= 0)
        return '即将重置';
    if (diff >= 86400e3)
        return `${Math.floor(diff / 86400e3)} 天后重置`;
    return `${Math.max(1, Math.floor(diff / 3600e3))} 小时后重置`;
}

export function roundPercent(value) {
    if (value === null || value === undefined || value === '')
        return null;
    const p = Number(value);
    if (!Number.isFinite(p))
        return null;
    return Math.min(100, Math.max(0, Math.round(p)));
}

// 规范槽位：顶栏与弹出菜单都固定显示这三个窗口；
// 没有窗口或窗口没有用量百分比时按 ∞（不限量）处理，绝不隐藏槽位。
export const CANONICAL_SLOTS = [
    {kind: '5h', label: '5 小时'},
    {kind: 'week', label: '周'},
    {kind: 'month', label: '月'},
];

// 每个槽位：匹配到的窗口（可为 null）、剩余百分比（0..100，∞ 时为 null）、
// 是否不限量。显示值一律为剩余量 = 100 - 已用百分比（取整并钳制 0..100）。
export function canonicalSlots(result) {
    const windows = result?.windows ?? [];
    return CANONICAL_SLOTS.map(slot => {
        const window = findWindow(windows, slot.kind);
        const used = window ? roundPercent(window.usedPercent) : null;
        const infinite = used === null;
        return {
            kind: slot.kind,
            label: slot.label,
            window,
            remaining: infinite ? null : 100 - used,
            infinite,
        };
    });
}

// 顶栏分段：渲染方据此给每个百分比单独着色（∞ 按 ok 色），
// 空格分隔由渲染方/派生方统一处理。形如
// [{text:'KM', role:'abbr'}, {text:'5小时', role:'label'},
//  {text:'90%', role:'percent', percent:90, infinite:false}, …,
//  {text:'∞', role:'percent', percent:null, infinite:true},
//  {text:'|', role:'plain'}, {text:'6 天后重置', role:'plain'}]
export function formatProviderTopbarSegments(result, now = Date.now()) {
    const slots = canonicalSlots(result);
    const segments = [{text: normalizeAbbr(result?.abbr), role: 'abbr'}];
    for (const slot of slots) {
        // 顶栏标签内不留空格（'5 小时' → '5小时'）
        segments.push({text: slot.label.replace(/\s+/g, ''), role: 'label'});
        if (slot.infinite) {
            segments.push({text: '∞', role: 'percent', percent: null, infinite: true});
        } else {
            segments.push({
                text: `${slot.remaining}%`,
                role: 'percent',
                percent: slot.remaining,
                infinite: false,
            });
        }
    }
    // 月度窗口有重置时间时追加普通颜色的“| x 天后重置”。
    // 查不到时间就不追加，保持原有格式。
    const monthSlot = slots.find(slot => slot.kind === 'month');
    const monthlyReset = formatMonthlyResetText(monthSlot?.window?.resetAt, now);
    if (monthlyReset) {
        segments.push({text: '|', role: 'plain'});
        segments.push({text: monthlyReset, role: 'plain'});
    }
    return segments;
}

// 字符串版本直接从分段派生，保证两者永远一致。
// 形如 'KM 5小时 90% 周 72% 月 ∞ | 6 天后重置'
export function formatProviderTopbar(result, now = Date.now()) {
    return formatProviderTopbarSegments(result, now)
        .map(segment => segment.text)
        .join(' ');
}
