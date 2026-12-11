// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Live container state for every detected engine.
//
// Per engine:  open /events  ->  on open and on each relevant event, re-list
//              (debounced)   ->  emit 'changed'.
// If the stream drops, reconnect with exponential backoff and resync.
//
// Re-listing instead of patching state from event payloads is deliberate:
// one cheap request, always correct, and bursts (die+cleanup+start) are merged
// by the debounce.
//
// No Shell imports: testable with `gjs -m tests/store.js`.

import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {detectEngines} from '../backend/detect.js';
import {summarize} from '../backend/client.js';
import {AlertDetector} from './alerts.js';

const RESYNC_DELAY_MS = 250;
// Podman sends health_status on every check, without the value: re-list, but lazily.
const HEALTH_RESYNC_DELAY_MS = 1000;
const BACKOFF_MIN_S = 1;
const BACKOFF_MAX_S = 30;
const REDETECT_S = 30;

// Events that never change what the menu shows. Health checks run `exec`
// every few seconds, so ignoring exec_* matters for CPU.
const IGNORED_ACTION = /^(exec|attach|resize|top|export|copy|archive-path|commit|checkpoint)/;

function isCancelled(e) {
    return e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

function clearSource(id) {
    if (id)
        GLib.source_remove(id);
    return 0;
}

export const ContainerStore = GObject.registerClass({
    Signals: {
        changed: {},
        // Something worth a notification: {kind, id, name, exitCode?, engineId}
        alert: {param_types: [GObject.TYPE_JSOBJECT]},
    },
}, class ContainerStore extends GObject.Object {
    /** @param {'auto'|'podman'|'docker'} engine */
    constructor(engine = 'auto') {
        super();
        this._engineFilter = engine;
        this._entries = new Map();   // client.id -> entry
        this._generation = 0;        // bumped by reset()/destroy()
        this._detecting = null;
        this._detectCancellable = new Gio.Cancellable();
        this._redetectId = 0;
        this._destroyed = false;
        this._ready = false;         // first detection finished
    }

    // ---- public API --------------------------------------------------------

    start() {
        this._detect();
    }

    /** Snapshot for the UI. */
    get engines() {
        return [...this._entries.values()].map(e => ({
            id: e.client.id,
            engine: e.client.engine,
            client: e.client,
            containers: e.containers,
            loaded: e.loaded,
            connected: e.connected,
            error: e.error,
        }));
    }

    /** False until the first detection has finished (avoids a "no engine" flash). */
    get ready() {
        return this._ready;
    }

    get runningCount() {
        let n = 0;
        for (const e of this._entries.values())
            n += e.containers.filter(c => c.state === 'running').length;
        return n;
    }

    /** Called when the menu opens: look for new engines, reconnect now if down. */
    refresh() {
        this._detect();
        for (const entry of this._entries.values()) {
            if (entry.active) {
                entry.forceEmit = true; // uptime text is not diffed, refresh it now
                this._scheduleResync(entry, 0);
            } else {
                entry.retryId = clearSource(entry.retryId);
                entry.backoff = BACKOFF_MIN_S;
                this._connect(entry);
            }
        }
    }

    /**
     * Tells the store that the extension itself is about to stop, restart or
     * kill a container, so the resulting "die" is not reported as a crash.
     */
    noteIntent(id) {
        for (const entry of this._entries.values())
            entry.alerts.noteIntent(id);
    }

    /** Drops every engine and detects again (engine setting changed). */
    reset(engine = this._engineFilter) {
        this._engineFilter = engine;
        this._clear();
        this._emitChanged();
        this._detect();
    }

    destroy() {
        this._destroyed = true;
        this._clear();
    }

    // ---- detection ---------------------------------------------------------

    _detect() {
        if (this._detecting || this._destroyed)
            return;
        const generation = this._generation;

        this._detecting = (async () => {
            let clients = [];
            try {
                clients = await detectEngines({
                    engine: this._engineFilter,
                    cancellable: this._detectCancellable,
                });
            } catch (e) {
                if (!isCancelled(e))
                    console.warn(`[container-panel] detection failed: ${e.message}`);
            }

            if (generation !== this._generation || this._destroyed) {
                clients.forEach(c => c.destroy());
                return;
            }
            this._detecting = null;
            this._ready = true;

            let added = false;
            for (const client of clients) {
                if (this._entries.has(client.id)) {
                    client.destroy();
                    continue;
                }
                const entry = {
                    client,
                    containers: [],
                    loaded: false,
                    connected: false,
                    error: null,
                    active: false,         // a _connect() loop is running
                    cancellable: new Gio.Cancellable(),
                    resyncId: 0,
                    retryId: 0,
                    seq: 0,
                    signature: '',
                    alerts: new AlertDetector(), // per engine: lists are per engine
                    forceEmit: false,
                    backoff: BACKOFF_MIN_S,
                };
                this._entries.set(client.id, entry);
                this._connect(entry);
                added = true;
            }

            this._scheduleRedetect();
            if (added || this._entries.size === 0)
                this._emitChanged();
        })();
    }

    _scheduleRedetect() {
        this._redetectId = clearSource(this._redetectId);
        if (this._entries.size > 0)
            return; // menu opening calls refresh(), which finds extra engines
        this._redetectId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, REDETECT_S, () => {
            this._redetectId = 0;
            this._detect();
            return GLib.SOURCE_REMOVE;
        });
    }

    // ---- per engine --------------------------------------------------------

    async _connect(entry) {
        if (entry.active || entry.dead)
            return;
        entry.active = true;

        // List right away: some engines only flush the stream headers on the
        // first event, so onOpen alone could leave the menu empty.
        this._scheduleResync(entry, 0);

        try {
            await entry.client.watchEvents(
                ev => this._onEvent(entry, ev),
                entry.cancellable,
                {
                    onOpen: () => {
                        entry.connected = true;
                        entry.backoff = BACKOFF_MIN_S;
                        this._scheduleResync(entry, 0);
                    },
                });
            // Clean EOF: the engine went away.
        } catch (e) {
            if (isCancelled(e) || entry.dead)
                return;
            entry.error = e;
        } finally {
            entry.active = false;
        }

        if (entry.dead)
            return;
        entry.connected = false;
        this._emitIfChanged(entry);
        this._scheduleReconnect(entry);
    }

    _scheduleReconnect(entry) {
        entry.retryId = clearSource(entry.retryId);
        const delay = entry.backoff;
        entry.backoff = Math.min(entry.backoff * 2, BACKOFF_MAX_S);
        entry.retryId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, delay, () => {
            entry.retryId = 0;
            this._connect(entry);
            return GLib.SOURCE_REMOVE;
        });
    }

    _onEvent(entry, ev) {
        const action = ev.Action ?? ev.status ?? '';
        if (IGNORED_ACTION.test(action))
            return;
        const alert = entry.alerts.fromEvent(ev);
        if (alert)
            this._emitAlert(entry, alert);
        this._scheduleResync(entry,
            action.startsWith('health_status') ? HEALTH_RESYNC_DELAY_MS : RESYNC_DELAY_MS);
    }

    _scheduleResync(entry, delayMs) {
        if (entry.resyncId || entry.dead)
            return;
        entry.resyncId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            entry.resyncId = 0;
            this._resync(entry);
            return GLib.SOURCE_REMOVE;
        });
    }

    async _resync(entry) {
        const seq = ++entry.seq;
        try {
            const [list, pods] = await Promise.all([
                entry.client.listContainers({all: true}, entry.cancellable),
                // Optional enrichment: never fail the resync because of it.
                entry.client.podInfo(entry.cancellable).catch(e => {
                    if (isCancelled(e))
                        throw e;
                    return new Map();
                }),
            ]);
            if (seq !== entry.seq || entry.dead)
                return; // a newer resync already answered
            const initial = !entry.loaded;
            entry.containers = list
                .map(c => summarize(c, pods.get(c.Id)))
                .filter(c => !c.isInfra); // pod plumbing, not something to manage
            entry.loaded = true;
            entry.error = null;
            // Health is only known from the list (Podman's event carries no value).
            for (const alert of entry.alerts.fromList(entry.containers, {initial}))
                this._emitAlert(entry, alert);
        } catch (e) {
            if (isCancelled(e) || seq !== entry.seq || entry.dead)
                return;
            entry.error = e;
        }
        this._emitIfChanged(entry);
    }

    // ---- cleanup -----------------------------------------------------------

    _clear() {
        this._generation++;
        this._detecting = null;
        this._detectCancellable.cancel();
        this._detectCancellable = new Gio.Cancellable();
        this._redetectId = clearSource(this._redetectId);

        for (const entry of this._entries.values()) {
            entry.dead = true;
            entry.cancellable.cancel();
            entry.resyncId = clearSource(entry.resyncId);
            entry.retryId = clearSource(entry.retryId);
            entry.client.destroy();
        }
        this._entries.clear();
    }

    /**
     * Emits only when something the menu shows has changed. The uptime text
     * ("Up 5 minutes") is left out on purpose, otherwise every resync would emit;
     * refresh() forces one emit so it is fresh when the menu opens.
     */
    _emitIfChanged(entry) {
        const signature = JSON.stringify([
            entry.loaded,
            entry.connected,
            entry.error?.message ?? null,
            entry.containers.map(c => [c.id, c.name, c.image, c.state, c.health, c.ports,
                c.composeProject, c.composeService, c.pod]),
        ]);
        if (signature === entry.signature && !entry.forceEmit)
            return;
        entry.signature = signature;
        entry.forceEmit = false;
        this._emitChanged();
    }

    _emitAlert(entry, alert) {
        if (!this._destroyed)
            this.emit('alert', {...alert, engineId: entry.client.id});
    }

    _emitChanged() {
        if (!this._destroyed)
            this.emit('changed');
    }
});
