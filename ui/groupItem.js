// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Header row of a compose project or pod. Clicking it folds/unfolds its
// containers (without closing the menu); buttons start or stop the whole group.

import GObject from 'gi://GObject';
import St from 'gi://St';
import Clutter from 'gi://Clutter';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {OPACITY_SECONDARY, OPACITY_STOPPED} from './style.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

const KIND_ICON = {
    compose: 'view-app-grid-symbolic',
    pod: 'network-workgroup-symbolic',
};

export const GroupItem = GObject.registerClass(
class GroupItem extends PopupMenu.PopupBaseMenuItem {
    /**
     * @param {object} handlers
     * @param {(group: object) => void} handlers.onToggle
     * @param {(group: object, verb: 'start'|'stop') => void} handlers.onGroupAction
     */
    _init(handlers) {
        super._init({style_class: 'container-panel-group'});
        this._handlers = handlers;
        this.destroyed = false;
        this.connect('destroy', () => {
            this.destroyed = true;
        });

        this._arrow = new St.Icon({style_class: 'popup-menu-icon'});
        this.add_child(this._arrow);
        this._kindIcon = new St.Icon({style_class: 'popup-menu-icon'});
        this.add_child(this._kindIcon);

        this.label = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        this.add_child(this.label);
        this.label_actor = this.label;

        this.add_child(new St.Bin({x_expand: true}));

        this._statsLabel = new St.Label({
            style_class: 'container-panel-stats',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
            opacity: OPACITY_SECONDARY,
        });
        this.add_child(this._statsLabel);

        this._countLabel = new St.Label({
            style_class: 'container-panel-group-count',
            y_align: Clutter.ActorAlign.CENTER,
            opacity: OPACITY_SECONDARY,
        });
        this.add_child(this._countLabel);

        this._startButton = this._addButton('media-playback-start-symbolic', _('Start all'), 'start');
        this._stopButton = this._addButton('media-playback-stop-symbolic', _('Stop all'), 'stop');
    }

    _addButton(iconName, label, verb) {
        const button = new St.Button({
            style_class: 'container-panel-group-button',
            child: new St.Icon({icon_name: iconName, icon_size: 16}),
            can_focus: true,
            accessible_name: label,
            y_align: Clutter.ActorAlign.CENTER,
        });
        button.connect('clicked', () => this._handlers.onGroupAction(this.group, verb));
        this.add_child(button);
        return button;
    }

    /** Overridden so the menu stays open: fold/unfold instead of "activate". */
    activate(_event) {
        this._handlers.onToggle(this.group);
    }

    /**
     * @param {object} group from groupContainers()
     * @param {boolean} collapsed
     */
    update(group, collapsed) {
        this.group = group;
        const total = group.members.length;

        this.label.text = group.name;
        this._kindIcon.icon_name = KIND_ICON[group.kind] ?? 'folder-symbolic';
        this._arrow.icon_name = collapsed ? 'pan-end-symbolic' : 'pan-down-symbolic';
        this.accessible_name = group.kind === 'pod'
            ? _('Pod %s, %d of %d running').format(group.name, group.running, total)
            : _('Compose project %s, %d of %d running').format(group.name, group.running, total);

        this.label.opacity = group.running > 0 ? 255 : OPACITY_STOPPED;

        this._syncBusy();
    }

    /** While a group action runs: "starting…"/"stopping…" instead of the buttons. */
    setBusy(verb) {
        if (this.destroyed)
            return;
        this._busy = verb;
        this._syncBusy();
    }

    _syncBusy() {
        const group = this.group;
        const total = group.members.length;
        if (this._busy) {
            this._countLabel.text = this._busy === 'start' ? _('starting…') : _('stopping…');
            this._startButton.visible = false;
            this._stopButton.visible = false;
        } else {
            this._countLabel.text = `${group.running}/${total}`;
            this._startButton.visible = group.running < total;
            this._stopButton.visible = group.running > 0;
        }
    }

    /** @param {string|null} summary e.g. "3,2 % · 45 Mo", or null to hide */
    setStatsText(summary) {
        if (this.destroyed)
            return;
        this._statsLabel.visible = summary !== null;
        if (summary !== null)
            this._statsLabel.text = summary;
    }
});
