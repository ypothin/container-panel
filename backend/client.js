// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Client for the Docker-compatible REST API, spoken over a Unix socket.
// Podman exposes the same endpoints, so one client covers both engines.
//
// Must stay free of Shell imports (gi:// only) so it can be tested with plain `gjs -m`.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup?version=3.0';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');
Gio._promisify(Soup.Session.prototype, 'send_async');
Gio._promisify(Gio.DataInputStream.prototype, 'read_line_async');

// Host is ignored: the connection goes to the socket set as remote-connectable.
const BASE = 'http://localhost';

export const ACTIONS = ['start', 'stop', 'restart', 'pause', 'unpause', 'kill'];

export class EngineError extends Error {
    constructor(status, message) {
        super(`HTTP ${status}: ${message}`);
        this.name = 'EngineError';
        this.status = status;
    }
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

export class EngineClient {
    /**
     * @param {object} params
     * @param {string} params.engine     'podman' | 'docker'
     * @param {string} params.socketPath absolute path to the API socket
     */
    constructor({engine, socketPath}) {
        this.engine = engine;
        this.socketPath = socketPath;
        this._cancellable = new Gio.Cancellable();

        const address = Gio.UnixSocketAddress.new(socketPath);
        // Short I/O timeout for request/response calls.
        this._session = new Soup.Session({remote_connectable: address, timeout: 10});
        // No timeout for the event stream: it can stay silent for hours.
        this._streamSession = new Soup.Session({remote_connectable: address, timeout: 0});
    }

    get id() {
        return `${this.engine}:${this.socketPath}`;
    }

    // ---- low level -------------------------------------------------------

    async _request(method, path, {body = null, raw = false, cancellable = null} = {}) {
        const msg = Soup.Message.new(method, `${BASE}${path}`);
        if (body !== null) {
            const bytes = new GLib.Bytes(encoder.encode(JSON.stringify(body)));
            msg.set_request_body_from_bytes('application/json', bytes);
        }

        const bytes = await this._session.send_and_read_async(
            msg, GLib.PRIORITY_DEFAULT, cancellable ?? this._cancellable);
        const status = msg.get_status();
        const text = bytes.get_size() > 0 ? decoder.decode(bytes.toArray()) : '';

        // 304 = already in the requested state (e.g. start on a running container).
        if (status === 304)
            return null;
        if (status < 200 || status >= 300) {
            let message = text;
            try {
                message = JSON.parse(text).message ?? text;
            } catch {
                // Not JSON (e.g. a proxy's HTML page): keep the raw text.
            }
            throw new EngineError(status, message.trim());
        }

        if (raw)
            return text;
        return text ? JSON.parse(text) : null;
    }

    // ---- API -------------------------------------------------------------

    /** Resolves to true when the engine answers. */
    async ping(cancellable = null) {
        const text = await this._request('GET', '/_ping', {raw: true, cancellable});
        return text.trim() === 'OK';
    }

    version(cancellable = null) {
        return this._request('GET', '/version', {cancellable});
    }

    /** @param {boolean} all include stopped containers */
    listContainers({all = true} = {}, cancellable = null) {
        return this._request('GET', `/containers/json?all=${all ? 1 : 0}`, {cancellable});
    }

    /**
     * Podman only: pod membership and infra flag, which the Docker-compatible
     * list leaves out. The v4.0.0 prefix is accepted by Podman 4 to 6.
     *
     * @returns {Promise<Map<string, {podName: string|null, isInfra: boolean}>>}
     */
    async podInfo(cancellable = null) {
        if (this.engine !== 'podman')
            return new Map();
        const list = await this._request('GET', '/v4.0.0/libpod/containers/json?all=true',
            {cancellable});
        return new Map(list.map(c => [c.Id, {podName: c.PodName || null, isInfra: Boolean(c.IsInfra)}]));
    }

