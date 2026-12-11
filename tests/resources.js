// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Unit test for model/resources.js. Usage: gjs -m tests/resources.js
import System from 'system';
import {imageRows, volumeRows, totalSize} from '../model/resources.js';

let failures = 0;
const check = (label, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok)
        failures++;
    print(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got      ${JSON.stringify(actual)}\n     expected ${JSON.stringify(expected)}`}`);
};

const ctr = (name, state, imageId, volumes = []) => ({name, state, imageId, volumes});
const containers = [
    ctr('web', 'running', 'sha256:nginx', ['data']),
    ctr('old', 'exited', 'sha256:alpine', ['cache']),
    ctr('job', 'exited', 'sha256:nginx'),
];
// Shapes from Podman 6.2 GET /images/json.
const images = [
    {Id: 'sha256:alpine', RepoTags: ['docker.io/library/alpine:latest'], Size: 8_757_345},
    {Id: 'sha256:nginx', RepoTags: ['docker.io/library/nginx:latest'], Size: 175_116_641},
    {Id: 'sha256:0123456789abcdef', RepoTags: null, Size: 1_000},
    {Id: 'sha256:unusedimage', RepoTags: ['<none>:<none>'], Size: 50},
];
const rows = imageRows(images, containers);
check('images biggest first', rows.map(r => r.id), ['sha256:nginx', 'sha256:alpine', 'sha256:0123456789abcdef', 'sha256:unusedimage']);
check('users: running first', rows[0].users.map(u => u.name), ['web', 'job']);
check('in use by a stopped container only', [rows[1].inUse, rows[1].running], [true, false]);
check('dangling image name', [rows[2].name, rows[2].dangling], ['<none> 0123456789ab', true]);
check('<none>:<none> tag is dangling', rows[3].dangling, true);
check('total size', totalSize(rows), 175_116_641 + 8_757_345 + 1_000 + 50);

const anon = 'a'.repeat(64);
const vrows = volumeRows(
    [{Name: 'data'}, {Name: 'cache'}, {Name: anon}, {Name: 'nosize'}],
    new Map([['data', {size: 3_145_728}], ['cache', {size: 10}], [anon, {size: 0}]]),
    containers);
check('volumes biggest first, unknown size last', vrows.map(v => v.displayName), ['data', 'cache', 'aaaaaaaaaaaa', 'nosize']);
check('anonymous volume detected', vrows[2].anonymous, true);
check('volume users', vrows.map(v => v.users.map(u => u.name)), [['web'], ['old'], [], []]);
check('unknown size stays null', vrows[3].size, null);

System.exit(failures ? 1 : 0);
