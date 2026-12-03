// Credentials instance store tests (pure: Gio/GLib only, temp dir, no real
// credentials). Run with:  gjs -m tests/test-credentials-store.js

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {test, ok, eq, done} from './helpers.js';

import {
    loadInstances,
    saveInstances,
    makeInstanceId,
    findInstance,
    upsertInstance,
    removeInstance,
    updateInstance,
    setCredentialField,
    resolveName,
    resolveAbbr,
} from '../providers/credentials-store.js';
import {PROVIDER_META} from '../providers/meta.js';

const META_BY_ID = new Map(PROVIDER_META.map(meta => [meta.id, meta]));

const TMP = GLib.dir_make_tmp('tpu-cred-store-XXXXXX');
const PATH = `${TMP}/nested/credentials.json`;

function writeRaw(text) {
    const file = Gio.File.new_for_path(PATH);
    GLib.mkdir_with_parents(file.get_parent().get_path(), 0o700);
    file.replace_contents(new TextEncoder().encode(text), null, false,
        Gio.FileCreateFlags.NONE, null);
}

// ---------------------------------------------------------------------------
// 1. loadInstances + migration
// ---------------------------------------------------------------------------

test('load: missing file → []', async () => {
    eq(await loadInstances(`${TMP}/does-not-exist.json`), [], 'missing file');
});

test('load: invalid JSON / scalar → []', async () => {
    writeRaw('this is { not json');
    eq(await loadInstances(PATH), [], 'garbage JSON');
    writeRaw('"just a string"');
    eq(await loadInstances(PATH), [], 'scalar');
    writeRaw('null');
    eq(await loadInstances(PATH), [], 'null');
    writeRaw('{}');
    eq(await loadInstances(PATH), [], 'empty legacy object → no instances');
});

test('load: new array format returned as-is', async () => {
    const data = [
        {id: 'demoPlanA-1', type: 'demoPlanA', name: '我的演示', abbr: 'K2',
         credentials: {apiKey: 'sk-1'}},
        {id: 'demoPlanA-2', type: 'demoPlanA', name: '', abbr: '',
         credentials: {apiKey: 'sk-2'}},
    ];
    writeRaw(JSON.stringify(data));
    eq(await loadInstances(PATH), data, 'array format unchanged');
});

test('load: legacy object form migrates to instances', async () => {
    writeRaw(JSON.stringify({
        opencodeGo: {apiKey: 'sk-go-1'},
        volcengineAgentPlan: {accessKeyId: 'AK', secretAccessKey: 'SK'},
        demoPlanA: {apiKey: 'sk-1'},
        demoPlanB: {apiKey: 'sk-demo', region: 'cn'},
        emptyProvider: {},
        notAnObject: 'skip-me',
        listValue: [1, 2],
    }));
    const instances = await loadInstances(PATH);
    eq(instances.length, 5, 'one instance per non-null object value');
    eq(instances[0], {
        id: 'opencodeGo-1', type: 'opencodeGo', name: '', abbr: '',
        credentials: {apiKey: 'sk-go-1'},
    }, 'opencodeGo instance');
    eq(instances[3], {
        id: 'demoPlanB-1', type: 'demoPlanB', name: '', abbr: '',
        credentials: {apiKey: 'sk-demo', region: 'cn'},
    }, 'unknown extra fields kept as-is');
    eq(instances[4].id, 'emptyProvider-1', 'empty object still migrates (simple non-null rule)');
});

// ---------------------------------------------------------------------------
// 2. id generation
// ---------------------------------------------------------------------------

test('makeInstanceId: smallest free n, collision avoidance', () => {
    eq(makeInstanceId([], 'demoPlanA'), 'demoPlanA-1', 'first id');
    eq(makeInstanceId([{id: 'demoPlanA-1'}], 'demoPlanA'), 'demoPlanA-2',
        'increments past taken id');
    eq(makeInstanceId([{id: 'demoPlanA-1'}, {id: 'demoPlanA-3'}], 'demoPlanA'),
        'demoPlanA-2', 'reuses gap');
    eq(makeInstanceId([{id: 'demoPlanA-2'}], 'demoPlanA'), 'demoPlanA-1',
        'prefers lowest free n');
    eq(makeInstanceId([{id: 'demoPlanA-1'}, {id: 'demoPlanA-2'}], 'demoPlanA'),
        'demoPlanA-3', 'sequential fill');
    eq(makeInstanceId([{id: 'opencodeGo-1'}], 'demoPlanA'), 'demoPlanA-1',
        'different type does not collide');
});

