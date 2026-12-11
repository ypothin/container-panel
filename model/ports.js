// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Browser link for a published port. No Shell imports: testable with
// `gjs -m tests/ports.js`.

/**
 * @param {{ip: string, host: number, proto: string}} p from summarize().ports
 * @returns {string|null} http URL, or null for UDP/SCTP (no browser can open them)
 */
export function portUrl(p) {
    if (p.proto !== 'tcp')
        return null;
    let host = p.ip === '0.0.0.0' || p.ip === '::' || !p.ip ? 'localhost' : p.ip;
    if (host.includes(':'))
        host = `[${host}]`; // IPv6 literal
    return `http://${host}:${p.host}`;
}
