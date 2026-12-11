// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Rows for the Images and Volumes submenus: what each one weighs and which
// containers use it. Pure functions: testable with `gjs -m tests/resources.js`.
//
// "In use" comes from the container list (ImageID, volume mounts) because it
// is the same on Docker and Podman (Docker's Images[].Containers is -1 unless
// asked for, and volume UsageData needs /system/df).

const HEX64 = /^[0-9a-f]{64}$/;

/** Running users first, then names. */
function usersOf(containers) {
    return containers
        .slice()
        .sort((a, b) => (b.state === 'running') - (a.state === 'running') || a.name.localeCompare(b.name));
}

/**
 * @param {object[]} images GET /images/json
 * @param {object[]} containers summarize() results (all states)
 * @returns {Array<{id: string, name: string, dangling: boolean, size: number,
 *   users: object[], inUse: boolean, running: boolean}>} biggest first
 */
export function imageRows(images, containers) {
    return images.map(img => {
        const tags = (img.RepoTags ?? []).filter(t => t && t !== '<none>:<none>');
        const users = usersOf(containers.filter(c => c.imageId === img.Id));
        return {
            id: img.Id,
            name: tags[0] ?? `<none> ${img.Id.replace(/^sha256:/, '').slice(0, 12)}`,
            dangling: tags.length === 0,
            size: img.Size ?? 0,
            users,
            inUse: users.length > 0,
            running: users.some(c => c.state === 'running'),
        };
    }).sort((a, b) => b.size - a.size);
}

/**
 * @param {object[]} volumes GET /volumes
 * @param {Map<string, {size: number|null}>} usage from volumeUsage()
 * @param {object[]} containers summarize() results (all states)
 * @returns {Array<{name: string, displayName: string, anonymous: boolean,
 *   size: number|null, users: object[], inUse: boolean, running: boolean}>}
 *   biggest first, unknown sizes last
 */
export function volumeRows(volumes, usage, containers) {
    return volumes.map(v => {
        const anonymous = HEX64.test(v.Name);
        const users = usersOf(containers.filter(c => c.volumes?.includes(v.Name)));
        return {
            name: v.Name,
            displayName: anonymous ? v.Name.slice(0, 12) : v.Name,
            anonymous,
            size: usage.get(v.Name)?.size ?? null,
            users,
            inUse: users.length > 0,
            running: users.some(c => c.state === 'running'),
        };
    }).sort((a, b) => (b.size ?? -1) - (a.size ?? -1) || a.displayName.localeCompare(b.displayName));
}

/** Sum of known sizes. */
export function totalSize(rows) {
    return rows.reduce((sum, r) => sum + (r.size ?? 0), 0);
}
