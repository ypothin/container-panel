// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Shows store alerts as GNOME notifications, with "Show logs" / "Restart".

import Gio from 'gi://Gio';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

export class Notifier {
    /**
     * @param {object} params
     * @param {Gio.File} params.iconFile icon of the notification source
     * @param {(alert: object) => void} params.onLogs
     * @param {(alert: object) => void} params.onRestart
     */
    constructor({iconFile, onLogs, onRestart}) {
        this._icon = new Gio.FileIcon({file: iconFile});
        this._onLogs = onLogs;
        this._onRestart = onRestart;
        this._source = null;
    }

    /** @param {object} alert from ContainerStore's 'alert' signal */
    show(alert) {
        const {title, body, urgency} = this._describe(alert);
        const notification = new MessageTray.Notification({
            source: this._getSource(),
            title,
            body,
            urgency,
        });
        notification.addAction(_('Show logs'), () => this._onLogs(alert));
        if (alert.kind !== 'unhealthy')
            notification.addAction(_('Restart'), () => this._onRestart(alert));
        this._source.addNotification(notification);
    }

    _describe(alert) {
        switch (alert.kind) {
        case 'oom':
            return {
                title: _('%s ran out of memory').format(alert.name),
                body: _('It was killed by the out-of-memory killer. Its memory limit may be too low.'),
                urgency: MessageTray.Urgency.HIGH,
            };
        case 'unhealthy':
            return {
                title: _('%s is unhealthy').format(alert.name),
                body: _('Its health check is failing.'),
                urgency: MessageTray.Urgency.NORMAL,
            };
        default:
            return {
                title: _('%s stopped unexpectedly').format(alert.name),
                body: _('It exited with code %d.').format(alert.exitCode),
                urgency: MessageTray.Urgency.HIGH,
            };
        }
    }

    // The tray destroys a source once its last notification is gone.
    _getSource() {
        if (!this._source) {
            this._source = new MessageTray.Source({
                title: 'Container Panel',
                icon: this._icon,
            });
            this._source.connect('destroy', () => {
                this._source = null;
            });
            Main.messageTray.add(this._source);
        }
        return this._source;
    }

    destroy() {
        this._source?.destroy();
        this._source = null;
    }
}
