// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Polls resource usage of running containers, only while someone looks
// (the indicator starts it when the menu opens and stops it when it closes).
//
// No Shell imports: testable with `gjs -m tests/stats.js`.

import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {summarizeStats} from '../backend/client.js';

const INTERVAL_S = 2;

export const StatsPoller = GObject.registerClass({
    Signals: {updated: {}},
}, class StatsPoller extends GObject.Object {
    constructor() {
        super();
        this._stats = new Map();      // container id -> summarizeStats() result
        this._generation = 0;
        this._timeoutId = 0;
        this._cancellable = null;
        this._getTargets = null;
    }

    /**
     * @param {() => Array<{client: object, ids: string[]}>} getTargets
     *   called on every tick, so newly started containers are picked up.
     */
    start(getTargets) {
        this.stop();
        this._getTargets = getTargets;
        this._cancellable = new Gio.Cancellable();
        this._tick(this._generation);
    }

    stop() {
        this._generation++;
        this._cancellable?.cancel();
        this._cancellable = null;
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
        // Old numbers would be misleading at the next opening.
        this._stats.clear();
    }

    get(id) {
        return this._stats.get(id) ?? null;
    }

    destroy() {
        this.stop();
        this._getTargets = null;
    }

    async _tick(generation) {
        const cancellable = this._cancellable;
        const jobs = [];
        for (const {client, ids} of this._getTargets?.() ?? []) {
            for (const id of ids) {
                jobs.push(client.stats(id, cancellable)
                    .then(raw => [id, summarizeStats(raw)])
                    .catch(() => null)); // stopped meanwhile, engine gone...
            }
        }
        const results = await Promise.all(jobs);
        if (generation !== this._generation)
            return; // stopped or restarted while waiting

        this._stats = new Map(results.filter(Boolean));
        this.emit('updated');

        // Next tick only after this one finished: never overlapping requests.
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, INTERVAL_S, () => {
            this._timeoutId = 0;
            this._tick(generation);
            return GLib.SOURCE_REMOVE;
        });
    }
});
