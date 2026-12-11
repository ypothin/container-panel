// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {ContainerIndicator} from './ui/indicator.js';

export default class ContainerPanelExtension extends Extension {
    enable() {
        this._indicator = new ContainerIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable() {
        // Indicator.destroy() cancels requests, closes sockets and disconnects settings.
        this._indicator?.destroy();
        this._indicator = null;
    }
}
