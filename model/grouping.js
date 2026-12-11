// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Groups containers by compose project or Podman pod. Pure functions:
// testable with `gjs -m tests/grouping.js`.

const STATE_RANK = {running: 0, paused: 1};

/** Running first, then paused, then the rest; alphabetical inside. */
export function byStateThenName(a, b) {
    return (STATE_RANK[a.state] ?? 2) - (STATE_RANK[b.state] ?? 2) ||
        (a.displayName ?? a.name).localeCompare(b.displayName ?? b.name);
}

/**
 * @param {object[]} containers summarize() results
 * @returns {{groups: Array<{key: string, kind: 'compose'|'pod', name: string,
 *   members: object[], running: number}>, singles: object[]}}
 *   Members are copies carrying a displayName (the compose service name).
 */
export function groupContainers(containers) {
    const groups = new Map();
    const singles = [];

    for (const c of containers) {
        // A compose project wins over a pod (podman-compose can create both).
        const kind = c.composeProject ? 'compose' : c.pod ? 'pod' : null;
        if (!kind) {
            singles.push(c);
            continue;
        }
        const name = kind === 'compose' ? c.composeProject : c.pod;
        const key = `${kind}:${name}`;
        if (!groups.has(key))
            groups.set(key, {key, kind, name, members: [], running: 0});
        groups.get(key).members.push(c);
    }

    for (const g of groups.values()) {
        // Show the service name; add the container name when a service is scaled.
        const perService = new Map();
        for (const c of g.members)
            perService.set(c.composeService, (perService.get(c.composeService) ?? 0) + 1);
        g.members = g.members.map(c => ({
            ...c,
            displayName: g.kind === 'compose' && c.composeService
                ? perService.get(c.composeService) > 1 ? `${c.composeService} (${c.name})` : c.composeService
                : c.name,
        })).sort(byStateThenName);
        g.running = g.members.filter(c => c.state === 'running').length;
    }

    const sortedGroups = [...groups.values()].sort((a, b) =>
        (b.running > 0) - (a.running > 0) || a.name.localeCompare(b.name));
    return {groups: sortedGroups, singles: singles.sort(byStateThenName)};
}
