// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Unit test for model/ports.js. Usage: gjs -m tests/ports.js
import System from 'system';
import {portUrl} from '../model/ports.js';

let failures = 0;
const check = (label, actual, expected) => {
    const ok = actual === expected;
    if (!ok)
        failures++;
    print(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got      ${actual}\n     expected ${expected}`}`);
};

check('all IPv4 interfaces -> localhost', portUrl({ip: '0.0.0.0', host: 8080, proto: 'tcp'}), 'http://localhost:8080');
check('all IPv6 interfaces -> localhost', portUrl({ip: '::', host: 8080, proto: 'tcp'}), 'http://localhost:8080');
check('IPv4 address kept', portUrl({ip: '127.0.0.1', host: 80, proto: 'tcp'}), 'http://127.0.0.1:80');
check('IPv6 address in brackets', portUrl({ip: '::1', host: 8080, proto: 'tcp'}), 'http://[::1]:8080');
check('UDP: no link', portUrl({ip: '0.0.0.0', host: 53, proto: 'udp'}), null);

System.exit(failures ? 1 : 0);
