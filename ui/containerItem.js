// One container in the menu. Updated in place by update(), so an open
// submenu survives live refreshes.

import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import St from 'gi://St';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

const STATE_ICON = {
    running: 'media-playback-start-symbolic',
    paused: 'media-playback-pause-symbolic',
    exited: 'media-playback-stop-symbolic',
    stopped: 'media-playback-stop-symbolic',
    created: 'document-new-symbolic',
};

const BUSY_TEXT = {
    start: () => _('starting…'),
    stop: () => _('stopping…'),
    restart: () => _('restarting…'),
    pause: () => _('pausing…'),
    unpause: () => _('resuming…'),
    kill: () => _('killing…'),
};

function iconFor(c) {
    if (c.state === 'running' && c.health === 'unhealthy')
        return 'dialog-warning-symbolic';
    return STATE_ICON[c.state] ?? 'dialog-question-symbolic';
}

function infoText(c) {
    const lines = [c.image, c.status];
    if (c.health)
        lines.push(_('Health: %s').format(c.health));
    if (c.composeProject)
        lines.push(_('Compose: %s').format(c.composeProject));
    lines.push(c.shortId);
    return lines.join('\n');
}

export const ContainerItem = GObject.registerClass(
class ContainerItem extends PopupMenu.PopupSubMenuMenuItem {
    /**
     * @param {object} handlers
     * @param {(item: ContainerItem, verb: string) => void} handlers.onAction
     * @param {(c: object, args: string[]) => void} handlers.onTerminal
     */
    _init(handlers) {
        super._init('', true);
        this._handlers = handlers;
        this._layout = null;   // what the submenu was built for
        this._info = null;
        this._busy = null;     // verb in progress, e.g. 'stop'
        this.destroyed = false;
        this.connect('destroy', () => {
            this.destroyed = true;
        });
    }

    /** Shows "name — stopping…" until clearBusy(); stop can take 10 s. */
    setBusy(verb) {
        this._busy = verb;
        this.add_style_class_name('container-panel-busy');
        this._syncLabel();
    }

    clearBusy() {
        if (this.destroyed)
            return;
        this._busy = null;
        this.remove_style_class_name('container-panel-busy');
        this._syncLabel();
    }

    _syncLabel() {
        const busy = this._busy ? BUSY_TEXT[this._busy]?.() : null;
        this.label.text = busy ? `${this.container.name} — ${busy}` : this.container.name;
    }

    update(c) {
        this.container = c;
        this._syncLabel();
        this.icon.icon_name = iconFor(c);

        if (c.state === 'running')
            this.remove_style_class_name('container-panel-stopped');
        else
            this.add_style_class_name('container-panel-stopped');
        if (c.health === 'unhealthy')
            this.add_style_class_name('container-panel-unhealthy');
        else
            this.remove_style_class_name('container-panel-unhealthy');

        // Rebuild actions only when they would differ; otherwise just update text.
        const layout = JSON.stringify([c.state, c.ports]);
        if (layout !== this._layout) {
            this._layout = layout;
            this._rebuild(c);
        } else {
            this._info.label.text = infoText(c);
        }
    }

    _rebuild(c) {
        const sub = this.menu;
        sub.removeAll();

        this._info = new PopupMenu.PopupMenuItem(infoText(c), {reactive: false});
        this._info.label.add_style_class_name('container-panel-info');
        sub.addMenuItem(this._info);

        for (const p of c.ports) {
            const host = p.ip === '0.0.0.0' || p.ip === '::' ? 'localhost' : p.ip;
            const url = `http://${host}:${p.host}`;
            sub.addAction(`${p.host} → ${p.container}/${p.proto}`, () => {
                Gio.AppInfo.launch_default_for_uri_async(url, null, null, null);
            }, 'web-browser-symbolic');
        }
        if (c.ports.length)
            sub.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        // Handlers read this.container at click time, so text-only updates stay correct.
        const act = (verb, label, icon) =>
            sub.addAction(label, () => this._handlers.onAction(this, verb), icon);

        if (c.state === 'running') {
            sub.addAction(_('Open shell'), () => this._handlers.onTerminal(this.container,
                ['exec', '-it', this.container.id, 'sh', '-c',
                    'command -v bash >/dev/null && exec bash || exec sh']),
            'utilities-terminal-symbolic');
            act('stop', _('Stop'), 'media-playback-stop-symbolic');
            act('restart', _('Restart'), 'view-refresh-symbolic');
            act('pause', _('Pause'), 'media-playback-pause-symbolic');
        } else if (c.state === 'paused') {
            act('unpause', _('Resume'), 'media-playback-start-symbolic');
            act('stop', _('Stop'), 'media-playback-stop-symbolic');
        } else {
            act('start', _('Start'), 'media-playback-start-symbolic');
        }

        sub.addAction(_('Follow logs'), () => this._handlers.onTerminal(this.container,
            ['logs', '-f', '--tail', '200', this.container.id]), 'text-x-generic-symbolic');
        sub.addAction(_('Copy ID'), () => {
            St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, this.container.id);
        }, 'edit-copy-symbolic');
    }
});
