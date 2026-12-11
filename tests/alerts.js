// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Unit test for model/alerts.js. Usage: gjs -m tests/alerts.js
import System from 'system';
import {AlertDetector} from '../model/alerts.js';

let failures = 0;
const check = (label, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok)
        failures++;
    print(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got      ${JSON.stringify(actual)}\n     expected ${JSON.stringify(expected)}`}`);
};

let t = 1000;
const det = new AlertDetector({now: () => t});
// Shapes copied from real Podman 6.2 events.
const die = (id, exitCode, extra = {}) => ({Action: 'die', Actor: {ID: id,
    Attributes: {name: id, exitCode: String(exitCode), containerExitCode: String(exitCode), ...extra}}});

check('crash exit 3 -> alert', det.fromEvent(die('a', 3)), {kind: 'crash', id: 'a', name: 'a', exitCode: 3});
check('stop (137) -> nothing', det.fromEvent(die('b', 137)), null);
check('SIGTERM (143) -> nothing', det.fromEvent(die('b2', 143)), null);
check('clean exit 0 -> nothing', det.fromEvent(die('c', 0)), null);
check('podman OOM (die + oomKilled) -> oom', det.fromEvent(die('d', 137, {oomKilled: 'true'})), {kind: 'oom', id: 'd', name: 'd'});

check('docker oom event -> oom', det.fromEvent({Action: 'oom', Actor: {ID: 'e', Attributes: {name: 'e'}}}), {kind: 'oom', id: 'e', name: 'e'});
t += 1;
check('docker die right after oom -> no second alert', det.fromEvent(die('e', 137)), null);

det.noteIntent('f');
t += 5;
check('exit 1 just after our own stop -> nothing', det.fromEvent(die('f', 1)), null);
t += 60;
check('exit 1 long after our stop -> crash', det.fromEvent(die('f', 1))?.kind, 'crash');

t += 10;
check('crash loop: same container again within 2 min -> throttled', det.fromEvent(die('a', 3)), null);
t += 200;
check('after 2 min -> alert again', det.fromEvent(die('a', 3))?.kind, 'crash');

check('unrelated events ignored', det.fromEvent({Action: 'health_status', Actor: {ID: 'g', Attributes: {}}}), null);

const c = (id, health, state = 'running') => ({id, name: id, health, state});
const fresh = new AlertDetector({now: () => t});
check('already unhealthy in the first list -> known, nothing',
    fresh.fromList([c('k', 'unhealthy')], {initial: true}), []);
t += 60;
check('... and still nothing later', fresh.fromList([c('k', 'unhealthy')]), []);
check('becomes unhealthy -> nothing yet (grace)', fresh.fromList([c('h', 'unhealthy')]), []);
t += 5;
check('recovers within the grace -> nothing', fresh.fromList([c('h', 'healthy')]), []);
check('unhealthy again', fresh.fromList([c('h', 'unhealthy')]), []);
t += 25;
check('still unhealthy after 20 s -> alert', fresh.fromList([c('h', 'unhealthy')]).map(a => a.kind), ['unhealthy']);
t += 5;
check('reported once per episode', fresh.fromList([c('h', 'unhealthy')]), []);
check('stopped container ignored', fresh.fromList([c('s', 'unhealthy', 'exited')]), []);

System.exit(failures ? 1 : 0);
