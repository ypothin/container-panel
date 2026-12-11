// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// "Images" and "Volumes" submenus: size, which containers use each one, and
// removal of the unused ones (two clicks: the button asks before removing).
//
// Loaded when the menu opens (three requests per engine, a few ms on a local
// socket), not kept live: images and volumes change rarely.

import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {gettext as _, pgettext} from 'resource:///org/gnome/shell/extensions/extension.js';

import {summarize} from '../backend/client.js';
import {imageRows, volumeRows, totalSize} from '../model/resources.js';
import {OPACITY_SECONDARY} from './style.js';

const CONFIRM_S = 4; // how long the "Remove?" button waits for the second click

// The context lets languages agree "unused" with image or volume.
function usersText(row, kind) {
    const names = row.users.map(c => c.name);
    const shown = names.slice(0, 2).join(', ');
    if (kind === 'image') {
        if (!row.inUse)
            return pgettext('image', 'unused');
        return names.length > 2
            ? pgettext('image', 'used by %s and %d more').format(shown, names.length - 2)
            : pgettext('image', 'used by %s').format(shown);
    }
    if (!row.inUse)
        return pgettext('volume', 'unused');
    return names.length > 2
        ? pgettext('volume', 'used by %s and %d more').format(shown, names.length - 2)
        : pgettext('volume', 'used by %s').format(shown);
}

