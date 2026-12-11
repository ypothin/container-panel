// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Dev-only harness, loaded by tests/run-headless.sh next to container-panel.
// Drives the real menu and logs "[harness] ..." lines that the script checks.

import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const UUID = 'container-panel@ypothin.github.io';
const log = m => console.log(`[harness] ${m}`);

// Disabling container-panel makes the Shell disable and re-enable every
// extension loaded after it (this one). So the scenario runs once per Shell
// process and its timers live at module level, surviving that rebase.
// disableExtension()/enableExtension() only flip a setting; the real work
// happens asynchronously, hence the checks one step later.
let started = false;

function indicator() {
    return Main.panel.statusArea[UUID] ?? null;
}

function items(menu) {
    return menu._getMenuItems();
}

function describe(menu, depth = 0) {
    const out = [];
    for (const it of items(menu)) {
        if (!it.visible && !it.actor?.visible)
            continue;
        if (it.box && !it.label) {          // section
            out.push(...describe(it, depth));
            continue;
        }
        let text = it.label?.text?.replace(/\n/g, ' | ') ?? `<${it.constructor.name}>`;
        if (it._countLabel)
            text = `[group ${it.group?.kind}] ${text} ${it._countLabel.text}`;
        if (it._summary)
            text += ` (${it._summary.text})`;
        if (it._detail)
            text += ` — ${it._detail.text}`;
        if (it._button)
            text += ` [button: ${it._button.label ?? 'trash'}]`;
        const stats = it._statsLabel?.visible ? ` {${it._statsLabel.text}}` : '';
        const icon = it.dotState ?? it.icon?.icon_name;
        out.push(`${'  '.repeat(depth)}- ${text}${icon ? ` [${icon}]` : ''}${stats}`);
        if (it.menu && it.menu !== menu && it.menu.isOpen)
            out.push(...describe(it.menu, depth + 1));
    }
    return out;
}

function findContainer(name) {
    const walk = menu => {
        for (const it of items(menu)) {
            if (it.container?.name === name)
                return it;
            if (it.box && !it.label) {
                const r = walk(it);
                if (r)
                    return r;
            }
        }
        return null;
    };
    const ind = indicator();
    return ind ? walk(ind.menu) : null;
}

function findGroup(name) {
    const walk = menu => {
        for (const it of items(menu)) {
            if (it.group?.name === name)
                return it;
            if (it.box && !it.label) {
                const r = walk(it);
                if (r)
                    return r;
            }
        }
        return null;
    };
    const ind = indicator();
    return ind ? walk(ind.menu) : null;
}

// Not the podman CLI: in this isolated shell XDG dirs point to an empty storage.
function startByName(...names) {
    const store = indicator()._store;
    for (const engine of store.engines) {
        for (const c of engine.containers.filter(x => names.includes(x.name)))
            engine.client.action(c.id, 'start').catch(e => log(`start ${c.name}: ${e.message}`));
    }
}

function resourceMenus() {
    return items(indicator()._resources);
}

function resourceRow(title) {
    for (const sub of resourceMenus()) {
        const row = items(sub.menu).find(it => it.label?.text === title);
        if (row)
            return row;
    }
    return null;
}

function logDialog(tag) {
    const d = indicator()._removeDialog;
    const content = d.contentLayout.get_children();
    const msg = content[0];
    const buttons = d.dialogLayout.buttonLayout.get_children().map(b => b.label);
    log(`${tag}: title="${msg.title}" description="${msg.description.replace(/\n/g, ' / ')}" ` +
        `checkbox=${content[1] ? `"${content[1].getLabelActor().text}"` : 'none'} buttons=[${buttons}] ` +
        `focus=${global.stage.key_focus?.label ?? global.stage.key_focus}`);
}

function clickDialogButton(i) {
    indicator()._removeDialog.dialogLayout.buttonLayout.get_children()[i].emit('clicked', 1);
}

function dumpNotifications(tag) {
    const sources = Main.messageTray.getSources().filter(s => s.title === 'Container Panel');
    const notifications = sources.flatMap(s => s.notifications);
    log(`${tag}: ${notifications.length} notification(s)`);
    for (const n of notifications)
        log(`${tag}: "${n.title}" — ${n.body} [${n.actions.map(a => a.label).join(', ')}] urgency=${n.urgency}`);
}

function dump(tag) {
    const ind = indicator();
    if (!ind) {
        log(`${tag}: no indicator`);
        return;
    }
    const icon = ind._panelIcon.gicon?.get_file?.()?.get_basename() ?? ind._panelIcon.icon_name;
    log(`${tag}: count="${ind._countLabel.text}" menuOpen=${ind.menu.isOpen} icon=${icon}`);
    describe(ind.menu).forEach(l => log(`${tag}: ${l}`));
}

