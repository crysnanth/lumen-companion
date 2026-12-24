import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';
import {ensureActorVisibleInScrollView} from 'resource:///org/gnome/shell/misc/animationUtils.js';
import {getBubbleFocusOrder, nextBubbleFocusTarget} from './bubble-focus.js';

const KIND_LABELS = {casual: '', question: 'Pergunta', alert: 'Alerta', error: 'Erro'};

const COLORS = {
    casual: '#52F5F5',
    question: '#8AB9FF',
    alert: '#FFCA69',
    error: '#FF8585',
};

function wrapLabel(label) {
    label.clutter_text.line_wrap = true;
    label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
}

/** One bounded actor owns the text and controls. Only its rectangle takes input. */
export class SpeechBubble {
    constructor(onDismiss) {
        this._onDismiss = onDismiss;
        this._message = null;
        this._buttons = [];
        this._focused = false;
        this.actor = new St.BoxLayout({
            vertical: true,
            reactive: true,
            can_focus: true,
            visible: false,
        });
        this._header = new St.BoxLayout({style: 'spacing: 4px;'});
        this.title = new St.Label({text: '', x_expand: true, style: 'font-weight: bold;'});
        wrapLabel(this.title);
        this._close = this._makeButton('×', 'Fechar balão', () => this._onDismiss?.());
        this._header.add_child(this.title);
        this._header.add_child(this._close);

        this._kindLabel = new St.Label({text: '', style: 'font-size: 11px; font-weight: bold;'});
        this.message = new St.Label({text: ''});
        wrapLabel(this.message);
        this.metadata = new St.Label({text: '', style: 'color: #B8C9D4; font-size: 11px;'});
        wrapLabel(this.metadata);
        this.controls = new St.BoxLayout({style: 'spacing: 5px;', visible: false});
        // Scrolling the entire content also keeps the controls reachable on
        // unusually small work areas.
        this._content = new St.BoxLayout({vertical: true, style: 'spacing: 4px;'});
        for (const child of [this._kindLabel, this._header, this.message, this.metadata, this.controls])
            this._content.add_child(child);
        this._scroll = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            reactive: true,
            can_focus: false,
            child: this._content,
        });
        this.actor.add_child(this._scroll);

        // Shell's default focus traversal can cycle between the scroll view
        // and its first child. Handle Tab before the focused child sees it.
        this.actor.connect('captured-event', (_actor, event) => {
            if (event.type() !== Clutter.EventType.KEY_PRESS)
                return Clutter.EVENT_PROPAGATE;
            const key = event.get_key_symbol();
            if (key !== Clutter.KEY_Tab && key !== Clutter.KEY_ISO_Left_Tab)
                return Clutter.EVENT_PROPAGATE;
            const focus = global.stage.get_key_focus();
            const order = getBubbleFocusOrder(this.actor, this._close, this._buttons);
            const backwards = key === Clutter.KEY_ISO_Left_Tab ||
                Boolean(event.get_state() & Clutter.ModifierType.SHIFT_MASK);
            nextBubbleFocusTarget(order, focus, backwards)?.grab_key_focus();
            return Clutter.EVENT_STOP;
        });
        this.actor.connect('key-focus-in', () => {
            this._focused = true;
            this._scroll.get_vadjustment().value = 0;
            this._style();
        });
        this.actor.connect('key-focus-out', () => {
            this._focused = false;
            this._style();
        });
        this.actor.connect('key-press-event', (_actor, event) => {
            const key = event.get_key_symbol();
            if (key === Clutter.KEY_Escape) {
                if (this._message?.dismissible)
                    this._onDismiss?.();
                global.display.focus_default_window(event.get_time());
                return Clutter.EVENT_STOP;
            }
            const adjustment = this._scroll.get_vadjustment();
            const page = adjustment.page_size || 40;
            const step = adjustment.step_increment || 20;
            const delta = key === Clutter.KEY_Page_Down ? page :
                key === Clutter.KEY_Page_Up ? -page :
                    this._focused && key === Clutter.KEY_Down ? step :
                        this._focused && key === Clutter.KEY_Up ? -step : 0;
            if (delta) {
                adjustment.value = Math.max(adjustment.lower,
                    Math.min(adjustment.upper - adjustment.page_size, adjustment.value + delta));
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this.actor.connect('destroy', () => {
            this.actor = null;
            this._message = null;
            this._buttons = [];
            this._onDismiss = null;
        });
    }

    _makeButton(label, accessibleName, callback) {
        const button = new St.Button({
            label,
            reactive: true,
            can_focus: true,
            track_hover: true,
            accessible_name: accessibleName,
        });
        let alive = true;
        button.connect('destroy', () => { alive = false; });
        const child = button.get_child();
        if (child instanceof Clutter.Text) {
            child.line_wrap = true;
            child.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
            child.ellipsize = Pango.EllipsizeMode.NONE;
        }
        const style = focused => alive && button.set_style(
            `color: #F4F7FB; background-color: #16424D; border: 1px solid ${focused ? '#FFFFFF' : '#27606A'}; ` +
            'border-radius: 5px; padding: 5px 8px;');
        style(false);
        button.connect('key-focus-in', () => {
            style(true);
            this._reveal(button);
        });
        button.connect('key-focus-out', () => style(false));
        button.connect('clicked', callback);
        return button;
    }

    _reveal(button) {
        if (this.actor?.mapped && button.get_parent())
            ensureActorVisibleInScrollView(this._scroll, button);
    }

    _style() {
        if (!this.actor)
            return;
        const color = this._focused ? '#FFFFFF' : COLORS[this._message?.kind] ?? COLORS.casual;
        this.actor.set_style([
            'color: #F4F7FB',
            'background-color: rgba(7, 21, 29, 0.98)',
            `border: 2px solid ${color}`,
            'border-radius: 8px',
            'padding: 7px 9px',
            'spacing: 4px',
            'font-family: sans-serif',
            'font-size: 13px',
        ].join('; '));
    }

    show(message) {
        if (!this.actor)
            return;
        if (this._message !== message) {
            const focus = global.stage.get_key_focus();
            if (focus && focus !== this.actor && this.actor.contains(focus))
                this.actor.grab_key_focus();
            this._message = message;
            this._kindLabel.text = KIND_LABELS[message.kind];
            this._kindLabel.set_style(`font-size: 11px; font-weight: bold; color: ${COLORS[message.kind]};`);
            this._kindLabel.visible = Boolean(KIND_LABELS[message.kind]);
            this.title.text = message.title;
            this.message.text = message.message;
            this.metadata.text = message.metadata;
            this.metadata.visible = Boolean(message.metadata);
            this.message.visible = Boolean(message.message);
            this._close.visible = message.dismissible;
            this.actor.accessible_name = [KIND_LABELS[message.kind], message.title, message.message, message.metadata]
                .filter(Boolean).join('. ');
            this._style();
            for (const button of this._buttons)
                button.destroy();
            this._buttons = [];
            for (const action of message.actions) {
                const button = this._makeButton(action.label, action.label, () => {
                    if (this._message === message)
                        action.onClick();
                });
                this._buttons.push(button);
                this.controls.add_child(button);
            }
            this.controls.visible = this._buttons.length > 0;
            this._scroll.get_vadjustment().value = 0;
        }
        this.actor.visible = true;
    }

    // Measure after the actor is on the stage. The scroll view caps the
    // complete layout to the work area, including title and action controls.
    layout(width, maxHeight) {
        if (!this.actor)
            return 0;
        const inner = Math.max(1, Math.floor(width) - 34);
        this.actor.set_width(width);
        this._content.set_width(inner);
        this._header.set_width(inner);
        this.title.set_width(Math.max(1, inner - (this._close.visible ? 30 : 0)));
        this.message.set_width(inner);
        this.metadata.set_width(inner);
        for (const button of this._buttons)
            button.set_width(-1);
        const naturalWidths = this._buttons.map(button => button.get_preferred_width(-1)[1]);
        const stacked = naturalWidths.reduce((sum, value) => sum + value, 0) +
            Math.max(0, naturalWidths.length - 1) * 5 > inner;
        this.controls.vertical = stacked;
        this.controls.set_width(inner);
        for (let i = 0; i < this._buttons.length; i++)
            this._buttons[i].set_width(stacked ? inner : naturalWidths[i]);
        const contentHeight = this._content.get_preferred_height(inner)[1];
        const scrollHeight = Math.max(1, Math.min(contentHeight, maxHeight - 18));
        this._scroll.set_height(scrollHeight);
        const height = Math.min(maxHeight, scrollHeight + 18);
        this.actor.set_height(height);
        return height;
    }

    focusFirst() {
        if (!this.actor?.mapped)
            return;
        // Focusing the text first lets keyboard users read or scroll before
        // moving to the close button and actions with Tab.
        this.actor.grab_key_focus();
    }

    hide() {
        if (this.actor)
            this.actor.visible = false;
    }

    setPosition(x, y) {
        this.actor?.set_position(x, y);
    }

    destroy() {
        this.actor?.destroy();
    }
}
