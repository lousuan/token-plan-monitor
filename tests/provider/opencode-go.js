// OpenCode Go provider tests (official usage API request + parsing).
// Run with:  gjs -m tests/provider/opencode-go.js  (from the project root)

import {test, ok, eq, close, throws, done} from '../helpers.js';
import {
    buildRequest as buildOpencodeRequest,
    parseOpencodeGoUsage,
} from '../../providers/opencode-go.js';


test('opencode: official usage request with Bearer key', () => {
    const request = buildOpencodeRequest({apiKey: 'sk-test-key'});
    eq(request.method, 'GET', 'GET method');
    eq(request.uri, 'https://opencode.ai/zen/go/v1/usage', 'official endpoint');
    eq(request.headers[0][0], 'Authorization', 'auth header');
    eq(request.headers[0][1], 'Bearer sk-test-key', 'bearer key');
});

test('opencode: three windows from usage response', () => {
    const body = JSON.stringify({usage: {
        rolling: {status: 'ok', percent: 19.5, resetsAt: '2026-08-12T12:00:00Z'},
        weekly: {status: 'ok', percent: 29.7, resetsAt: '2026-08-18T12:00:00Z'},
        monthly: {status: 'ok', percent: 25, resetsAt: '2026-09-01T00:00:00Z'},
    }});
    const windows = parseOpencodeGoUsage(body);
    eq(windows.length, 3, 'three usage windows');
    eq(windows[0], {id: 'rollingUsage', label: '5 小时', usedPercent: 19.5,
        used: null, limit: null, resetAt: Date.parse('2026-08-12T12:00:00Z')});
    eq(windows[1].id, 'weeklyUsage', 'weekly id');
    eq(windows[2].id, 'monthlyUsage', 'monthly id');
});

test('opencode: rate-limited window → 100% used', () => {
    const body = JSON.stringify({usage: {
        rolling: {status: 'rate-limited', percent: 80, resetsAt: '2026-08-12T12:00:00Z'},
    }});
    const windows = parseOpencodeGoUsage(body);
    eq(windows[0].usedPercent, 100, 'rate-limited reported as exhausted');
});

test('opencode: percent clamped to 0..100', () => {
    const body = JSON.stringify({usage: {
        rolling: {status: 'ok', percent: 150, resetsAt: null},
    }});
    eq(parseOpencodeGoUsage(body)[0].usedPercent, 100, 'over 100 clamped');
});

test('opencode: missing/partial windows tolerated', () => {
    const windows = parseOpencodeGoUsage(JSON.stringify({usage: {
        weekly: {status: 'ok', percent: 4, resetsAt: '2026-08-18T12:00:00Z'},
    }}));
    eq(windows.length, 1, 'only weekly present');
    eq(windows[0].id, 'weeklyUsage', 'weekly kept');
});

test('opencode: no usage data → sanitized error', () => {
    throws(() => parseOpencodeGoUsage('this is not json at all'),
        'unexpected response');
    throws(() => parseOpencodeGoUsage('{"data":{}}'),
        'unexpected response: no usage data');
    throws(() => parseOpencodeGoUsage('{"usage":[]}'),
        'unexpected response: no usage data');
});

done();
