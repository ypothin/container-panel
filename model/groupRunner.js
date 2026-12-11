// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Starts / stops a compose project or pod in dependency order.
//
// start: waves from planWaves(); before starting a container, wait until each
//        dependency meets its condition (started / healthy / exited with 0).
// stop:  waves in reverse order: dependants first.
//
// No Shell imports: testable against a real engine with `gjs -m tests/runner.js`.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {resolveDependencies, planWaves} from './dependencies.js';

const POLL_MS = 1000;
const WAIT_TIMEOUT_S = 120;

/** Why a container was not started. The UI turns it into a translated message. */
export class GroupStepError extends Error {
    /**
     * @param {'dependency-failed'|'unhealthy'|'exit-code'|'timeout'|'not-running'|'action'} reason
     * @param {object} [details] {dependency, exitCode, cause}
     */
    constructor(reason, details = {}) {
        super(`${reason}${details.dependency ? ` (${details.dependency})` : ''}` +
            `${details.cause ? `: ${details.cause.message}` : ''}`);
        this.name = 'GroupStepError';
        this.reason = reason;
        Object.assign(this, details);
    }
}

function isCancelled(e) {
    return e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

function sleep(ms, cancellable) {
    return new Promise((resolve, reject) => {
        let cancelId = 0;
        const sourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            if (cancelId)
                cancellable.disconnect(cancelId);
            resolve();
            return GLib.SOURCE_REMOVE;
        });
        if (cancellable) {
            // connect() runs the handler at once if already cancelled.
            cancelId = cancellable.connect(() => {
                GLib.source_remove(sourceId);
                reject(new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED, 'cancelled'));
            });
        }
    });
}

const nameOf = c => c.displayName ?? c.name;

async function requiredMap(client, members, cancellable) {
    const entries = await Promise.all(members.map(async c => {
        try {
            return [c.id, await client.requiredContainers(c.id, cancellable)];
        } catch (e) {
            if (isCancelled(e))
                throw e;
            return [c.id, []]; // optional information
        }
    }));
    return new Map(entries);
}

/**
 * Resolves when `dep` meets `condition`, throws GroupStepError otherwise.
 * Like podman-compose (`podman wait --condition=healthy`), an "unhealthy"
 * dependency is waited for until the timeout: slow databases often fail
 * their first checks. (docker compose gives up at once instead.)
 */
async function waitForCondition(client, dep, condition, cancellable) {
    const deadline = GLib.get_monotonic_time() + WAIT_TIMEOUT_S * 1e6;
    let lastHealth = null;
    for (;;) {
        // eslint-disable-next-line no-await-in-loop
        const state = (await client.inspect(dep.id, cancellable)).State ?? {};
        const status = state.Status;
        const exited = status === 'exited' || status === 'stopped';

        if (condition === 'service_completed_successfully') {
            if (exited) {
                if (state.ExitCode === 0)
                    return;
                throw new GroupStepError('exit-code', {dependency: nameOf(dep), exitCode: state.ExitCode});
            }
        } else if (condition === 'service_healthy' && state.Health) {
            lastHealth = state.Health.Status;
            if (lastHealth === 'healthy')
                return;
            if (exited)
                throw new GroupStepError('not-running', {dependency: nameOf(dep)});
        } else if (status === 'running') {
            // service_started, or service_healthy without a healthcheck to wait for.
            return;
        } else if (exited && condition === 'service_started') {
            // It was started (earlier wave) and already finished: started is met.
            return;
        }

        if (GLib.get_monotonic_time() > deadline) {
            throw new GroupStepError(lastHealth === 'unhealthy' ? 'unhealthy' : 'timeout',
                {dependency: nameOf(dep)});
        }
        // eslint-disable-next-line no-await-in-loop
        await sleep(POLL_MS, cancellable);
    }
}

/**
 * @param {object} client EngineClient
 * @param {object[]} members group members (summarize() results)
 * @param {object} [opts]
 * @param {Gio.Cancellable} [opts.cancellable]
 * @param {(c: object, phase: 'waiting'|'starting'|'done'|'failed', extra?: object) => void} [opts.onProgress]
 *   'waiting' comes with the dependency container, 'failed' with the error.
 * @returns {Promise<Map<string, GroupStepError>>} containers that were not started
 */
export async function startGroup(client, members, {cancellable = null, onProgress = () => {}} = {}) {
    const deps = resolveDependencies(members, await requiredMap(client, members, cancellable));
    const byId = new Map(members.map(c => [c.id, c]));
    const failed = new Map();
    const done = new Set();

    for (const wave of planWaves(members, deps)) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.all(wave.map(async c => {
            try {
                // In a cycle wave, deps inside the wave cannot be waited for.
                const waitable = (deps.get(c.id) ?? []).filter(d => done.has(d.id) || failed.has(d.id));
                const broken = waitable.find(d => failed.has(d.id));
                if (broken)
                    throw new GroupStepError('dependency-failed', {dependency: nameOf(byId.get(broken.id))});

                for (const d of waitable) {
                    const dep = byId.get(d.id);
                    onProgress(c, 'waiting', {dependency: dep});
                    // eslint-disable-next-line no-await-in-loop
                    await waitForCondition(client, dep, d.condition, cancellable);
                }

                if (c.state !== 'running') {
                    onProgress(c, 'starting');
                    try {
                        await client.action(c.id, c.state === 'paused' ? 'unpause' : 'start', cancellable);
                    } catch (e) {
                        if (isCancelled(e))
                            throw e;
                        throw new GroupStepError('action', {cause: e});
                    }
                }
                done.add(c.id);
                onProgress(c, 'done');
            } catch (e) {
                if (isCancelled(e))
                    throw e;
                failed.set(c.id, e);
                onProgress(c, 'failed', {error: e});
            }
        }));
    }
    return failed;
}

/**
 * Stops running/paused members, dependants first.
 * @returns {Promise<Map<string, GroupStepError>>} containers that failed to stop
 */
export async function stopGroup(client, members, {cancellable = null, onProgress = () => {}} = {}) {
    const deps = resolveDependencies(members, await requiredMap(client, members, cancellable));
    const failed = new Map();

    for (const wave of planWaves(members, deps).reverse()) {
        const targets = wave.filter(c => c.state === 'running' || c.state === 'paused');
        // eslint-disable-next-line no-await-in-loop
        await Promise.all(targets.map(async c => {
            onProgress(c, 'stopping');
            try {
                await client.action(c.id, 'stop', cancellable);
                onProgress(c, 'done');
            } catch (e) {
                if (isCancelled(e))
                    throw e;
                const err = new GroupStepError('action', {cause: e});
                failed.set(c.id, err);
                onProgress(c, 'failed', {error: err});
            }
        }));
    }
    return failed;
}
