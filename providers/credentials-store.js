// Credentials instance store: load/save credentials.json as an array of
// instances, with in-memory migration of the legacy per-provider object form.
// Only Gio/GLib imports — no GTK/Adw/St — so it stays usable from both the
// prefs process and plain `gjs -m` tests. Never logs credential values.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const _decoder = new TextDecoder();
const _encoder = new TextEncoder();

// 读取实例数组。新格式为 JSON 数组；旧格式对象 {type: {...fields}} 在内存中
// 迁移为实例（迁移只在加载时进行，文件在下次保存时才写成新格式）；
// 缺失/不可读/损坏/标量返回 []。
// EGO 规范：shell 代码禁止同步文件 IO，读写一律走 *_async。
export async function loadInstances(path) {
    let parsed;
    try {
        const file = Gio.File.new_for_path(path);
        const bytes = await loadFileContents(file);
        parsed = JSON.parse(_decoder.decode(bytes));
    } catch (e) {
        return [];
    }
    return migrateToInstances(parsed);
}

function loadFileContents(file) {
    return new Promise((resolve, reject) => {
        file.load_contents_async(null, (source, result) => {
            try {
                const [ok, bytes] = source.load_contents_finish(result);
                if (!ok)
                    throw new Error('failed to read credentials file');
                resolve(bytes);
            } catch (e) {
                reject(e);
            }
        });
    });
}

// 把任意加载到的 JSON 值规整为实例数组（只读，不改动原值）。
function migrateToInstances(value) {
    if (Array.isArray(value))
        return value; // 已经是新格式
    if (value === null || typeof value !== 'object')
        return [];
    // 旧格式 {type: {...fields}}：每个非 null 对象值生成一个实例。
    const instances = [];
    for (const [type, fields] of Object.entries(value)) {
        if (fields === null || typeof fields !== 'object' || Array.isArray(fields))
            continue;
        const credentials = {...fields};
        instances.push({id: `${type}-1`, type, name: '', abbr: '', credentials});
    }
    return instances;
}

// 生成稳定且唯一的实例 id：`${type}-${n}`，n 取首个未被占用的 ≥1 整数。
export function makeInstanceId(instances, type) {
    const used = new Set();
    for (const instance of Array.isArray(instances) ? instances : []) {
        if (instance && typeof instance.id === 'string')
            used.add(instance.id);
    }
    let n = 1;
    while (used.has(`${type}-${n}`))
        n++;
    return `${type}-${n}`;
}

export function findInstance(instances, id) {
    const list = Array.isArray(instances) ? instances : [];
    return list.find(instance => instance && instance.id === id) ?? null;
}

// 返回新数组：按 id 替换或追加；绝不修改输入。
export function upsertInstance(instances, instance) {
    const list = Array.isArray(instances) ? instances : [];
    const index = list.findIndex(item => item && item.id === instance?.id);
    if (index >= 0) {
        const next = list.slice();
        next[index] = instance;
        return next;
    }
    return [...list, instance];
}

export function removeInstance(instances, id) {
    const list = Array.isArray(instances) ? instances : [];
    return list.filter(instance => !(instance && instance.id === id));
}

// 浅合并补丁后返回新数组；绝不修改输入。
export function updateInstance(instances, id, patch) {
    const list = Array.isArray(instances) ? instances : [];
    const index = list.findIndex(instance => instance && instance.id === id);
    if (index < 0)
        return list.slice();
    const next = list.slice();
    next[index] = {...list[index], ...patch};
    return next;
}

// 设置单个凭据字段；空字符串删除该键。实例本身保留（删除实例是显式操作）。
export function setCredentialField(instances, id, key, value) {
    const list = Array.isArray(instances) ? instances : [];
    const index = list.findIndex(instance => instance && instance.id === id);
    if (index < 0)
        return list.slice();
    const current = list[index];
    const credentials = {...(current.credentials ?? {})};
    if (value === '') {
        delete credentials[key];
    } else {
        credentials[key] = value;
    }
    const next = list.slice();
    next[index] = {...current, credentials};
    return next;
}

// 显示名/缩写：实例自定义值（去空白）优先，否则用类型默认值。
export function resolveName(instance, meta) {
    const value = instance?.name;
    const trimmed = typeof value === 'string' ? value.trim() : '';
    return trimmed || meta?.defaultName || instance?.type || '';
}

export function resolveAbbr(instance, meta) {
    const value = instance?.abbr;
    const trimmed = typeof value === 'string' ? value.trim() : '';
    return trimmed || meta?.abbreviationDefault || '';
}

// 以美观 JSON 数组写入文件并设置 600 权限；必要时创建父目录。
// 异步写；抛错由调用方处理。
export async function saveInstances(path, instances) {
    const file = Gio.File.new_for_path(path);
    const parent = file.get_parent();
    if (parent)
        GLib.mkdir_with_parents(parent.get_path(), 0o700);
    const json = `${JSON.stringify(instances ?? [], null, 2)}\n`;
    await replaceFileContents(file, _encoder.encode(json));
    await setFileMode(file, 0o600);
}

function replaceFileContents(file, bytes) {
    return new Promise((resolve, reject) => {
        file.replace_contents_async(bytes, null, false,
            Gio.FileCreateFlags.NONE, null, (source, result) => {
                try {
                    source.replace_contents_finish(result);
                    resolve();
                } catch (e) {
                    reject(e);
                }
            });
    });
}

function setFileMode(file, mode) {
    return new Promise((resolve, reject) => {
        // Gio.File 没有单一属性的 *_async 便捷方法；
        // 正确路径是把 unix::mode 塞进 FileInfo 走 set_attributes_async。
        const info = Gio.FileInfo.new();
        info.set_attribute_uint32('unix::mode', mode);
        file.set_attributes_async(info, Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT, null, (source, result) => {
                try {
                    source.set_attributes_finish(result);
                    resolve();
                } catch (e) {
                    reject(e);
                }
            });
    });
}
