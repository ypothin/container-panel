// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences, gettext as _} from
    'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const ENGINES = ['auto', 'podman', 'docker'];
// Keep in sync with icons/container-panel-NAME-symbolic.svg (dot and ring are status icons, not panel icons).
const PANEL_ICONS = ['cargo-vertical', 'cargo', 'stack', 'cube', 'layers', 'crane', 'theme'];

export default class ContainerPanelPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings; // keep alive with the window

        const page = new Adw.PreferencesPage({
            title: _('General'),
            icon_name: 'preferences-system-symbolic',
        });
        window.add(page);

        // Engine
        const engineGroup = new Adw.PreferencesGroup({title: _('Engine')});
        page.add(engineGroup);

        const engineRow = new Adw.ComboRow({
            title: _('Container engine'),
            subtitle: _('Auto shows every engine found'),
            model: Gtk.StringList.new([_('Auto'), 'Podman', 'Docker']),
        });
        engineRow.selected = Math.max(0, ENGINES.indexOf(settings.get_string('engine')));
        engineRow.connect('notify::selected', () => {
            settings.set_string('engine', ENGINES[engineRow.selected]);
        });
        engineGroup.add(engineRow);

        // Display
        const displayGroup = new Adw.PreferencesGroup({title: _('Display')});
        page.add(displayGroup);

        const iconRow = new Adw.ComboRow({
            title: _('Top bar icon'),
            subtitle: _('Changes apply immediately'),
            model: Gtk.StringList.new([
                _('Shipping container, vertical'),
                _('Shipping container'), _('Stacked containers'), _('Cube'),
                _('Layers'), _('Crane hook'), _('Icon theme (package)'),
            ]),
        });
        iconRow.selected = Math.max(0, PANEL_ICONS.indexOf(settings.get_string('panel-icon')));
        iconRow.connect('notify::selected', () => {
            settings.set_string('panel-icon', PANEL_ICONS[iconRow.selected]);
        });
        displayGroup.add(iconRow);

        const stoppedRow = new Adw.SwitchRow({title: _('Show stopped containers')});
        settings.bind('show-stopped', stoppedRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        displayGroup.add(stoppedRow);

        // Notifications
        const notifyGroup = new Adw.PreferencesGroup({title: _('Notifications')});
        page.add(notifyGroup);

        const crashRow = new Adw.SwitchRow({
            title: _('Container stopped unexpectedly'),
            subtitle: _('Crash (exit code other than 0) or out of memory. Stops you ask for are not reported.'),
        });
        settings.bind('notify-crash', crashRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        notifyGroup.add(crashRow);

        const unhealthyRow = new Adw.SwitchRow({
            title: _('Container became unhealthy'),
            subtitle: _('Its health check keeps failing for 20 seconds'),
        });
        settings.bind('notify-unhealthy', unhealthyRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        notifyGroup.add(unhealthyRow);

        // Terminal
        const termGroup = new Adw.PreferencesGroup({
            title: _('Terminal'),
            // Adwaita reads descriptions as markup: escape the <terminal> placeholders.
            description: GLib.markup_escape_text(
                _('Used for "Open shell" and "Follow logs". Called as: <terminal> -- <command>'), -1),
        });
        page.add(termGroup);

        const termRow = new Adw.EntryRow({title: _('Terminal command')});
        settings.bind('terminal', termRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        termGroup.add(termRow);
    }
}