export default class Harness extends Extension {
    enable() {
        if (started)
            return;
        started = true;
        let item = null;
        const steps = [
            [4, () => dump('idle')],
            [5, () => {
                indicator().menu.open();
                item = findContainer('cp-test');
                item?.setSubmenuShown(true);
                log(`found cp-test item: ${Boolean(item)}`);
            }],
            [6, () => dump('open')],
            [7, () => {
                item._handlers.onAction(item, 'stop');
                log(`busy label: "${item.label.text}"`);
            }],
            [11, () => {
                dump('after-stop');
                const same = findContainer('cp-test') === item;
                log(`item reused=${same} submenuOpen=${item.menu.isOpen}`);
            }],
            [12, () => item._handlers.onAction(item, 'start')],
            [14, () => dump('after-start')],
            [15, () => {
                indicator().menu.close();
                Main.extensionManager.disableExtension(UUID);
            }],
            [16, () => log(`disabled: indicator gone=${indicator() === null}`)],
            [17, () => Main.extensionManager.enableExtension(UUID)],
            [18, () => log(`re-enabled: indicator back=${indicator() !== null}`)],
            [20, () => dump('re-enabled')],
            [21, () => Main.extensionManager.disableExtension(UUID)],
            [22, () => log(`final disable: indicator gone=${indicator() === null}`)],
            [23, () => Main.extensionManager.enableExtension(UUID)],
            [25, () => {
                // No Docker here: engine=docker means no engine -> empty state, no count.
                const ext = Main.extensionManager.lookup(UUID).stateObj;
                ext.getSettings().set_string('engine', 'docker');
            }],
            [27, () => dump('engine-docker')],
            [28, () => Main.extensionManager.lookup(UUID).stateObj.getSettings().reset('engine')],
            [31, () => dump('engine-auto')],
            [32, () => {
                indicator().menu.open();
                findGroup('cp-demo').activate(); // fold
            }],
            [33, () => {
                dump('folded');
                log(`menu still open after fold: ${indicator().menu.isOpen}`);
                findGroup('cp-demo').activate(); // unfold
            }],
            [34, () => {
                dump('unfolded');
                const g = findGroup('cp-demo');
                g._handlers.onGroupAction(g.group, 'stop');
            }],
            [35, () => dump('group-stopping')],
            [39, () => {
                dump('group-stopped');
                const g = findGroup('cp-demo');
                g._handlers.onGroupAction(g.group, 'start');
            }],
            [42, () => {
                dump('group-started');
                indicator().menu.close();
            }],
            // Dependency order: cp-dc = db (healthy after ~4 s) <- mig (exits 0) <- web.
            [43, () => {
                indicator().menu.open();
                const g = findGroup('cp-dc');
                g._handlers.onGroupAction(g.group, 'start');
            }],
            [45, () => dump('deps-starting')],
            [54, () => dump('deps-started')],
            [55, () => {
                const g = findGroup('cp-dc');
                g._handlers.onGroupAction(g.group, 'stop');
            }],
            [56, () => dump('deps-stopping')],
            [59, () => {
                dump('deps-stopped');
                indicator().menu.close();
            }],
            // Notifications: crash, OOM, unhealthy should notify; our own stop must not.
            [60, () => {
                startByName('cp-crash', 'cp-oom', 'cp-unh');
                const target = findContainer('cp-term');
                target._handlers.onAction(target, 'stop'); // exits 1 on SIGTERM
            }],
            [62, () => indicator().menu.open()], // loads images and volumes
            [63, () => {
                resourceMenus().forEach(sub => sub.setSubmenuShown(true));
                dump('resources');
            }],
            [64, () => {
                const row = resourceRow('cp-vol-unused');
                row._button.emit('clicked', 1);
                log(`after 1st click: button="${row._button.label}" volume still listed=${resourceRow('cp-vol-unused') !== null}`);
            }],
            [65, () => resourceRow('cp-vol-unused')._button.emit('clicked', 1)],
            [66, () => {
                log(`cp-vol-unused removed: ${resourceRow('cp-vol-unused') === null}`);
                log(`cp-vol-used has a remove button: ${Boolean(resourceRow('cp-vol-used')?._button)}`);
                dump('resources-after-remove');
            }],
            [67, () => {
                resourceMenus()[0].setSubmenuShown(true); // one submenu open at a time
                dump('images');
            }],
            [68, () => indicator().menu.close()],
            [69, () => {
                const target = findContainer('cp-rm-db');
                target._handlers.onAction(target, 'remove');
                logDialog('remove-db');
            }],
            [70, () => clickDialogButton(1)], // Remove: refused, cp-rm-app needs it
            [71, () => {
                log(`cp-rm-db still listed: ${findContainer('cp-rm-db') !== null}, dialog closed: ${!indicator()._removeDialog}`);
                const target = findContainer('cp-rm-app');
                target._handlers.onAction(target, 'remove');
                logDialog('remove-app');
            }],
            [72, () => clickDialogButton(0)], // Cancel
            [73, () => {
                log(`after cancel: cp-rm-app still listed=${findContainer('cp-rm-app') !== null}`);
                const target = findContainer('cp-rm-app');
                target._handlers.onAction(target, 'remove');
                indicator()._removeDialog._volumesBox.checked = true;
            }],
            [74, () => clickDialogButton(1)],
            [76, () => {
                log(`cp-rm-app removed: ${findContainer('cp-rm-app') === null}`);
                const target = findContainer('cp-rm-db');
                target._handlers.onAction(target, 'remove');
            }],
            [77, () => clickDialogButton(1)],
            [79, () => log(`cp-rm-db removed: ${findContainer('cp-rm-db') === null}`)],
            [84, () => dumpNotifications('notifications')], // unhealthy needs 20 s
            [85, () => log('DONE')],
        ];
        steps.map(([s, fn]) => GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, s, () => {
            try {
                fn();
            } catch (e) {
                log(`STEP FAILED at ${s}s: ${e.message}\n${e.stack}`);
            }
            return GLib.SOURCE_REMOVE;
        }));
    }

    disable() {
        // Timers intentionally kept: see the comment at the top. Dev-only code.
    }
}
