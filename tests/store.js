// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Runs the store for N seconds and prints every 'changed'.
// Usage: gjs -m tests/store.js [SECONDS]

import GLib from 'gi://GLib';
import System from 'system';

import {ContainerStore} from '../model/store.js';

const seconds = Number(ARGV[0] ?? 15);
const loop = new GLib.MainLoop(null, false);
const t0 = GLib.get_monotonic_time();
const stamp = () => `${((GLib.get_monotonic_time() - t0) / 1e6).toFixed(2).padStart(6)}s`;

const store = new ContainerStore('auto');
let changes = 0;
store.connect('changed', () => {
    changes++;
    if (store.engines.length === 0) {
        print(`${stamp()} no engine`);
        return;
    }
    for (const e of store.engines) {
        const list = e.containers.map(c => `${c.name}:${c.state}${c.health ? `(${c.health})` : ''}`).join(' ');
        const flags = `${e.connected ? 'stream' : 'no-stream'}${e.error ? ` error="${e.error.message}"` : ''}`;
        print(`${stamp()} ${e.engine} [${flags}] running=${store.runningCount} ${list || '(empty)'}`);
    }
});
store.start();

GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
    store.destroy();
    print(`${stamp()} done, ${changes} change(s)`);
    loop.quit();
    return GLib.SOURCE_REMOVE;
});
loop.run();
System.exit(0);
