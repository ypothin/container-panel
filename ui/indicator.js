// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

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
import {groupContainers} from '../model/grouping.js';
import {startGroup, stopGroup} from '../model/groupRunner.js';
import {ContainerItem, statsSummary} from './containerItem.js';
import {GroupItem} from './groupItem.js';
import {Notifier} from './notifier.js';
import {ResourcesSection} from './resourcesMenu.js';
import {RemoveContainerDialog} from './removeDialog.js';
import {OPACITY_SECONDARY} from './style.js';

const ENGINE_NAME = {podman: 'Podman', docker: 'Docker'};

function isCancelled(e) {
    return e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}


export const ContainerIndicator = GObject.registerClass(
class ContainerIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.0, 'Container Panel');

        this._extension = extension;
        this._settings = extension.getSettings();
        this._cancellable = new Gio.Cancellable();
        this._sections = new Map();  // engine id -> {section, header, status, items}
        this._groupsBusy = new Map(); // group key -> 'start'|'stop' in progress
        const bundled = name => new Gio.FileIcon({
            file: extension.dir.resolve_relative_path(`icons/container-panel-${name}-symbolic.svg`),
        });
        this._statusIcons = {dot: bundled('dot'), ring: bundled('ring')};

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
        this._resourcesPlace = this.menu.numMenuItems; // the section goes here once the store exists
        this.menu.addAction(_('Preferences'), () => this._extension.openPreferences(),
            'preferences-system-symbolic');

        // Store
        this._store = new ContainerStore(this._settings.get_string('engine'));
        this._store.connectObject(
            'changed', () => this._sync(),
            'alert', (_store, alert) => this._onAlert(alert),
            this);
        this._resources = new ResourcesSection({
            store: this._store,
            cancellable: this._cancellable,
            onError: (e, context) => this._showError(e, context),
        });
        this.menu.addMenuItem(this._resources, this._resourcesPlace);
        this._notifier = new Notifier({
            iconFile: extension.dir.resolve_relative_path('icons/container-panel-cargo-vertical-symbolic.svg'),
            onLogs: alert => this._withClient(alert, client =>
                this._openTerminal(client, ['logs', '--tail', '200', '-f', alert.id])),
            onRestart: alert => this._withClient(alert, client => {
                client.action(alert.id, 'restart', this._cancellable)
                    .catch(e => this._showError(e, alert.name));
            }),
        });
        this._settings.connectObject(
            'changed::engine', () => this._store.reset(this._settings.get_string('engine')),
            'changed::show-stopped', () => this._sync(),
            'changed::panel-icon', () => this._syncPanelIcon(),
            'changed::collapsed-groups', () => this._sync(),
            this);
        // Stats cost requests: poll only while the menu is open.
        this._stats = new StatsPoller();
        this._stats.connectObject('updated', () => this._applyStats(), this);
        this.menu.connectObject('open-state-changed', (_menu, open) => {
            if (open) {
                this._store.refresh();
                this._resources.reload();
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
            // items: row key -> ContainerItem (key = container id) or GroupItem (key = "g:" + group key)
            s = {section: new PopupMenu.PopupMenuSection(), items: new Map()};
            s.header = new PopupMenu.PopupSeparatorMenuItem(ENGINE_NAME[engine.engine] ?? engine.engine);
            s.status = new PopupMenu.PopupMenuItem('', {reactive: false});
            s.status.label.add_style_class_name('container-panel-status');
            s.status.label.opacity = OPACITY_SECONDARY;
            s.section.addMenuItem(s.header);
            s.section.addMenuItem(s.status);
            this._enginesSection.addMenuItem(s.section);
            this._sections.set(engine.id, s);
        }
        s.header.visible = showHeader;

        const shown = engine.containers
            .filter(c => showStopped || c.state === 'running' || c.state === 'paused');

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

        // Rows, in menu order: each group header then its members, then the rest.
        const collapsed = new Set(this._settings.get_strv('collapsed-groups'));
        const {groups, singles} = groupContainers(shown);
        const rows = [];
        for (const group of groups) {
            const isCollapsed = collapsed.has(group.key);
            rows.push({key: `g:${group.key}`, group, collapsed: isCollapsed});
            if (!isCollapsed)
                group.members.forEach(c => rows.push({key: c.id, container: c, grouped: true}));
        }
        singles.forEach(c => rows.push({key: c.id, container: c, grouped: false}));

        // Reconcile: drop rows that are gone, create new ones, update and reorder all.
        const keep = new Set(rows.map(r => r.key));
        for (const [key, item] of s.items) {
            if (!keep.has(key)) {
                item.destroy();
                s.items.delete(key);
            }
        }
        rows.forEach((row, i) => {
            let item = s.items.get(row.key);
            if (!item) {
                item = row.group ? this._newGroupItem(engine) : this._newContainerItem(engine);
                s.section.addMenuItem(item);
                s.items.set(row.key, item);
            }
            if (row.group) {
                item.update(row.group, row.collapsed);
                item.setBusy(this._groupsBusy.get(row.group.key) ?? null);
                item.setStatsText(this._groupStats(row.group));
            } else {
                item.update(row.container);
                item.setGrouped(row.grouped);
                item.setStats(this._stats.get(row.container.id));
            }
            s.section.moveMenuItem(item, i + 2); // after header + status
        });
    }

    _newContainerItem(engine) {
        return new ContainerItem({
            onAction: (it, verb) => this._runAction(engine.client, it, verb),
            onTerminal: (cont, args) => this._openTerminal(engine.client, args),
            icons: this._statusIcons,
        });
    }

    _newGroupItem(engine) {
        return new GroupItem({
            onToggle: group => this._toggleGroup(group),
            onGroupAction: (group, verb) => this._runGroupAction(engine, group, verb),
        });
    }

    _toggleGroup(group) {
        const collapsed = new Set(this._settings.get_strv('collapsed-groups'));
        if (collapsed.has(group.key))
            collapsed.delete(group.key);
        else
            collapsed.add(group.key);
        this._settings.set_strv('collapsed-groups', [...collapsed]); // triggers _sync()
    }

    /** Sum of the members' stats, or null when none is known (menu closed). */
    _groupStats(group) {
        const known = group.members.map(c => this._stats.get(c.id)).filter(Boolean);
        if (known.length === 0)
            return null;
        const sum = key => {
            const values = known.map(st => st[key]).filter(v => v !== null);
            return values.length ? values.reduce((a, b) => a + b, 0) : null;
        };
        return statsSummary({cpu: sum('cpu'), mem: sum('mem')});
    }

    _statsTargets() {
        return this._store.engines.map(e => ({
            client: e.client,
            ids: e.containers.filter(c => c.state === 'running').map(c => c.id),
        }));
    }

    _applyStats() {
        for (const s of this._sections.values()) {
            for (const item of s.items.values()) {
                if (item instanceof GroupItem)
                    item.setStatsText(this._groupStats(item.group));
                else
                    item.setStats(this._stats.get(item.container.id));
            }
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
        if (verb === 'remove') {
            this._confirmRemove(client, item);
            return;
        }
        // The API call returns once the action is done (stop may wait for the
        // stop timeout). No manual refresh: the resulting event updates the store.
        const {id, name} = item.container;
        if (verb === 'stop' || verb === 'restart' || verb === 'kill')
            this._store.noteIntent(id); // the coming "die" is not a crash
        item.setBusy(verb);
        client.action(id, verb, this._cancellable)
            .catch(e => this._showError(e, name))
            .finally(() => item.clearBusy());
    }

    _confirmRemove(client, item) {
        const container = item.container;
        this._removeDialog?.close();
        const dialog = new RemoveContainerDialog(container, ({volumes}) => {
            item.setBusy('remove');
            // Success: the "remove" event drops the row from the store.
            client.remove(container.id, {volumes}, this._cancellable)
                .catch(e => {
                    item.clearBusy();
                    this._showError(this._describeRemoveError(e), container.name);
                });
        });
        dialog.connect('destroy', () => {
            if (this._removeDialog === dialog)
                this._removeDialog = null;
        });
        this._removeDialog = dialog;
        dialog.open();
    }

    /** Podman names dependants by id only; give their names instead. */
    _describeRemoveError(e) {
        const m = /has dependent containers which must be removed before it: ([0-9a-f,\s]+)/.exec(e.message ?? '');
        if (!m)
            return e;
        const all = this._store.engines.flatMap(en => en.containers);
        const names = m[1].split(/[,\s]+/).filter(Boolean)
            .map(id => all.find(c => c.id === id)?.name ?? id.slice(0, 12));
        return new Error(_('Needed by %s: remove it first.').format(names.join(', ')));
    }

    /**
     * Starts or stops a whole group in dependency order (model/groupRunner.js):
     * compose depends_on labels and Podman --requires are followed, start
     * waits for each dependency's condition, stop goes dependants first.
     */
    _runGroupAction(engine, group, verb) {
        // Look items up when progress arrives: rows can be rebuilt meanwhile.
        const section = () => this._sections.get(engine.id);
        const itemOf = id => section()?.items.get(id) ?? null;
        const groupItem = () => itemOf(`g:${group.key}`);
        if (this._groupsBusy.has(group.key))
            return;
        this._groupsBusy.set(group.key, verb);
        groupItem()?.setBusy(verb);

        const onProgress = (c, phase, extra = {}) => {
            const item = itemOf(c.id);
            if (!item)
                return; // folded
            if (phase === 'waiting')
                item.setBusy('waiting', extra.dependency.displayName ?? extra.dependency.name);
            else if (phase === 'starting' || phase === 'stopping')
                item.setBusy(phase);
            else
                item.clearBusy();
        };

        if (verb === 'stop')
            group.members.forEach(c => this._store.noteIntent(c.id));
        const run = verb === 'start' ? startGroup : stopGroup;
        run(engine.client, group.members, {cancellable: this._cancellable, onProgress})
            .then(failed => {
                if (failed.size === 0)
                    return;
                const byId = new Map(group.members.map(c => [c.id, c]));
                const lines = [...failed].map(([id, e]) =>
                    `${byId.get(id)?.displayName ?? id}: ${this._describeGroupError(e)}`);
                this._showError(new Error(lines.join('\n')), group.name);
            })
            .catch(e => this._showError(e, group.name))
            .finally(() => {
                this._groupsBusy.delete(group.key);
                groupItem()?.setBusy(null);
                group.members.forEach(c => itemOf(c.id)?.clearBusy());
            });
    }

    _describeGroupError(e) {
        switch (e.reason) {
        case 'dependency-failed':
            return _('not started, %s failed').format(e.dependency);
        case 'unhealthy':
            return _('not started, %s stayed unhealthy').format(e.dependency);
        case 'exit-code':
            return _('not started, %s exited with code %d').format(e.dependency, e.exitCode);
        case 'not-running':
            return _('not started, %s stopped').format(e.dependency);
        case 'timeout':
            return _('not started, timed out waiting for %s').format(e.dependency);
        case 'action':
            return e.cause?.message ?? e.message;
        default:
            return e.message;
        }
    }

    _onAlert(alert) {
        const key = alert.kind === 'unhealthy' ? 'notify-unhealthy' : 'notify-crash';
        if (this._settings.get_boolean(key))
            this._notifier.show(alert);
    }

    _withClient(alert, fn) {
        const engine = this._store?.engines.find(e => e.id === alert.engineId);
        if (engine)
            fn(engine.client);
        else
            this._showError(new Error(_('The container engine is no longer reachable.')), alert.name);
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
        // First: super.destroy() closes an open menu, and the close handler
        // must not run on the half-destroyed indicator.
        this.menu.disconnectObject(this);
        this._removeDialog?.destroy(); // not part of the menu
        this._cancellable.cancel();
        this._settings.disconnectObject(this);
        this._stats.disconnectObject(this);
        this._stats.destroy();
        this._notifier.destroy();
        this._notifier = null;
        this._resources = null; // destroyed with the menu
        this._stats = null;
        this._store.disconnectObject(this);
        this._store.destroy();
        this._store = null;
        this._sections.clear();
        this._settings = null;
        super.destroy(); // destroys the menu and every item
    }
});
