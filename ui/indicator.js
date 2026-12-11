// Top bar button + menu, kept in sync with ContainerStore.
// The menu is reconciled (items keyed by container id), never rebuilt,
// so it can stay open while containers change.

import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Clutter from 'gi://Clutter';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {podmanInstalled, activatePodmanSocket} from '../backend/detect.js';
import {ContainerStore} from '../model/store.js';
import {StatsPoller} from '../model/stats.js';
import {ContainerItem} from './containerItem.js';

const ENGINE_NAME = {podman: 'Podman', docker: 'Docker'};

function isCancelled(e) {
    return e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

function byStateThenName(a, b) {
    const rank = c => (c.state === 'running' ? 0 : c.state === 'paused' ? 1 : 2);
    return rank(a) - rank(b) || a.name.localeCompare(b.name);
}

export const ContainerIndicator = GObject.registerClass(
class ContainerIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.0, 'Container Panel');

        this._extension = extension;
        this._settings = extension.getSettings();
        this._cancellable = new Gio.Cancellable();
        this._sections = new Map();  // engine id -> {section, header, status, items}

        // Panel button
        const box = new St.BoxLayout({style_class: 'panel-status-menu-box'});
        this._panelIcon = new St.Icon({style_class: 'system-status-icon'});
        box.add_child(this._panelIcon);
        this._syncPanelIcon();
        this._countLabel = new St.Label({
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'container-panel-count',
        });
        box.add_child(this._countLabel);
        this.add_child(box);

        // Menu skeleton: [engines][empty state] — separator — [footer]
        this._enginesSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._enginesSection);
        this._emptySection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._emptySection);
        this._buildEmptyState();

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction(_('Preferences'), () => this._extension.openPreferences(),
            'preferences-system-symbolic');

        // Store
        this._store = new ContainerStore(this._settings.get_string('engine'));
        this._store.connectObject('changed', () => this._sync(), this);
        this._settings.connectObject(
            'changed::engine', () => this._store.reset(this._settings.get_string('engine')),
            'changed::show-stopped', () => this._sync(),
            'changed::panel-icon', () => this._syncPanelIcon(),
            this);
        // Stats cost requests: poll only while the menu is open.
        this._stats = new StatsPoller();
        this._stats.connectObject('updated', () => this._applyStats(), this);
        this.menu.connectObject('open-state-changed', (_menu, open) => {
            if (open) {
                this._store.refresh();
                this._stats.start(() => this._statsTargets());
            } else {
                this._stats.stop();
                this._applyStats();
            }
        }, this);

        this._sync();
        this._store.start();
    }

    // ---- sync -------------------------------------------------------------

    _syncPanelIcon() {
        const name = this._settings.get_string('panel-icon');
        // Bundled icons keep the -symbolic suffix so St recolours them like theme icons.
        const file = this._extension.dir.resolve_relative_path(
            `icons/container-panel-${name}-symbolic.svg`);
        if (name !== 'theme' && file.query_exists(null))
            this._panelIcon.gicon = new Gio.FileIcon({file});
        else
            this._panelIcon.icon_name = 'package-x-generic-symbolic';
    }

    _sync() {
        const engines = this._store.engines;
        const running = this._store.runningCount;
        this._countLabel.text = running > 0 ? String(running) : '';
        this._countLabel.visible = running > 0;

        this._emptySection.actor.visible = this._store.ready && engines.length === 0;

        // Drop sections of engines that are gone.
        const ids = new Set(engines.map(e => e.id));
        for (const [id, s] of this._sections) {
            if (!ids.has(id)) {
                s.section.destroy();
                this._sections.delete(id);
            }
        }

        const showStopped = this._settings.get_boolean('show-stopped');
        for (const engine of engines)
            this._syncEngine(engine, engines.length > 1, showStopped);
    }

    _syncEngine(engine, showHeader, showStopped) {
        let s = this._sections.get(engine.id);
        if (!s) {
            s = {section: new PopupMenu.PopupMenuSection(), items: new Map()};
            s.header = new PopupMenu.PopupSeparatorMenuItem(ENGINE_NAME[engine.engine] ?? engine.engine);
            s.status = new PopupMenu.PopupMenuItem('', {reactive: false});
            s.status.label.add_style_class_name('container-panel-status');
            s.section.addMenuItem(s.header);
            s.section.addMenuItem(s.status);
            this._enginesSection.addMenuItem(s.section);
            this._sections.set(engine.id, s);
        }
        s.header.visible = showHeader;

        const shown = engine.containers
            .filter(c => showStopped || c.state === 'running' || c.state === 'paused')
            .sort(byStateThenName);

        // Status line: error > loading > empty.
        let status = null;
        if (engine.error)
            status = engine.loaded
                ? _('Disconnected, reconnecting… (%s)').format(engine.error.message)
                : _('Error: %s').format(engine.error.message);
        else if (!engine.loaded)
            status = _('Loading…');
        else if (shown.length === 0)
            status = engine.containers.length ? _('No running containers') : _('No containers');
        s.status.visible = status !== null;
        if (status)
            s.status.label.text = status;

        // Reconcile items.
        const keep = new Set(shown.map(c => c.id));
        for (const [id, item] of s.items) {
            if (!keep.has(id)) {
                item.destroy();
                s.items.delete(id);
            }
        }
        shown.forEach((c, i) => {
            let item = s.items.get(c.id);
            if (!item) {
                item = new ContainerItem({
                    onAction: (it, verb) => this._runAction(engine.client, it, verb),
                    onTerminal: (cont, args) => this._openTerminal(engine.client, args),
                });
                s.section.addMenuItem(item);
                s.items.set(c.id, item);
            }
            item.update(c);
            item.setStats(this._stats.get(c.id));
            s.section.moveMenuItem(item, i + 2); // after header + status
        });
    }

    _statsTargets() {
        return this._store.engines.map(e => ({
            client: e.client,
            ids: e.containers.filter(c => c.state === 'running').map(c => c.id),
        }));
    }

    _applyStats() {
        for (const s of this._sections.values()) {
            for (const [id, item] of s.items)
                item.setStats(this._stats.get(id));
        }
    }

    _buildEmptyState() {
        const info = new PopupMenu.PopupMenuItem(_('No container engine reachable'), {reactive: false});
        this._emptySection.addMenuItem(info);
        if (podmanInstalled()) {
            this._emptySection.addAction(_('Enable Podman socket'), () => {
                activatePodmanSocket(this._cancellable)
                    .then(() => this._store.refresh())
                    .catch(e => this._showError(e));
            }, 'system-run-symbolic');
        }
    }

    // ---- actions ----------------------------------------------------------

    _runAction(client, item, verb) {
        // The API call returns once the action is done (stop may wait for the
        // stop timeout). No manual refresh: the resulting event updates the store.
        const {id, name} = item.container;
        item.setBusy(verb);
        client.action(id, verb, this._cancellable)
            .catch(e => this._showError(e, name))
            .finally(() => item.clearBusy());
    }

    _openTerminal(client, args) {
        // The CLI targets the same socket the menu talks to.
        const cli = client.engine === 'podman'
            ? ['podman', '--url', `unix://${client.socketPath}`]
            : ['docker', '-H', `unix://${client.socketPath}`];
        try {
            const [, terminal] = GLib.shell_parse_argv(
                this._settings.get_string('terminal') || 'ptyxis');
            Gio.Subprocess.new([...terminal, '--', ...cli, ...args], Gio.SubprocessFlags.NONE);
        } catch (e) {
            this._showError(e);
        }
    }

    _showError(e, context = null) {
        if (isCancelled(e))
            return;
        const message = context ? `${context}: ${e.message}` : e.message;
        console.error(`[container-panel] ${message}`);
        Main.notifyError('Container Panel', message);
    }

    // ---- cleanup ----------------------------------------------------------

    destroy() {
        this._cancellable.cancel();
        this._settings.disconnectObject(this);
        this._stats.disconnectObject(this);
        this._stats.destroy();
        this._stats = null;
        this._store.disconnectObject(this);
        this._store.destroy();
        this._store = null;
        this._sections.clear();
        this._settings = null;
        super.destroy(); // destroys the menu and every item
    }
});
