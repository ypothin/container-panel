// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Unit test for model/dependencies.js. Usage: gjs -m tests/dependencies.js
import System from 'system';
import {parseDependsOnLabel, resolveDependencies, planWaves} from '../model/dependencies.js';

let failures = 0;
const check = (label, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok)
        failures++;
    print(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got      ${JSON.stringify(actual)}\n     expected ${JSON.stringify(expected)}`}`);
};

check('parse compose v2 label',
    parseDependsOnLabel('db:service_healthy:false,cache:service_started:true'),
    [{service: 'db', condition: 'service_healthy'}, {service: 'cache', condition: 'service_started'}]);
check('parse tolerant: bare service, unknown condition, blanks',
    parseDependsOnLabel('db, ,mig:weird:false'),
    [{service: 'db', condition: 'service_started'}, {service: 'mig', condition: 'service_started'}]);
check('parse empty', parseDependsOnLabel(null), []);

const m = (id, service, dependsOnLabel = null) => ({id, composeService: service, dependsOnLabel});
const members = [
    m('w', 'web', 'api:service_started:false'),
    m('a', 'api', 'db:service_healthy:false,mig:service_completed_successfully:false'),
    m('d', 'db'),
    m('g', 'mig', 'db:service_healthy:false'),
    m('x', 'other', 'ghost:service_started:false'), // dependency outside the group
];
const deps = resolveDependencies(members);
check('resolve services to ids with conditions', deps.get('a'),
    [{id: 'd', condition: 'service_healthy'}, {id: 'g', condition: 'service_completed_successfully'}]);
check('unknown service ignored', deps.get('x'), []);
check('waves follow dependencies', planWaves(members, deps).map(w => w.map(c => c.id)),
    [['d', 'x'], ['g'], ['a'], ['w']]);

const required = new Map([['web2', ['db2']]]);
const podmanMembers = [{id: 'web2'}, {id: 'db2'}];
check('podman --requires -> started', resolveDependencies(podmanMembers, required).get('web2'),
    [{id: 'db2', condition: 'service_started'}]);

const cyc = [m('p', 'p', 'q:service_started:false'), m('q', 'q', 'p:service_started:false'), m('r', 'r')];
check('cycle goes to a last wave', planWaves(cyc, resolveDependencies(cyc)).map(w => w.map(c => c.id)),
    [['r'], ['p', 'q']]);

const strongest = [m('s', 's', 'd:service_started:false,d:service_healthy:false'), m('d2', 'd')];
check('strongest condition kept', resolveDependencies(strongest).get('s'), [{id: 'd2', condition: 'service_healthy'}]);

System.exit(failures ? 1 : 0);
