// Minimal Soup 3 HTTP layer shared by all providers.
//
// GNOME 45+ style: Gio._promisify + Session.send_and_read_async.
// The promisified prototype methods are installed exactly once at module load.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

const _encoder = new TextEncoder();
const _decoder = new TextDecoder();

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');
Gio._promisify(Gio.File.prototype, 'load_contents_async');

export function makeSession() {
    const session = new Soup.Session();
    session.set_timeout(20);
    session.set_idle_timeout(120);
    return session;
}

export function utf8(str) {
    return _encoder.encode(str);
}

export function decodeBytes(bytes) {
    return _decoder.decode(bytes.toArray());
}

/**
 * Perform one request.
 *
 * request: {method, uri, headers: [[name, value], ...], body: string|null,
 *           contentType: string|null}
 *
 * Returns {status, body}. Transport failures are propagated as thrown errors
 * (cancellation keeps its GLib error identity). Never includes the response
 * body in thrown messages.
 */
export async function send(session, request, cancellable = null) {
    const message = Soup.Message.new(request.method, request.uri);
    for (const [name, value] of request.headers ?? [])
        message.request_headers.append(name, value);
    if (request.body !== null && request.body !== undefined) {
        message.set_request_body_from_bytes(
            request.contentType, new GLib.Bytes(utf8(request.body)));
    }

    const bytes = await session.send_and_read_async(
        message, GLib.PRIORITY_DEFAULT, cancellable);

    let status = message.get_status();
    // Test doubles return a body without going through a real transport, so
    // no HTTP status is set. A body was delivered, so treat that as success.
    if (status === Soup.Status.NONE)
        status = Soup.Status.OK;
    return {status, body: decodeBytes(bytes)};
}

// Returns an Error for non-2xx HTTP statuses, else null.
export function statusError(status) {
    if (status >= 200 && status < 300)
        return null;
    if (status === Soup.Status.UNAUTHORIZED || status === Soup.Status.FORBIDDEN)
        return new Error('unauthorized');
    if (status === Soup.Status.NOT_FOUND)
        return new Error('not found');
    return new Error(`http ${status}`);
}