// ---------------------------------------------------------------------------
// 3. find / upsert / remove / update immutability
// ---------------------------------------------------------------------------

test('findInstance: by id or null', () => {
    const list = [{id: 'a-1', type: 'demoPlanA'}, {id: 'b-1', type: 'demoPlanA'}];
    eq(findInstance(list, 'a-1'), list[0], 'found');
    eq(findInstance(list, 'nope'), null, 'missing → null');
    eq(findInstance([], 'x'), null, 'empty list → null');
});

test('upsertInstance: append new, replace by id, input unchanged', () => {
    const a = {id: 'x-1', type: 'demoPlanA', name: '', abbr: '', credentials: {apiKey: 'k'}};
    const b = {id: 'x-2', type: 'demoPlanA', name: '', abbr: '', credentials: {apiKey: 'k2'}};
    const original = [a];

    let list = upsertInstance(original, b);
    eq(list.length, 2, 'append new');
    eq(list[1].id, 'x-2', 'appended instance');

    const patched = {...a, name: 'New Name'};
    const replaced = upsertInstance(list, patched);
    eq(replaced.length, 2, 'replace keeps length');
    eq(replaced[0].name, 'New Name', 'patched value in place');
    eq(replaced[1].id, 'x-2', 'sibling untouched');

    eq(original.length, 1, 'input array not mutated');
    eq(original[0].name, '', 'input instance not mutated');
});

test('removeInstance: new array without id, input unchanged', () => {
    const a = {id: 'x-1', type: 'demoPlanA'};
    const b = {id: 'x-2', type: 'demoPlanA'};
    const list = [a, b];
    const removed = removeInstance(list, 'x-1');
    eq(removed.map(i => i.id), ['x-2'], 'target removed');
    eq(list.length, 2, 'input unchanged');
    eq(removeInstance(list, 'nope').length, 2, 'missing id → copy without changes');
    eq(removeInstance(list, 'nope'), list, 'missing id content-equal');
});

test('updateInstance: shallow merge patch, never mutates', () => {
    const a = {id: 'x-1', type: 'demoPlanA', name: '', abbr: ''};
    const b = {id: 'x-2', type: 'demoPlanA', name: '', abbr: ''};
    const list = [a, b];
    const updated = updateInstance(list, 'x-1', {abbr: 'AB'});
    eq(updated[0].abbr, 'AB', 'patch applied');
    eq(updated[0].name, '', 'other fields preserved');
    eq(updated[1].id, 'x-2', 'sibling untouched');
    eq(list[0].abbr, '', 'input instance not mutated');
    eq(list[0].name, '', 'input instance name untouched');
    const missing = updateInstance(list, 'nope', {name: 'x'});
    eq(missing.length, 2, 'missing id → copy');
    eq(missing[0].name, '', 'missing-id patch ignored');
});

// ---------------------------------------------------------------------------
// 4. setCredentialField
// ---------------------------------------------------------------------------

test('setCredentialField: set/delete key, empty keeps instance', () => {
    const a = {id: 'x-1', type: 'demoPlanA', name: '', abbr: '', credentials: {apiKey: 'k'}};
    const list = [a];

    const set = setCredentialField(list, 'x-1', 'apiKey', 'new-key');
    eq(set[0].credentials.apiKey, 'new-key', 'value set');
    eq(list[0].credentials.apiKey, 'k', 'input credentials not mutated');

    const del = setCredentialField(set, 'x-1', 'apiKey', '');
    ok(!('apiKey' in del[0].credentials), 'empty value deletes key');
    eq(del.length, 1, 'instance kept after credentials emptied');
    eq(del[0].id, 'x-1', 'instance identity preserved');

    const added = setCredentialField(list, 'x-1', 'extra', 'v');
    eq(added[0].credentials.extra, 'v', 'new key added');

    eq(setCredentialField(list, 'nope', 'apiKey', 'v'), list,
        'missing id → content-equal copy');
});

