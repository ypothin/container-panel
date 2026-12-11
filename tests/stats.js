// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Polls stats of running containers for N seconds.
// Usage: gjs -m tests/stats.js [SECONDS]

import GLib from 'gi://GLib';
import System from 'system';

import {detectEngines} from '../backend/detect.js';
import {StatsPoller} from '../model/stats.js';

const seconds = Number(ARGV[0] ?? 7);
const loop = new GLib.MainLoop(null, false);
let exitCode = 0;

async function main() {
    const clients = await detectEngines();
    const targets = [];
    const names = new Map();
    for (const client of clients) {
        const running = await client.listContainers({all: false});
        targets.push({client, ids: running.map(c => c.Id)});
        running.forEach(c => names.set(c.Id, c.Names[0].replace(/^\//, '')));
    }
    print(`${names.size} running container(s)`);

    const poller = new StatsPoller();
    const t0 = GLib.get_monotonic_time();
    poller.connect('updated', () => {
        const t = ((GLib.get_monotonic_time() - t0) / 1e6).toFixed(2);
        for (const [id, name] of names) {
            const s = poller.get(id);
            if (!s)
                continue;
            print(`${t.padStart(5)}s ${name.padEnd(10)} cpu=${s.cpu?.toFixed(1) ?? '?'}% ` +
                `mem=${GLib.format_size(s.mem ?? 0)} pids=${s.pids} ` +
                `rx=${GLib.format_size(s.netRx)} tx=${GLib.format_size(s.netTx)}`);
        }
    });
    poller.start(() => targets);

    await new Promise(resolve => {
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        });
    });
    poller.destroy();
    clients.forEach(c => c.destroy());
}

main()
    .catch(e => {
        printerr(`FAILED: ${e.message}\n${e.stack}`);
        exitCode = 1;
    })
    .finally(() => loop.quit());
loop.run();
System.exit(exitCode);
