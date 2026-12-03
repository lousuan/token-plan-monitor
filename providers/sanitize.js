// Error sanitization. Errors surfaced to the UI must never contain
// credentials, request headers, or full response bodies.

import Gio from 'gi://Gio';

export function isCancelledError(err) {
    if (!err)
        return false;
    if (err.code !== undefined)
        return err.code === Gio.IOErrorEnum.CANCELLED;
    return /cancell|abort/i.test(String(err));
}

// Collect every string credential value so they can be scrubbed out of any
// error message that might accidentally contain them.
export function sensitiveValues(credentials) {
    const out = [];
    if (credentials && typeof credentials === 'object') {
        for (const value of Object.values(credentials)) {
            if (typeof value === 'string' && value.length > 0)
                out.push(value);
        }
    }
    return out;
}

export function scrubSecrets(text, secrets) {
    let out = String(text);
    for (const secret of secrets) {
        if (typeof secret === 'string' && secret.length >= 4 && out.includes(secret))
            out = out.split(secret).join('***');
    }
    return out;
}

export function sanitizeError(err, secrets = []) {
    const raw = typeof err === 'string'
        ? err
        : (err && typeof err.message === 'string' ? err.message : String(err));
    let text = scrubSecrets(raw, secrets).replace(/\s+/g, ' ').trim();
    if (text.length > 300)
        text = `${text.slice(0, 300)}…`;
    return text || 'unknown error';
}
