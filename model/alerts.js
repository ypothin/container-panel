// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Decides which container events deserve a notification.
//
// Observed on Podman 6.2 (and Docker behaves alike):
//  - a crash:            die, exitCode = the process's code (e.g. 3)
//  - `stop` / API stop:  die, exitCode 137 or 143 (signal), no "stop" event on Podman
//  - out of memory:      die with oomKilled=true (Podman); a separate "oom" event (Docker)
//  - health check:       health_status without the value on Podman, so health
//                        is read from the lists the store reloads.
//
// A container is reported unhealthy only after UNHEALTHY_GRACE_S in that state:
// databases often fail a few checks while they initialise.
//
// So: notify crashes (exit code other than 0 or a signal code), OOM kills and
// transitions to unhealthy; ignore stops the extension itself asked for; and
// never repeat the same alert for a container within THROTTLE_S (crash loops).
//
// No Shell imports: testable with `gjs -m tests/alerts.js`.

import GLib from 'gi://GLib';

// 0 = clean exit; 130/137/143 = SIGINT/SIGKILL/SIGTERM, i.e. stop, kill, Ctrl-C.
const NOT_A_CRASH = new Set([0, 130, 137, 143]);
const THROTTLE_S = 120;
const INTENT_S = 30;     // a die this soon after our own stop/restart is expected
const OOM_WINDOW_S = 10; // Docker: "oom" arrives just before "die"
const UNHEALTHY_GRACE_S = 20;

/**
 * @typedef {object} Alert
 * @property {'crash'|'oom'|'unhealthy'} kind
 * @property {string} id
 * @property {string} name
 * @property {number} [exitCode] for 'crash'
 */

export class AlertDetector {
    /** @param {{now?: () => number}} [opts] clock in seconds, injectable for tests */
    constructor({now = () => GLib.get_monotonic_time() / 1e6} = {}) {
        this._now = now;
        this._intents = new Map(); // id -> time of our own stop/restart/kill
        this._oomAt = new Map();   // id -> time of a Docker "oom" event
        this._lastAlert = new Map(); // "kind:id" -> time
        this._unhealthy = new Map(); // id -> {since, reported}
    }

    /** Call before the extension stops/restarts/kills a container. */
    noteIntent(id) {
        this._intents.set(id, this._now());
    }

    /**
     * @param {object} ev one /events entry
     * @returns {Alert|null}
     */
    fromEvent(ev) {
        const action = ev.Action ?? ev.status ?? '';
        const id = ev.Actor?.ID ?? ev.id;
        const attrs = ev.Actor?.Attributes ?? {};
        const name = attrs.name ?? id?.slice(0, 12);
        if (!id)
            return null;
        const now = this._now();

        if (action === 'oom') {
            this._oomAt.set(id, now);
            return this._throttle({kind: 'oom', id, name});
        }
        if (action !== 'die')
            return null;

        const oomAt = this._oomAt.get(id);
        if (attrs.oomKilled === 'true' || (oomAt !== undefined && now - oomAt < OOM_WINDOW_S))
            return this._throttle({kind: 'oom', id, name});

        const intentAt = this._intents.get(id);
        if (intentAt !== undefined && now - intentAt < INTENT_S)
            return null; // we asked for it; some apps exit 1 on SIGTERM

        const exitCode = Number(attrs.exitCode ?? attrs.containerExitCode);
        if (!Number.isInteger(exitCode) || NOT_A_CRASH.has(exitCode))
            return null;
        return this._throttle({kind: 'crash', id, name, exitCode});
    }

    /**
     * Call with every reloaded list. Reports containers unhealthy for at least
     * UNHEALTHY_GRACE_S. (Unhealthy containers keep sending health events, so
     * lists keep coming while it lasts.)
     *
     * @param {object[]} containers summarize() results
     * @param {{initial?: boolean}} [opts] initial: first list after start; what
     *   is already unhealthy then is known, not news.
     * @returns {Alert[]}
     */
    fromList(containers, {initial = false} = {}) {
        const now = this._now();
        const alerts = [];
        const seen = new Set();
        for (const c of containers) {
            if (c.state !== 'running' || c.health !== 'unhealthy')
                continue;
            seen.add(c.id);
            let episode = this._unhealthy.get(c.id);
            if (!episode) {
                episode = {since: now, reported: initial};
                this._unhealthy.set(c.id, episode);
            }
            if (!episode.reported && now - episode.since >= UNHEALTHY_GRACE_S) {
                episode.reported = true;
                const alert = this._throttle({kind: 'unhealthy', id: c.id, name: c.name});
                if (alert)
                    alerts.push(alert);
            }
        }
        for (const id of this._unhealthy.keys()) {
            if (!seen.has(id))
                this._unhealthy.delete(id); // recovered, stopped or removed
        }
        return alerts;
    }

    _throttle(alert) {
        const key = `${alert.kind}:${alert.id}`;
        const now = this._now();
        const last = this._lastAlert.get(key);
        if (last !== undefined && now - last < THROTTLE_S)
            return null;
        this._lastAlert.set(key, now);
        return alert;
    }
}