    /**
     * Podman only: ids of the containers this one requires (`--requires`,
     * used by podman-compose). Only the libpod inspect exposes them.
     * @returns {Promise<string[]>}
     */
    async requiredContainers(id, cancellable = null) {
        if (this.engine !== 'podman')
            return [];
        const info = await this._request('GET',
            `/v4.0.0/libpod/containers/${encodeURIComponent(id)}/json`, {cancellable});
        return info.Dependencies ?? [];
    }

    listImages(cancellable = null) {
        return this._request('GET', '/images/json', {cancellable});
    }

    async listVolumes(cancellable = null) {
        const answer = await this._request('GET', '/volumes', {cancellable});
        return answer?.Volumes ?? [];
    }

    /**
     * Volume sizes and reference counts from /system/df. Recent APIs answer
     * {VolumeUsage: {Items: [...]}}, older ones {Volumes: [...]}.
     * @returns {Promise<Map<string, {size: number|null, refCount: number|null}>>}
     */
    async volumeUsage(cancellable = null) {
        const df = await this._request('GET', '/system/df', {cancellable});
        const items = df?.VolumeUsage?.Items ?? df?.Volumes ?? [];
        return new Map(items.map(v => [v.Name, {
            size: v.UsageData?.Size >= 0 ? v.UsageData.Size : null,
            refCount: v.UsageData?.RefCount >= 0 ? v.UsageData.RefCount : null,
        }]));
    }

    removeImage(id, cancellable = null) {
        return this._request('DELETE', `/images/${encodeURIComponent(id)}`, {cancellable});
    }

    removeVolume(name, cancellable = null) {
        return this._request('DELETE', `/volumes/${encodeURIComponent(name)}`, {cancellable});
    }

    inspect(id, cancellable = null) {
        return this._request('GET', `/containers/${encodeURIComponent(id)}/json`, {cancellable});
    }

    /** One-shot stats snapshot. Only call it while the menu is open. */
    stats(id, cancellable = null) {
        return this._request('GET',
            `/containers/${encodeURIComponent(id)}/stats?stream=false`, {cancellable});
    }

    action(id, verb, cancellable = null) {
        if (!ACTIONS.includes(verb))
            throw new Error(`Unknown action: ${verb}`);
        return this._request('POST',
            `/containers/${encodeURIComponent(id)}/${verb}`, {cancellable});
    }

    /** @param {{force?: boolean, volumes?: boolean}} [opts] volumes: anonymous ones too (rm -v) */
    remove(id, {force = false, volumes = false} = {}, cancellable = null) {
        return this._request('DELETE',
            `/containers/${encodeURIComponent(id)}?force=${force ? 1 : 0}&v=${volumes ? 1 : 0}`,
            {cancellable});
    }

    /**
     * Streams container events until EOF, error or cancellation.
     * Reconnection is the caller's job (see the store, step 4).
     *
     * @param {(event: object) => void} onEvent
     * @param {Gio.Cancellable} cancellable
     * @param {object} [opts]
     * @param {() => void} [opts.onOpen] called once the stream is established,
     *   so the caller can resync without missing events in between.
     */
    async watchEvents(onEvent, cancellable, {onOpen = null} = {}) {
        const filters = encodeURIComponent(JSON.stringify({type: ['container']}));
        const msg = Soup.Message.new('GET', `${BASE}/events?filters=${filters}`);
        const stream = await this._streamSession.send_async(
            msg, GLib.PRIORITY_DEFAULT, cancellable);

        if (msg.get_status() !== 200)
            throw new EngineError(msg.get_status(), msg.get_reason_phrase() ?? 'events');
        onOpen?.();

        const data = new Gio.DataInputStream({base_stream: stream, close_base_stream: true});
        try {
            for (;;) {
                // eslint-disable-next-line no-await-in-loop
                const [line] = await data.read_line_async(GLib.PRIORITY_DEFAULT, cancellable);
                if (line === null)
                    return; // EOF: engine stopped or socket closed
                const text = decoder.decode(line).trim();
                if (!text)
                    continue;
                let event;
                try {
                    event = JSON.parse(text);
                } catch {
                    continue; // ignore partial/garbage lines
                }
                onEvent(event);
            }
        } finally {
            data.close(null);
        }
    }

