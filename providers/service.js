// UsageService: loads credential instances and refreshes each configured
// instance, returning one sanitized result per instance.

import * as opencodeGo from './opencode-go.js';
import * as volcengineAgentPlan from './volcengine-agent-plan.js';
import {makeSession} from './http.js';
import {isCancelledError, sanitizeError, sensitiveValues} from './sanitize.js';
import {loadInstances, resolveAbbr, resolveName} from './credentials-store.js';
import {mergeMonthlyReset, nextMonthlyResetMs} from './util.js';
import {PROVIDER_META} from './meta.js';

// One definition per provider type. Order must match meta.js PROVIDER_META.
export const PROVIDER_DEFINITIONS = [
    {id: 'opencodeGo', name: 'OpenCode Go', module: opencodeGo},
    {id: 'volcengineAgentPlan', name: 'Volcengine AgentPlan', module: volcengineAgentPlan},
];

const DEF_BY_TYPE = new Map(PROVIDER_DEFINITIONS.map(def => [def.id, def]));
const META_BY_TYPE = new Map(PROVIDER_META.map(meta => [meta.id, meta]));

export class UsageService {
    constructor(extensionPath) {
        this._extensionPath = extensionPath || '';
        this._session = makeSession();
        this._inFlight = null;
    }

    /**
     * Returns one result per configured instance, in instance array order.
     *
     * result: {
     *   id: instance.id, type,
     *   name: resolved display name, abbr: resolved abbreviation,
     *   typeName: type default name,
     *   status: 'ok' | 'error',
     *   plan: string | null,
     *   windows: [{id, label, usedPercent, used, limit, resetAt}],
     *   updatedAt: number,
     *   error: string | null,
     * }
     *
     * Missing/corrupt credentials yield []. Instances with unknown types or
     * empty/incomplete credentials are skipped silently (no error card).
     * Cancellation is rethrown so callers can distinguish it.
     */
    refresh(credentialsPath, cancellable) {
        // One in-flight refresh at a time is safe to share.
        if (this._inFlight)
            return this._inFlight;
        this._inFlight = this._doRefresh(credentialsPath, cancellable)
            .finally(() => {
                this._inFlight = null;
            });
        return this._inFlight;
    }

    async _doRefresh(credentialsPath, cancellable) {
        const path = (typeof credentialsPath === 'string' && credentialsPath.length > 0)
            ? credentialsPath
            : `${this._extensionPath}/credentials.json`;

        const instances = await loadInstances(path);
        const results = await Promise.all(instances.map(instance =>
            this._refreshInstance(instance, cancellable)));
        return results.filter(result => result !== null);
    }

    // Returns a result object, or null when the instance is skipped.
    async _refreshInstance(instance, cancellable) {
        if (instance === null || typeof instance !== 'object')
            return null;
        if (typeof instance.type !== 'string')
            return null;
        const def = DEF_BY_TYPE.get(instance.type);
        if (!def)
            return null; // unknown type: skip silently
        const creds = instance.credentials;
        if (creds === null || typeof creds !== 'object')
            return null;
        if (typeof def.module.isConfigured === 'function' && !def.module.isConfigured(creds))
            return null; // empty/incomplete credentials: skip, no error card

        const meta = META_BY_TYPE.get(def.id);
        const base = {
            id: instance.id,
            type: def.id,
            name: resolveName(instance, meta),
            abbr: resolveAbbr(instance, meta),
            typeName: def.name,
            status: 'error',
            plan: null,
            windows: [],
            updatedAt: Date.now(),
            error: null,
        };
        try {
            // The region argument is ignored by modules that do not need it.
            const parsed = await def.module.refresh(
                creds, this._session, cancellable, def.region);
            // 接口查不到月度重置时间时，用实例配置的“每月 N 日 [HH:MM[:SS]]”补齐（接口优先）。
            return {
                ...base,
                status: 'ok',
                plan: parsed?.plan ?? null,
                windows: mergeMonthlyReset(normalizeWindows(parsed?.windows),
                    nextMonthlyResetMs(instance.monthlyReset ?? instance.monthlyResetDay)),
            };
        } catch (err) {
            if (isCancelledError(err))
                throw err;
            return {
                ...base,
                error: sanitizeError(err, sensitiveValues(creds)),
            };
        }
    }

    destroy() {
        if (this._session) {
            try {
                this._session.abort();
            } catch (e) {
                // Abort during shutdown may throw if already destroyed.
            }
            this._session = null;
        }
    }
}

function normalizeWindows(windows) {
    return (Array.isArray(windows) ? windows : []).map(w => ({
        id: String(w.id ?? ''),
        label: w.label ?? null,
        usedPercent: clampPercent(w.usedPercent),
        used: numOrNull(w.used),
        limit: numOrNull(w.limit),
        resetAt: numOrNull(w.resetAt),
    }));
}

function clampPercent(value) {
    // null/undefined 必须保留为 null（表示“无用量数据/∞”），
    // 注意 Number(null) === 0 会把它误转成 0%。
    if (value === null || value === undefined)
        return null;
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n))
        return null;
    return Math.min(100, Math.max(0, n));
}

function numOrNull(value) {
    if (value === null || value === undefined)
        return null;
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : null;
}