// ---------------------------------------------------------------------------
// 5. save → reload
// ---------------------------------------------------------------------------

test('save: pretty JSON array, mode 600, parent dirs created, reload matches', async () => {
    GLib.unlink(PATH); // 清掉前面的脏文件
    const instances = [
        {id: 'volcengineAgentPlan-1', type: 'volcengineAgentPlan', name: '', abbr: '',
         credentials: {accessKeyId: 'AK', secretAccessKey: 'SK'}},
        {id: 'demoPlanA-1', type: 'demoPlanA', name: 'My Demo', abbr: 'K2',
         credentials: {apiKey: 'sk-1'}},
    ];
    await saveInstances(PATH, instances); // nested/ 目录尚不存在，应自动创建

    const file = Gio.File.new_for_path(PATH);
    const info = file.query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null);
    eq(info.get_attribute_uint32('unix::mode') & 0o777, 0o600, 'file mode 600');

    const [okRead, bytes] = file.load_contents(null);
    ok(okRead, 'file readable');
    const text = new TextDecoder().decode(bytes);
    ok(text.trimStart().startsWith('['), 'written as JSON array');
    ok(text.includes('\n  '), 'pretty-printed');
    const parsed = JSON.parse(text); // 必须是合法 JSON
    eq(parsed.length, 2, 'two instances persisted');
    eq(parsed[0].id, 'volcengineAgentPlan-1', 'volc id persisted');
    eq(parsed[1].name, 'My Demo', 'display name persisted');
    eq(parsed[1].abbr, 'K2', 'abbreviation persisted');

    eq(await loadInstances(PATH), instances, 'reload matches');
});

test('save: overwrite keeps mode 600 and replaces content', async () => {
    const first = [{id: 'opencodeGo-1', type: 'opencodeGo', name: '', abbr: '',
        credentials: {workspaceId: 'ws-1', authCookie: 'auth'}}];
    await saveInstances(PATH, first);

    const info = Gio.File.new_for_path(PATH)
        .query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null);
    eq(info.get_attribute_uint32('unix::mode') & 0o777, 0o600, 'mode still 600');

    const second = [{id: 'demoPlanA-1', type: 'demoPlanA', name: '', abbr: '',
        credentials: {apiKey: 'sk-2'}}];
    await saveInstances(PATH, second);
    const reloaded = await loadInstances(PATH);
    eq(reloaded.length, 1, 'old content replaced');
    eq(reloaded[0].id, 'demoPlanA-1', 'new content');
    eq(reloaded[0].credentials.apiKey, 'sk-2', 'new credentials');
});

// ---------------------------------------------------------------------------
// 6. resolveName / resolveAbbr
// ---------------------------------------------------------------------------

test('resolveName/resolveAbbr: defaults vs overrides', () => {
    const volcMeta = META_BY_ID.get('volcengineAgentPlan');
    const ocMeta = META_BY_ID.get('opencodeGo');

    eq(resolveName({name: '', abbr: ''}, volcMeta), 'Volcengine AgentPlan', 'default name');
    eq(resolveName({name: '  我的火山  ', abbr: ''}, volcMeta), '我的火山', 'trimmed override');
    eq(resolveAbbr({name: '', abbr: ''}, volcMeta), 'VE', 'default abbr');
    eq(resolveAbbr({name: '', abbr: ' V2 '}, volcMeta), 'V2', 'trimmed override');
    eq(resolveAbbr({name: '', abbr: '   '}, volcMeta), 'VE', 'whitespace → default');
    eq(resolveName({name: '', abbr: ''}, ocMeta), 'OpenCode Go', 'second type default name');
    eq(resolveAbbr({name: '', abbr: ''}, ocMeta), 'OC', 'second type default abbr');
    eq(resolveAbbr({name: '', abbr: ''}, null), '', 'missing meta → empty fallback');
});

// 清理临时目录
GLib.unlink(PATH);
GLib.rmdir(`${TMP}/nested`);
GLib.rmdir(TMP);

done();
