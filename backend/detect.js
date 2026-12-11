// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Finds reachable engine sockets and can activate the rootless Podman socket.
// No Shell imports: testable with `gjs -m`.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {EngineClient} from './client.js';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

/** Sockets to try, most likely first. */
export function candidateSockets() {
    const runtime = GLib.get_user_runtime_dir();
    const list = [];

    const dockerHost = GLib.getenv('DOCKER_HOST');
    if (dockerHost?.startsWith('unix://')) {
        const path = dockerHost.slice('unix://'.length);
        list.push({engine: path.includes('podman') ? 'podman' : 'docker', path});
    }

    list.push(
        {engine: 'podman', path: `${runtime}/podman/podman.sock`},  // rootless podman
        {engine: 'docker', path: `${runtime}/docker.sock`},         // rootless docker
        {engine: 'docker', path: '/var/run/docker.sock'},
        {engine: 'podman', path: '/run/podman/podman.sock'}         // rootful podman
    );

    // Drop duplicates (DOCKER_HOST may point to one of the defaults).
    const seen = new Set();
    return list.filter(c => !seen.has(c.path) && seen.add(c.path));
}

/**
 * Returns an EngineClient for every socket that answers /_ping.
 * The caller owns the clients and must destroy() them.
 *
 * @param {object} [opts]
 * @param {'auto'|'podman'|'docker'} [opts.engine]
 * @param {Gio.Cancellable} [opts.cancellable]
 */
export async function detectEngines({engine = 'auto', cancellable = null} = {}) {
    const candidates = candidateSockets()
        .filter(c => engine === 'auto' || c.engine === engine)
        .filter(c => GLib.file_test(c.path, GLib.FileTest.EXISTS));

    const results = await Promise.all(candidates.map(async c => {
        const client = new EngineClient({engine: c.engine, socketPath: c.path});
        try {
            if (await client.ping(cancellable))
                return client;
        } catch (e) {
            if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                throw e;
            // Permission denied (e.g. docker.sock without docker group) or dead socket.
        }
        client.destroy();
        return null;
    }));

    return results.filter(Boolean);
}

/** True if podman is installed, so offering to activate its socket makes sense. */
export function podmanInstalled() {
    return GLib.find_program_in_path('podman') !== null;
}

/** Runs `systemctl --user enable --now podman.socket`. Throws on failure. */
export async function activatePodmanSocket(cancellable = null) {
    const proc = Gio.Subprocess.new(
        ['systemctl', '--user', 'enable', '--now', 'podman.socket'],
        Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_PIPE);
    const [, stderr] = await proc.communicate_utf8_async(null, cancellable);
    if (!proc.get_successful())
        throw new Error(stderr?.trim() || 'systemctl failed');
}
