// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Unit test for model/grouping.js. Usage: gjs -m tests/grouping.js
import System from 'system';
import {groupContainers} from '../model/grouping.js';

const c = (name, state, extra = {}) => ({id: name, name, state, composeProject: null,
    composeService: null, pod: null, ...extra});
let failures = 0;
const check = (label, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok)
        failures++;
    print(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got      ${JSON.stringify(actual)}\n     expected ${JSON.stringify(expected)}`}`);
};

const {groups, singles} = groupContainers([
    c('solo-b', 'exited'),
    c('solo-a', 'running'),
    c('shop-web-1', 'running', {composeProject: 'shop', composeService: 'web'}),
    c('shop-web-2', 'exited', {composeProject: 'shop', composeService: 'web'}),
    c('shop-db-1', 'running', {composeProject: 'shop', composeService: 'db'}),
    c('idle-db-1', 'exited', {composeProject: 'idle', composeService: 'db'}),
    c('app', 'running', {pod: 'mypod'}),
    c('both', 'running', {pod: 'pod_x', composeProject: 'x', composeService: 'svc'}),
]);

check('groups sorted: running first, then by name', groups.map(g => g.key),
    ['pod:mypod', 'compose:shop', 'compose:x', 'compose:idle']);
check('compose wins over pod', groups.find(g => g.name === 'x').kind, 'compose');
check('service names, scaled service disambiguated, running first',
    groups.find(g => g.name === 'shop').members.map(m => m.displayName),
    ['db', 'web (shop-web-1)', 'web (shop-web-2)']);
check('running count', groups.find(g => g.name === 'shop').running, 2);
check('pod members keep container name', groups.find(g => g.kind === 'pod').members[0].displayName, 'app');
check('singles sorted running first', singles.map(s => s.name), ['solo-a', 'solo-b']);

System.exit(failures ? 1 : 0);