const ResourceItem = GObject.registerClass(
class ResourceItem extends PopupMenu.PopupBaseMenuItem {
    /**
     * @param {{title: string, detail: string, removable: boolean,
     *   onRemove: () => Promise<void>}} params
     */
    _init({title, detail, removable, onRemove}) {
        super._init({style_class: 'container-panel-resource'});

        const box = new St.BoxLayout({x_expand: true});
        // GNOME 48 replaced `vertical` with `orientation`; support both.
        if ('orientation' in box)
            box.orientation = Clutter.Orientation.VERTICAL;
        else
            box.vertical = true;
        this.label = new St.Label({text: title});
        this.label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        box.add_child(this.label);
        this._detail = new St.Label({text: detail, style_class: 'container-panel-info'});
        this._detail.opacity = OPACITY_SECONDARY;
        box.add_child(this._detail);
        this.add_child(box);
        this.label_actor = this.label;
        this.accessible_name = `${title}, ${detail}`;

        if (!removable)
            return;
        this._onRemove = onRemove;
        this._button = new St.Button({
            style_class: 'container-panel-group-button',
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._button.connect('clicked', () => this._onButton());
        this.add_child(this._button);
        this._setArmed(false);
        this.connect('destroy', () => {
            this._clearTimer();
            this._button = null;
        });
    }

    /** Clicking the row itself does nothing (and keeps the menu open). */
    activate(_event) {}

    _setArmed(armed) {
        this._armed = armed;
        this._clearTimer();
        if (armed) {
            this._button.child = null;
            this._button.label = _('Remove?');
            this._button.add_style_class_name('container-panel-remove-armed');
            this._button.accessible_name = _('Confirm removal');
            this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, CONFIRM_S, () => {
                this._timer = 0;
                this._setArmed(false);
                return GLib.SOURCE_REMOVE;
            });
        } else {
            this._button.child = new St.Icon({icon_name: 'user-trash-symbolic', style_class: 'popup-menu-icon'});
            this._button.remove_style_class_name('container-panel-remove-armed');
            this._button.accessible_name = _('Remove');
        }
    }

    _clearTimer() {
        if (this._timer) {
            GLib.source_remove(this._timer);
            this._timer = 0;
        }
    }

    _onButton() {
        if (!this._armed) {
            this._setArmed(true);
            return;
        }
        this._clearTimer();
        this._button.reactive = false;
        this._button.child = null;
        this._button.label = _('removing…');
        this._onRemove().finally(() => {
            // On success the list is reloaded and this row destroyed.
            if (this._button) {
                this._button.reactive = true;
                this._setArmed(false);
            }
        });
    }
});

const ResourceSubMenu = GObject.registerClass(
class ResourceSubMenu extends PopupMenu.PopupSubMenuMenuItem {
    _init(title, iconName) {
        super._init(title, true);
        this.icon.icon_name = iconName;
        this._summary = new St.Label({
            style_class: 'container-panel-stats',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._summary.opacity = OPACITY_SECONDARY;
        this.insert_child_below(this._summary, this._triangleBin);
    }

    setSummary(text) {
        this._summary.text = text;
    }
});

// PopupMenuSection is a plain JS class, not a GObject.
export class ResourcesSection extends PopupMenu.PopupMenuSection {
    /**
     * @param {{store: object, cancellable: object,
     *   onError: (e: Error, context: string) => void}} params
     */
    constructor({store, cancellable, onError}) {
        super();
        this._store = store;
        this._cancellable = cancellable;
        this._onError = onError;
        this._generation = 0;

        this._images = new ResourceSubMenu(_('Images'), 'media-optical-symbolic');
        this._volumes = new ResourceSubMenu(_('Volumes'), 'drive-harddisk-symbolic');
        this.addMenuItem(this._images);
        this.addMenuItem(this._volumes);
        this.actor.visible = false;
    }

    /** Reloads both lists from every engine. Called when the menu opens. */
    async reload() {
        const engines = this._store.engines.filter(e => e.loaded && !e.error);
        this.actor.visible = engines.length > 0;
        if (engines.length === 0)
            return;
        const generation = ++this._generation;
        const results = await Promise.all(engines.map(engine => this._load(engine)));
        if (generation !== this._generation || !this._images)
            return; // a newer reload started, or destroyed meanwhile
        try {
            this._fill(results.filter(r => r !== null), engines.length > 1);
        } catch (e) {
            this._onError(e, _('Images and volumes'));
        }
    }

    async _load(engine) {
        const {client} = engine;
        try {
            // Own container list: the store hides pod infra containers, which do use images.
            const [list, images, volumes, usage] = await Promise.all([
                client.listContainers({all: true}, this._cancellable),
                client.listImages(this._cancellable),
                client.listVolumes(this._cancellable),
                client.volumeUsage(this._cancellable).catch(() => new Map()), // sizes are optional
            ]);
            const containers = list.map(c => summarize(c));
            return {engine, images: imageRows(images, containers), volumes: volumeRows(volumes, usage, containers)};
        } catch (e) {
            this._onError(e, _('Images and volumes'));
            return null;
        }
    }

    _fill(results, showEngine) {
        const prefix = engine => (showEngine ? `${engine.engine === 'docker' ? 'Docker' : 'Podman'} · ` : '');
        const images = results.flatMap(r => r.images.map(row => ({row, engine: r.engine})));
        const volumes = results.flatMap(r => r.volumes.map(row => ({row, engine: r.engine})));

        this._images.setSummary(this._summaryText(images.map(i => i.row)));
        this._images.menu.removeAll();
        for (const {row, engine} of images) {
            this._images.menu.addMenuItem(new ResourceItem({
                title: row.name,
                detail: `${prefix(engine)}${GLib.format_size(row.size)} · ${usersText(row, 'image')}`,
                removable: !row.inUse,
                // A tag untags (and removes once untagged); a dangling image goes by id.
                onRemove: () => this._remove(row.name,
                    () => engine.client.removeImage(row.dangling ? row.id : row.name, this._cancellable)),
            }));
        }
        this._addEmpty(this._images, images.length === 0, _('No images'));

        this._volumes.setSummary(this._summaryText(volumes.map(v => v.row)));
        this._volumes.menu.removeAll();
        for (const {row, engine} of volumes) {
            const parts = [prefix(engine) + (row.size === null ? '' : GLib.format_size(row.size)), usersText(row, 'volume')];
            if (row.anonymous)
                parts.unshift(pgettext('volume', 'anonymous'));
            this._volumes.menu.addMenuItem(new ResourceItem({
                title: row.displayName,
                detail: parts.filter(Boolean).join(' · '),
                removable: !row.inUse,
                onRemove: () => this._remove(row.displayName,
                    () => engine.client.removeVolume(row.name, this._cancellable)),
            }));
        }
        this._addEmpty(this._volumes, volumes.length === 0, _('No volumes'));
    }

    _summaryText(rows) {
        if (rows.length === 0)
            return '0';
        return `${rows.length} · ${GLib.format_size(totalSize(rows))}`;
    }

    _addEmpty(sub, empty, text) {
        if (!empty)
            return;
        const item = new PopupMenu.PopupMenuItem(text, {reactive: false});
        item.label.opacity = OPACITY_SECONDARY;
        sub.menu.addMenuItem(item);
    }

    async _remove(name, call) {
        try {
            await call();
            await this.reload();
        } catch (e) {
            this._onError(e, name);
        }
    }

    destroy() {
        this._images = null;
        this._volumes = null;
        super.destroy();
    }
}
