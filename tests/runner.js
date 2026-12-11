// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Runs startGroup/stopGroup on a compose project of the local engine and
// prints the timeline. Usage: gjs -m tests/runner.js start|stop PROJECT

import GLib from 'gi://GLib';
import System from 'system';

import {detectEngines} from '../backend/detect.js';
import {summarize} from '../backend/client.js';
import {groupContainers} from '../model/grouping.js';
import {startGroup, stopGroup} from '../model/groupRunner.js';

const [verb, project] = ARGV;
const loop = new GLib.MainLoop(null, false);
const t0 = GLib.get_monotonic_time();
const stamp = () => `${((GLib.get_monotonic_time() - t0) / 1e6).toFixed(1).padStart(5)}s`;
let exitCode = 0;

async function main() {
    const [client] = await detectEngines({engine: 'podman'});
    const [list, pods] = await Promise.all([client.listContainers({all: true}), client.podInfo()]);
    const {groups} = groupContainers(list.map(c => summarize(c, pods.get(c.Id))).filter(c => !c.isInfra));
    const group = groups.find(g => g.name === project);
    if (!group)
        throw new Error(`no group ${project}`);

    const onProgress = (c, phase, extra = {}) => {
        const detail = extra.dependency ? ` ${extra.dependency.displayName}` : extra.error ? ` ${extra.error.message}` : '';
        print(`${stamp()} ${c.displayName.padEnd(5)} ${phase}${detail}`);
    };
    const run = verb === 'stop' ? stopGroup : startGroup;
    const failed = await run(client, group.members, {onProgress});
    print(`${stamp()} finished, ${failed.size} failure(s)` +
        `${[...failed.values()].map(e => ` [${e.reason}${e.exitCode !== undefined ? ` code=${e.exitCode}` : ''}]`).join('')}`);
    client.destroy();
}

main()
    .catch(e => {
        printerr(`FAILED: ${e.message}\n${e.stack}`);
        exitCode = 1;
    })
    .finally(() => loop.quit());
loop.run();
System.exit(exitCode);
