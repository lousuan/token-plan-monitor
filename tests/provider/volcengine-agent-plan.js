// Volcengine AgentPlan provider tests (V4 signing pieces + parsing).
// Run with:  gjs -m tests/provider/volcengine-agent-plan.js  (from the project root)

import {test, ok, eq, close, throws, done} from '../helpers.js';
import * as volc from '../../providers/volcengine-agent-plan.js';

const PAYLOAD_HASH = '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a';


test('volc: deterministic V4 signing pieces', () => {
    const date = new Date(Date.UTC(2026, 0, 2, 3, 4, 5));
    eq(volc.formatDate(date), '20260102T030405Z', 'x-date format');
    eq(volc.sha256Hex('{}'), PAYLOAD_HASH, 'payload hash');

    const canonical = volc.buildCanonicalRequest({
        payloadHash: PAYLOAD_HASH,
        xDate: '20260102T030405Z',
    });
    const expectedCanonical = 'POST\n'
        + '/\n'
        + 'Action=GetAFPUsage&Version=2024-01-01\n'
        + 'host:open.volcengineapi.com\n'
        + `x-content-sha256:${PAYLOAD_HASH}\n`
        + 'x-date:20260102T030405Z\n'
        + '\n'
        + 'host;x-content-sha256;x-date\n'
        + PAYLOAD_HASH;
    eq(canonical, expectedCanonical, 'canonical request');
    ok(canonical.includes('Action=GetAFPUsage&Version=2024-01-01\n'), 'canonical has QUERY line');
    ok(canonical.includes('host:open.volcengineapi.com\n'), 'canonical has host line');
    ok(canonical.includes('x-date:20260102T030405Z\n'), 'canonical has x-date line');
});

test('volc: signed request (scope/signature/authorization)', () => {
    const req = volc.signRequest({
        accessKeyId: 'AKLTEXAMPLEACCESSKEY',
        secretAccessKey: 'MySecretAccessKey12345',
        date: new Date(Date.UTC(2026, 0, 2, 3, 4, 5)),
    });
    const sig = req._signature;
    eq(sig.scope, '20260102/cn-beijing/ark/request', 'credential scope');
    eq(sig.xDate, '20260102T030405Z', 'x-date in signature');
    ok(/^[0-9a-f]{64}$/.test(sig.signature), `signature is 64 hex, got "${sig.signature}"`);
    eq(req.uri, 'https://open.volcengineapi.com/?Action=GetAFPUsage&Version=2024-01-01', 'uri');
    eq(req.body, '{}', 'body');
    eq(req._signature.stringToSign,
        'HMAC-SHA256\n20260102T030405Z\n20260102/cn-beijing/ark/request\n'
        + 'f27e2a5321e146e6a78f98dbf604de4fb90f4a395d3e714d391255e44eec23ea',
        'string to sign (independently computed)');
    const expectedAuth = 'HMAC-SHA256 Credential=AKLTEXAMPLEACCESSKEY/20260102/cn-beijing/ark/request, '
        + 'SignedHeaders=host;x-content-sha256;x-date, '
        + `Signature=${sig.signature}`;
    eq(sig.authorization, expectedAuth, 'authorization format');
    ok(req.headers.some(([k]) => k === 'X-Date'), 'has X-Date header');
    ok(req.headers.some(([k]) => k === 'X-Content-Sha256'), 'has X-Content-Sha256 header');
    ok(req.headers.some(([k]) => k === 'Authorization'), 'has Authorization header');
});

test('volc: HMAC-SHA256 matches known RFC 4231-style vector', () => {
    const key = new TextEncoder().encode('key');
    const data = new TextEncoder().encode('The quick brown fox jumps over the lazy dog');
    eq(volc.bytesToHex(volc.hmacSha256(key, data)),
        'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8',
        'hmac-sha256 vector');
});

test('volc: parse GetAFPUsage response (AFPDaily omitted, -1 reset → null)', () => {
    const body = JSON.stringify({
        ResponseMetadata: {RequestId: 'r1'},
        Result: {
            PlanType: 'Pro',
            AFPDaily: {Quota: 10, Used: 1, ResetTime: 1000},
            AFPFiveHour: {Quota: 100, Used: 12.5, ResetTime: 1730500000},
            AFPWeekly: {Quota: 1000, Used: '250', ResetTime: 1730500000},
            AFPMonthly: {Quota: 5000, Used: 1500, ResetTime: -1},
        },
    });
    const parsed = volc.parseVolcengineAgentPlan(body);
    eq(parsed.plan, 'Pro', 'plan');
    eq(parsed.windows.length, 3, 'only three windows (AFPDaily omitted)');
    eq(parsed.windows[0], {
        id: 'fiveHour', label: '5 小时',
        usedPercent: 12.5, used: 12.5, limit: 100, resetAt: 1730500000000,
    }, 'five-hour window (epoch seconds → ms)');
    eq(parsed.windows[1], {
        id: 'week', label: '周',
        usedPercent: 25, used: 250, limit: 1000, resetAt: 1730500000000,
    }, 'weekly window');
    eq(parsed.windows[2], {
        id: 'month', label: '月',
        usedPercent: 30, used: 1500, limit: 5000, resetAt: null,
    }, 'monthly window (reset -1 → null)');
});

test('volc: ResponseMetadata.Error throws sanitized error without secrets', () => {
    const body = JSON.stringify({
        ResponseMetadata: {
            Error: {Code: 'SignatureDoesNotMatch', Message: 'secret=MySecretAccessKey12345'},
        },
    });
    let caught = null;
    try {
        volc.parseVolcengineAgentPlan(body);
    } catch (err) {
        caught = err;
    }
    ok(caught !== null, 'error fixture throws');
    ok(caught.message.includes('auth failed'), `sanitized code message, got "${caught.message}"`);
    ok(!caught.message.includes('MySecretAccessKey12345'), 'no credential leaked in error');
});

test('volc: missing Result throws sanitized error', () => {
    throws(() => volc.parseVolcengineAgentPlan('{"foo":1}'),
        'unexpected response: no result');
});

done();
