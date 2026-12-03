// volcengineAgentPlan provider: official Volc Engine OpenAPI GetAFPUsage,
// signed with Volc Signature V4 (HMAC-SHA256, Service "ark", Region
// "cn-beijing"). Hashing uses GLib's checksum/HMAC facilities; no external deps.

import GLib from 'gi://GLib';
import {send, statusError} from './http.js';
import {percentOf, parseJsonOrThrow, shortSafeMessage, toNumber} from './util.js';

export const id = 'volcengineAgentPlan';
export const name = 'Volcengine Agent Plan';

const HOST = 'open.volcengineapi.com';
const REGION = 'cn-beijing';
const SERVICE = 'ark';
const QUERY = 'Action=GetAFPUsage&Version=2024-01-01';
const PAYLOAD = '{}';
const SIGNED_HEADERS = 'host;x-content-sha256;x-date';

const _encoder = new TextEncoder();

export function isConfigured(credentials) {
    return !!credentials
        && typeof credentials.accessKeyId === 'string' && credentials.accessKeyId.length > 0
        && typeof credentials.secretAccessKey === 'string' && credentials.secretAccessKey.length > 0;
}

// ---------------------------------------------------------------------------
// Signature V4 primitives (exported for deterministic tests)
// ---------------------------------------------------------------------------

export function sha256Hex(str) {
    return GLib.compute_checksum_for_data(GLib.ChecksumType.SHA256, _encoder.encode(str));
}

function sha256Bytes(bytes) {
    const checksum = new GLib.Checksum(GLib.ChecksumType.SHA256);
    checksum.update(bytes);
    return hexToBytes(checksum.get_string());
}

function hexToBytes(hex) {
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++)
        out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
}

export function bytesToHex(bytes) {
    let out = '';
    for (const b of bytes)
        out += b.toString(16).padStart(2, '0');
    return out;
}

// HMAC-SHA256 over raw byte arrays (GLib's SHA-256 with manual HMAC padding).
export function hmacSha256(keyBytes, dataBytes) {
    const blockSize = 64;
    let key = keyBytes;
    if (key.length > blockSize)
        key = sha256Bytes(key);
    const padded = new Uint8Array(blockSize);
    padded.set(key);
    const inner = new Uint8Array(blockSize + dataBytes.length);
    for (let i = 0; i < blockSize; i++)
        inner[i] = padded[i] ^ 0x36;
    inner.set(dataBytes, blockSize);
    const innerHash = sha256Bytes(inner);
    const outer = new Uint8Array(blockSize + innerHash.length);
    for (let i = 0; i < blockSize; i++)
        outer[i] = padded[i] ^ 0x5c;
    outer.set(innerHash, blockSize);
    return sha256Bytes(outer);
}

