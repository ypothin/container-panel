// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Smoke test of the backend against the real engines.
// Usage: gjs -m tests/smoke.js [--events SECONDS]

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import System from 'system';

import {detectEngines, candidateSockets} from '../backend/detect.js';
import {summarize} from '../backend/client.js';

const loop = new GLib.MainLoop(null, false);
const eventsIdx = ARGV.indexOf('--events');
const eventSeconds = eventsIdx >= 0 ? Number(ARGV[eventsIdx + 1] ?? 10) : 0;
let exitCode = 0;

async function main() {
    print('Candidates:');
    for (const c of candidateSockets())
        print(`  ${c.engine.padEnd(6)} ${c.path}`);

    const clients = await detectEngines();
    if (clients.length === 0) {
        print('No engine reachable.');
        exitCode = 1;
        return;
    }

    for (const client of clients) {
        const v = await client.version();
        print(`\n[${client.id}] ${v.Components?.[0]?.Name ?? 'engine'} ${v.Version} (API ${v.ApiVersion})`);

        const list = (await client.listContainers({all: true})).map(summarize);
        print(`  ${list.length} container(s)`);
        for (const c of list) {
            const ports = c.ports.map(p => `${p.host}->${p.container}/${p.proto}`).join(', ');
            print(`  - ${c.name} [${c.state}] ${c.image} — ${c.status}${ports ? ` — ${ports}` : ''}`);
        }

        if (eventSeconds > 0) {
            print(`  Listening for events for ${eventSeconds}s…`);
            const cancellable = new Gio.Cancellable();
            GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, eventSeconds, () => {
                cancellable.cancel();
                return GLib.SOURCE_REMOVE;
            });
            try {
                await client.watchEvents(e => {
                    const name = e.Actor?.Attributes?.name ?? e.id?.slice(0, 12);
                    print(`  event: ${e.Action ?? e.status} ${name}`);
                }, cancellable);
            } catch (e) {
                if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    throw e;
            }
        }
        client.destroy();
    }
}

main()
    .catch(e => {
        printerr(`FAILED: ${e.message}\n${e.stack}`);
        exitCode = 1;
    })
    .finally(() => loop.quit());

loop.run();
System.exit(exitCode);