    destroy() {
        this._cancellable.cancel();
        this._session.abort();
        this._streamSession.abort();
    }
}

// ---- helpers for the UI ---------------------------------------------------

/** @returns {'healthy'|'unhealthy'|'starting'|null} */
function normalizeHealth(value) {
    if (!value)
        return null;
    if (value.endsWith('starting'))
        return 'starting';
    return value === 'healthy' || value === 'unhealthy' ? value : null;
}

function healthOf(status = '') {
    const m = /\((healthy|unhealthy|health: starting|starting)\)/.exec(status);
    return normalizeHealth(m?.[1]);
}

/**
 * Normalises one entry of GET /containers/json into what the UI needs.
 * @param {object} c
 * @param {{podName?: string|null, isInfra?: boolean}} [extra] from podInfo()
 */
export function summarize(c, extra = {}) {
    const labels = c.Labels ?? {};
    return {
        id: c.Id,
        shortId: c.Id.slice(0, 12),
        name: (c.Names?.[0] ?? c.Id.slice(0, 12)).replace(/^\//, ''),
        image: c.Image,
        imageId: c.ImageID ?? null,
        volumes: (c.Mounts ?? []).filter(m => m.Type === 'volume' && m.Name).map(m => m.Name),
        state: c.State,          // running | exited | paused | created | ...
        status: c.Status,        // human text: "Up 3 hours (healthy)"
        // Podman: Health.Status field. Docker: "(healthy)" in the Status text.
        health: normalizeHealth(c.Health?.Status) ?? healthOf(c.Status),
        created: c.Created,
        ports: (c.Ports ?? [])
            .filter(p => p.PublicPort)
            .map(p => ({
                ip: p.IP || '0.0.0.0',
                host: p.PublicPort,
                container: p.PrivatePort,
                proto: p.Type ?? 'tcp',
            })),
        // Set by docker compose and podman-compose.
        composeProject: labels['com.docker.compose.project'] ?? null,
        composeService: labels['com.docker.compose.service'] ?? null,
        // docker compose only (podman-compose uses --requires instead).
        dependsOnLabel: labels['com.docker.compose.depends_on'] ?? null,
        pod: extra.podName ?? null,       // Podman only
        isInfra: extra.isInfra ?? false,  // the pod's internal "infra" container
    };
}

/**
 * Normalises one GET /containers/{id}/stats?stream=false answer.
 * CPU follows the Docker convention: 100% = one full core.
 *
 * @returns {{cpu: number|null, mem: number|null, memLimit: number|null,
 *   pids: number|null, netRx: number, netTx: number}}
 */
export function summarizeStats(s) {
    const cpu = s.cpu_stats ?? {};
    const pre = s.precpu_stats ?? {};
    const cpuDelta = (cpu.cpu_usage?.total_usage ?? 0) - (pre.cpu_usage?.total_usage ?? 0);
    const sysDelta = (cpu.system_cpu_usage ?? 0) - (pre.system_cpu_usage ?? 0);
    const cpus = cpu.online_cpus || cpu.cpu_usage?.percpu_usage?.length || 1;
    const cpuPercent = pre.system_cpu_usage && sysDelta > 0 && cpuDelta >= 0
        ? (cpuDelta / sysDelta) * cpus * 100
        : null; // no previous sample yet

    // Like the docker CLI: page cache that can be reclaimed is not "used".
    const mem = s.memory_stats ?? {};
    const cache = mem.stats?.inactive_file ?? mem.stats?.total_inactive_file ?? 0;
    const used = mem.usage !== undefined ? Math.max(0, mem.usage - cache) : null;

    let netRx = 0, netTx = 0;
    for (const n of Object.values(s.networks ?? {})) {
        netRx += n.rx_bytes ?? 0;
        netTx += n.tx_bytes ?? 0;
    }

    return {
        cpu: cpuPercent,
        mem: used,
        memLimit: mem.limit ?? null,
        pids: s.pids_stats?.current ?? null,
        netRx,
        netTx,
    };
}
