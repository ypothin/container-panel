// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Confirmation before removing a stopped container. The container's writable
// layer (files changed inside it) is lost; named volumes are always kept,
// anonymous ones too only if the box is ticked (the CLI's `rm -v`).

import GObject from 'gi://GObject';
import Clutter from 'gi://Clutter';

import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import {CheckBox} from 'resource:///org/gnome/shell/ui/checkBox.js';
import {gettext as _, ngettext} from 'resource:///org/gnome/shell/extensions/extension.js';

const HEX64 = /^[0-9a-f]{64}$/;

export const RemoveContainerDialog = GObject.registerClass(
class RemoveContainerDialog extends ModalDialog.ModalDialog {
    /**
     * @param {object} container summarize() result
     * @param {(opts: {volumes: boolean}) => void} onConfirm
     */
    _init(container, onConfirm) {
        super._init({styleClass: 'container-panel-remove-dialog'});

        const anonymous = container.volumes.filter(v => HEX64.test(v)).length;
        const named = container.volumes.length - anonymous;
        const lines = [_('Files changed inside the container are lost. Its image is kept.')];
        if (named > 0) {
            lines.push(ngettext('Its named volume is kept.',
                'Its %d named volumes are kept.', named).format(named));
        }
        this.contentLayout.add_child(new Dialog.MessageDialogContent({
            title: _('Remove %s?').format(container.name),
            description: lines.join('\n'),
        }));

        if (anonymous > 0) {
            this._volumesBox = new CheckBox(ngettext('Also remove its anonymous volume',
                'Also remove its %d anonymous volumes', anonymous).format(anonymous));
            this.contentLayout.add_child(this._volumesBox);
        }

        const remove = {
            label: _('Remove'),
            action: () => {
                onConfirm({volumes: this._volumesBox?.checked ?? false});
                this.close();
            },
        };
        this.setButtons([
            {label: _('Cancel'), action: () => this.close(), key: Clutter.KEY_Escape},
            remove,
        ]);
        // Destructive: not the default button, so Enter does not confirm and
        // focus starts on Cancel.
        remove.button.add_style_class_name('container-panel-destructive');
    }
});
