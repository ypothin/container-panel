// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Dependency order inside a compose project. Pure functions:
// testable with `gjs -m tests/dependencies.js`.
//
// Sources of dependencies:
//  - docker compose: label com.docker.compose.depends_on, written as
//    "<service>:<condition>:<restart>" joined by "," (compose v2 prepareLabels).
//  - podman-compose: `podman run --requires`, read with requiredContainers().
//    Podman only knows "started" for those, so that is the condition used.

export const CONDITIONS = ['service_started', 'service_healthy', 'service_completed_successfully'];

/**
 * @param {string|null} value label value
 * @returns {Array<{service: string, condition: string}>}
 */
export function parseDependsOnLabel(value) {
    if (!value)
        return [];
    return value.split(',')
        .map(part => part.trim())
        .filter(Boolean)
        .map(part => {
            const [service, condition] = part.split(':');
            return {
                service,
                condition: CONDITIONS.includes(condition) ? condition : 'service_started',
            };
        })
        .filter(d => d.service);
}

/**
 * Resolves the dependencies of every member to member ids.
 *
 * @param {object[]} members group members (summarize() results)
 * @param {Map<string, string[]>} [required] container id -> required ids (Podman)
 * @returns {Map<string, Array<{id: string, condition: string}>>}
 */
export function resolveDependencies(members, required = new Map()) {
    const byService = new Map();
    for (const c of members) {
        if (!c.composeService)
            continue;
        if (!byService.has(c.composeService))
            byService.set(c.composeService, []);
        byService.get(c.composeService).push(c.id);
    }
    const memberIds = new Set(members.map(c => c.id));

    const deps = new Map();
    for (const c of members) {
        const list = new Map(); // target id -> strongest condition
        const add = (id, condition) => {
            if (id === c.id || !memberIds.has(id))
                return; // outside the group: the engine handles it, or it does not exist
            const prev = list.get(id);
            if (!prev || CONDITIONS.indexOf(condition) > CONDITIONS.indexOf(prev))
                list.set(id, condition);
        };
        for (const d of parseDependsOnLabel(c.dependsOnLabel))
            (byService.get(d.service) ?? []).forEach(id => add(id, d.condition));
        for (const id of required.get(c.id) ?? [])
            add(id, 'service_started');
        deps.set(c.id, [...list].map(([id, condition]) => ({id, condition})));
    }
    return deps;
}

/**
 * Splits members into start waves: each wave only depends on earlier ones.
 * A cycle cannot be ordered: its members go together in a last wave.
 *
 * @param {object[]} members
 * @param {Map<string, Array<{id: string}>>} deps from resolveDependencies()
 * @returns {object[][]}
 */
export function planWaves(members, deps) {
    const waves = [];
    const placed = new Set();
    let remaining = [...members];
    while (remaining.length) {
        const wave = remaining.filter(c =>
            (deps.get(c.id) ?? []).every(d => placed.has(d.id)));
        if (wave.length === 0) {
            waves.push(remaining); // cycle
            break;
        }
        waves.push(wave);
        wave.forEach(c => placed.add(c.id));
        remaining = remaining.filter(c => !placed.has(c.id));
    }
    return waves;
}