export function formatDate(date) {
    const pad = n => String(n).padStart(2, '0');
    return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T`
        + `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

export function buildCanonicalRequest({payloadHash, xDate}) {
    return 'POST\n'
        + '/\n'
        + `${QUERY}\n`
        + `host:${HOST}\n`
        + `x-content-sha256:${payloadHash}\n`
        + `x-date:${xDate}\n`
        + '\n'
        + `${SIGNED_HEADERS}\n`
        + payloadHash;
}

export function deriveSigningKey(secretAccessKey, date) {
    let key = _encoder.encode(secretAccessKey);
    key = hmacSha256(key, _encoder.encode(date));
    key = hmacSha256(key, _encoder.encode(REGION));
    key = hmacSha256(key, _encoder.encode(SERVICE));
    return hmacSha256(key, _encoder.encode('request'));
}

export function signRequest({accessKeyId, secretAccessKey, date = new Date()}) {
    const xDate = formatDate(date);
    const payloadHash = sha256Hex(PAYLOAD);
    const canonicalRequest = buildCanonicalRequest({payloadHash, xDate});
    const scope = `${xDate.slice(0, 8)}/${REGION}/${SERVICE}/request`;
    const stringToSign = `HMAC-SHA256\n${xDate}\n${scope}\n${sha256Hex(canonicalRequest)}`;
    const signingKey = deriveSigningKey(secretAccessKey, xDate.slice(0, 8));
    const signature = bytesToHex(hmacSha256(signingKey, _encoder.encode(stringToSign)));
    const authorization = `HMAC-SHA256 Credential=${accessKeyId}/${scope}, `
        + `SignedHeaders=${SIGNED_HEADERS}, Signature=${signature}`;
    return {
        method: 'POST',
        uri: `https://${HOST}/?${QUERY}`,
        headers: [
            ['X-Date', xDate],
            ['X-Content-Sha256', payloadHash],
            ['Content-Type', 'application/json'],
            ['Authorization', authorization],
        ],
        body: PAYLOAD,
        contentType: 'application/json',
        _signature: {xDate, scope, canonicalRequest, stringToSign, signingKey, signature, authorization},
    };
}

export function buildRequest(credentials, date = new Date()) {
    return signRequest({
        accessKeyId: credentials.accessKeyId,
        secretAccessKey: credentials.secretAccessKey,
        date,
    });
}

// ---------------------------------------------------------------------------
// Response parsing
// ---------------------------------------------------------------------------

const WINDOW_DEFS = [
    {key: 'AFPFiveHour', id: 'fiveHour', label: '5 小时'},
    {key: 'AFPWeekly', id: 'week', label: '周'},
    {key: 'AFPMonthly', id: 'month', label: '月'},
]; // AFPDaily deliberately omitted.

/**
 * Parse GetAFPUsage response. Pure function: returns
 * {plan, windows} or throws a sanitized error.
 */
export function parseVolcengineAgentPlan(body) {
    const root = parseJsonOrThrow(body);
    const meta = root?.ResponseMetadata ?? root?.responseMetadata;
    if (meta && meta.Error) {
        const code = String(meta.Error.Code ?? '');
        const msg = shortSafeMessage(meta.Error.Message);
        if (/signature|auth/i.test(code))
            throw new Error('auth failed');
        throw new Error(msg ?? 'request failed');
    }
    const result = root?.Result ?? root?.result;
    if (!result || typeof result !== 'object')
        throw new Error('unexpected response: no result');

    const windows = [];
    for (const def of WINDOW_DEFS) {
        const entry = result[def.key] ?? result[def.key.toLowerCase()];
        if (!entry || typeof entry !== 'object')
            continue;
        const used = toNumber(entry.Used ?? entry.used ?? entry.UsedTokens ?? entry.usedTokens);
        const quota = toNumber(entry.Quota ?? entry.quota
            ?? entry.Limit ?? entry.limit ?? entry.Total ?? entry.total);
        windows.push({
            id: def.id,
            label: def.label,
            usedPercent: percentOf(used, quota),
            used,
            limit: quota,
            resetAt: parseReset(entry.ResetTime ?? entry.resetTime ?? entry.reset_time),
        });
    }
    if (windows.length === 0)
        throw new Error('unexpected response: no usage windows');

    const plan = result.PlanType ?? result.planType ?? result.plan_type;
    return {plan: plan ? String(plan) : null, windows};
}

// ResetTime may be ISO-8601, epoch ms, epoch seconds, or -1 (none).
function parseReset(value) {
    if (value === null || value === undefined || value === '')
        return null;
    const n = toNumber(value);
    if (n !== null) {
        if (n <= 0)
            return null;
        return n < 1e12 ? n * 1000 : n;
    }
    const ms = Date.parse(String(value));
    return Number.isFinite(ms) ? ms : null;
}

export async function refresh(credentials, session, cancellable) {
    const request = buildRequest(credentials);
    const {status, body} = await send(session, request, cancellable);
    const err = statusError(status);
    if (err)
        throw err;
    return parseVolcengineAgentPlan(body);
}
