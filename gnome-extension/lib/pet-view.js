import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {AnimationController} from './animation-controller.js';
import {ANIMATION_MANIFEST, SpriteFrameCache, SPRITE_FORMAT} from './animation-manifest.js';
import {getBubbleBounds, getBubblePlacement} from './bubble-position.js';
import {canReplaceBubble, getBubbleTimeoutMs, normalizeBubbleMessage, sameBubbleMessage} from './bubble-message.js';
import {getGazeDirection, InteractionPolicy} from './interaction-policy.js';
import {PetPanel} from './pet-panel.js';
import {PresentationState} from './presentation-state.js';
import {clipRectangleToMonitors} from './position-store.js';
import {SpeechBubble} from './speech-bubble.js';
import {ShellDragGesture} from './shell-drag-gesture.js';
import {
    containsSpritePoint,
    getSpriteHitboxes,
    normalizeSpritePositionForSave,
    SPRITE_Y,
} from './sprite-geometry.js';
const BASE_DISPLAY_SIZE = 128;

export class PetView {
    constructor(extension, onPositionChanged, onInteraction = null, onDestroyed = null, onAnimationCompleted = null) {
        this._extension = extension;
        this._onPositionChanged = onPositionChanged;
        this._onInteraction = onInteraction;
        this._onDestroyed = onDestroyed;
        this._onAnimationCompleted = onAnimationCompleted;
        this._destroying = false;
        this._displaySize = BASE_DISPLAY_SIZE;
        this._viewWidth = BASE_DISPLAY_SIZE * 2;
        this._viewHeight = BASE_DISPLAY_SIZE + 80;
        this._spriteX = (this._viewWidth - BASE_DISPLAY_SIZE) / 2;
        this._hitTargets = [];
        this._hitboxes = [];
        this._appliedHitboxes = [];
        this._hitboxesUnclipped = false;
        this._hitboxState = 'idle';
        this._mouseEnabled = true;
        this._presentationVisible = true;
        this._hovered = false;
        this._gazeDirection = 'center';
        this._interactionPolicy = new InteractionPolicy();
        this._dragGuardId = 0;
        this._quickActionsEnabled = true;
        this._quickMenu = null;
        this._quickMenuManager = null;
        this._quickMenuItems = new Map();
        this._pendingQuickAction = null;
        this._presentation = new PresentationState();
        this._hoverCheckId = 0;
        this._animationsEnabled = true;
        this._sleepSourceId = 0;
        this._sleepGlyphIndex = 0;
        this._dragging = false;
        this._dragGesture = new ShellDragGesture();
        this._dragCancelId = 0;
        this._chromeAdded = false;
        this.actor = new St.Widget({
            width: this._viewWidth,
            height: this._viewHeight,
            reactive: false,
            can_focus: false,
        });
        // Clutter emits destroy before its default handler destroys children.
        // Stop callbacks here even when Shell tears down the actor before
        // calling the extension's disable().
        this.actor.connect('destroy', () => this._onActorDestroyed());
        this.actor.set_content_scaling_filters(
            Clutter.ScalingFilter.NEAREST,
            Clutter.ScalingFilter.NEAREST);

        this._frameCache = null;
        this._visibleFrameKey = null;
        this._visibleFrameMirrorX = false;
        this._messageTimeoutId = 0;
        this._message = null;
        this._messageOwner = null;
        this._bubbleChromeAdded = false;
        this._bubbleFocusGroupAdded = false;
        this._bubbleLayoutKey = null;
        this._bubbleSize = null;
        this._autonomousAction = null;
        this._panel = new PetPanel(this._viewWidth);
        this._bubble = new SpeechBubble(() => this._dismissMessage());
        this.actor.add_child(this._panel.actor);

        this._sleepGlyph = new St.Label({
            reactive: false,
            can_focus: false,
            visible: false,
            style: 'color: #B9F8FF; font-weight: bold; font-size: 15px;',
        });
        this._dragOverlays = [];

        // The drag image is independent of the original actor, which is hidden
        // during the drag. Shell uses the source position to retain the pointer
        // offset and for snap-back on cancellation.
        this._dragDelegate = {
            getDragActor: () => this._createDragActor(),
            getDragActorSource: () => this.actor,
        };
        // Each band is independently reactive. Transparent space between
        // bands remains available to applications underneath the pet.
        const maxBands = Math.max(...ANIMATION_MANIFEST.map(animation =>
            getSpriteHitboxes(animation.id, BASE_DISPLAY_SIZE).length));
        for (let i = 0; i < maxBands; i++)
            this._hitTargets.push(this._createHitTarget());
        this._syncHitboxes('idle');

        const spriteDirectory = extension.dir.get_child('assets').get_child('sprites');
        this._frameCache = new SpriteFrameCache({
            fileExists: file => spriteDirectory.get_child(file).query_exists(null),
            loadFile: file => {
                const pixbuf = GdkPixbuf.Pixbuf.new_from_file(spriteDirectory.get_child(file).get_path());
                if (pixbuf.width !== SPRITE_FORMAT.width || pixbuf.height !== SPRITE_FORMAT.height || !pixbuf.has_alpha)
                    throw new Error('Sprite must be a 64×64 image with alpha');
                const content = St.ImageContent.new_with_preferred_size(SPRITE_FORMAT.width, SPRITE_FORMAT.height);
                const context = global.stage.context.get_backend().get_cogl_context();
                if (!content.set_data(context, pixbuf.get_pixels(), Cogl.PixelFormat.RGBA_8888,
                    pixbuf.width, pixbuf.height, pixbuf.rowstride))
                    throw new Error('Could not create sprite texture');
                return content;
            },
            onError: (file, error) => console.warn(`Lúmen: cannot load sprite ${file}: ${error.message}`),
        });
        // Direct content avoids St.Icon's global, permanent texture cache.
        this._spriteActor = new Clutter.Actor({
            content_gravity: Clutter.ContentGravity.RESIZE_FILL,
            reactive: false,
            visible: false,
        });
        this._spriteActor.set_content_scaling_filters(
            Clutter.ScalingFilter.NEAREST, Clutter.ScalingFilter.NEAREST);
        this._spriteActor.set_pivot_point(0.5, 0.5);
        this._spriteActor.set_size(this._displaySize, this._displaySize);
        this._spriteActor.set_position(this._spriteX, SPRITE_Y);
        this.actor.add_child(this._spriteActor);

        this._focusRing = new St.Widget({
            reactive: false, can_focus: false, visible: false,
            style: 'background-color: transparent; border: 2px solid #62e5ed; border-radius: 8px;',
        });
        this._focusRing.set_size(this._displaySize, this._displaySize);
        this._focusRing.set_position(this._spriteX, SPRITE_Y);
        this.actor.add_child(this._focusRing);
        this._focusProxy = new St.Widget({
            reactive: true, can_focus: true, width: 1, height: 1,
            accessible_name: 'Lúmen. Enter abre o painel. Menu abre as ações rápidas.',
        });
        // Keyboard focus needs a reactive actor in Clutter. Keep this proxy
        // out of pointer picking so it never intercepts application clicks.
        Shell.util_set_hidden_from_pick(this._focusProxy, true);
        this._focusProxy.set_position(this._spriteX, SPRITE_Y);
        this._focusProxy.connect('key-focus-in', () => {
            if (!this._destroying)
                this._focusRing.visible = true;
        });
        this._focusProxy.connect('key-focus-out', () => {
            if (!this._destroying)
                this._focusRing.visible = false;
        });
        this._focusProxy.connect('key-press-event', (_actor, event) => this._handleInteractionKey(event));
        this.actor.add_child(this._focusProxy);
        this.actor.add_child(this._sleepGlyph);
        for (const target of this._hitTargets)
            this.actor.add_child(target);
        this._animation = new AnimationController((state, index) => {
            this._showFrame(state, index);
        }, ANIMATION_MANIFEST, {onComplete: state => {
            this._presentation.complete(state);
            this._onAnimationCompleted?.(state);
        }});
        this._animation.setState('idle');
    }

    setSize(displaySize) {
        if (this._destroying)
            return;
        if (![96, BASE_DISPLAY_SIZE, 160].includes(displaySize))
            return;
        if (displaySize === this._displaySize)
            return;

        this._displaySize = displaySize;
        this._viewWidth = displaySize * 2;
        this._viewHeight = displaySize + 80;
        this._spriteX = (this._viewWidth - displaySize) / 2;
        this.actor.set_size(this._viewWidth, this._viewHeight);
        this._panel.setWidth(this._viewWidth);

        this._spriteActor.set_size(displaySize, displaySize);
        this._spriteActor.set_position(this._spriteX, SPRITE_Y);
        this._focusRing.set_size(displaySize, displaySize);
        this._focusRing.set_position(this._spriteX, SPRITE_Y);
        this._focusProxy.set_position(this._spriteX, SPRITE_Y);

        const [x, y] = this.actor.get_position();
        this._syncHitboxes(this._hitboxState);
        this.setPosition(x, y);
        this._renderMessage();
    }

    get spriteState() {
        return this._renderState ?? 'idle';
    }

    setBaseState(state, resumeState = 'idle') {
        if (this._destroying)
            return;
        // A base-only update can follow a recovered hover or another action.
        // Keep the menu guard in sync even when the animation is preserved.
        this._presentation.setBaseState(state, resumeState);
    }

    setState(state, resumeState = 'idle') {
        if (this._destroying)
            return;
        this.setBaseState(state, resumeState);
        if (state !== 'idle')
            this._closeQuickMenu();
        this._animation.setState(state, resumeState);
    }

    setAutonomousAction(action) {
        if (this._destroying)
            return;
        this._autonomousAction = action;
        this._animation.setAutonomousAction(action, this._presentation.agent);
        this._updateSleepEffect();
    }

    setAnimationsEnabled(enabled) {
        if (this._destroying)
            return;
        this._animationsEnabled = Boolean(enabled);
        this._animation.setAnimationsEnabled(enabled);
        this._updateSleepEffect();
    }

    setWalkSpeed(speed) {
        if (this._destroying)
            return;
        this._animation.setWalkSpeed(speed);
    }

    setMouseInteractionsEnabled(enabled) {
        if (this._destroying)
            return;
        this._mouseEnabled = Boolean(enabled);
        this._interactionPolicy.enabled = this._mouseEnabled;
        if (!this._mouseEnabled)
            this._cancelPointerGesture();
        const focusedTarget = this._hitTargets.includes(global.stage.get_key_focus());
        this._syncHitboxes(this._hitboxState);
        if (!this._mouseEnabled) {
            if (focusedTarget)
                this._focusProxy.grab_key_focus();
            this._destroyQuickMenu();
            this._setHovered(false);
        }
    }

    setQuickActionsEnabled(enabled) {
        if (this._destroying)
            return;
        this._quickActionsEnabled = Boolean(enabled);
        if (!this._quickActionsEnabled)
            this._destroyQuickMenu();
    }

    setPresentationVisible(visible) {
        if (this._destroying)
            return;
        visible = Boolean(visible);
        if (this._presentationVisible === visible)
            return;
        this._presentationVisible = visible;
        this._interactionPolicy.visible = visible;
        this.actor.visible = visible;
        this._syncHitboxes(this._hitboxState);
        if (visible)
            this._renderMessage();
        else {
            this._closeQuickMenu();
            this._setHovered(false);
            this._hideBubble();
        }
    }

    addChrome() {
        if (this._destroying || this._chromeAdded)
            return;
        Main.layoutManager.addTopChrome(this.actor, {
            affectsStruts: false, affectsInputRegion: false, trackFullscreen: false,
        });
        for (const target of this._hitTargets) {
            // Track child bounds while moving their parent once per step.
            // Shell also queues region updates for the parent allocation.
            Main.layoutManager.trackChrome(target, {
                affectsStruts: false, affectsInputRegion: true, trackFullscreen: false,
            });
        }
        Main.ctrlAltTabManager.addGroup(this._focusProxy, 'Lúmen', 'face-smile-symbolic', {
            proxy: this._focusProxy,
            focusCallback: () => this._focusInteraction(),
        });
        this._chromeAdded = true;
    }

    removeChrome() {
        if (!this._chromeAdded)
            return;
        for (const target of this._hitTargets)
            Main.layoutManager.untrackChrome(target);
        Main.layoutManager.removeChrome(this.actor);
        this._chromeAdded = false;
    }

    refreshDragBounds() {
        if (this._destroying || !this._dragging)
            return;
        const monitors = Main.layoutManager.monitors;
        while (this._dragOverlays.length > monitors.length)
            this._destroyDragOverlay(this._dragOverlays[this._dragOverlays.length - 1]);
        for (let i = 0; i < monitors.length; i++) {
            const monitor = monitors[i];
            let overlay = this._dragOverlays[i];
            if (!overlay) {
                overlay = new St.Widget({reactive: true, can_focus: false});
                overlay.connect('destroy', () => {
                    this._dragOverlays = this._dragOverlays.filter(item => item !== overlay);
                });
                overlay._delegate = {acceptDrop: (source, dragActor) => {
                    if (source !== this._dragDelegate)
                        return false;
                    const [x, y] = dragActor.get_position();
                    this.setPosition(x, y);
                    this._onPositionChanged?.(x, y);
                    return true;
                }};
                this._dragOverlays.push(overlay);
                Main.layoutManager.addTopChrome(overlay, {affectsStruts: false, affectsInputRegion: true});
            }
            overlay.set_position(monitor.x, monitor.y);
            overlay.set_size(monitor.width, monitor.height);
        }
    }

    _destroyDragOverlay(overlay) {
        if (overlay.get_parent())
            Main.layoutManager.removeChrome(overlay);
        overlay.destroy();
    }

    setPosition(x, y) {
        if (this._destroying)
            return;
        this.actor.set_position(x, y);
        this._updateHitTargets();
        this._positionBubble();
    }

    updatePanel(snapshot) {
        if (this._destroying)
            return;
        this._panel.update(snapshot);
    }

    togglePanel() {
        if (this._destroying)
            return;
        this._panel.actor.visible = !this._panel.actor.visible;
        this._onInteraction?.(this._panel.actor.visible ? 'panel-open' : 'panel-close');
        this._renderMessage();
    }

    showMessage(title, message, persistent = false, actions = [], metadata = '', options = {}) {
        if (this._destroying)
            return;
        const owner = options.owner ?? 'local';
        if (!canReplaceBubble(this._message, this._messageOwner, owner))
            return;
        this._removeMessageTimeout();
        const next = normalizeBubbleMessage({title, message, persistent, actions, metadata, ...options});
        if (next.persistent && this._messageOwner === owner && sameBubbleMessage(this._message, next))
            return;
        this._message = next;
        this._messageOwner = owner;
        this._renderMessage();

        const timeout = getBubbleTimeoutMs(this._message, options.timeoutMs);
        if (timeout !== null) {
            const sourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeout, () => {
                if (this._destroying || this._messageTimeoutId !== sourceId || this._message !== next)
                    return GLib.SOURCE_REMOVE;
                this._messageTimeoutId = 0;
                this._message = null;
                this._messageOwner = null;
                this._hideBubble();
                options.onExpire?.();
                return GLib.SOURCE_REMOVE;
            });
            this._messageTimeoutId = sourceId;
        }
    }

    _dismissMessage() {
        const message = this._message;
        if (!message?.dismissible)
            return;
        this.hideMessage();
        message.onDismiss?.();
    }

    hideMessage(owner = null) {
        if (this._destroying || (owner && this._messageOwner !== owner))
            return;
        this._removeMessageTimeout();
        this._message = null;
        this._messageOwner = null;
        this._hideBubble();
    }

    destroy() {
        if (this._destroying)
            return;
        this._destroying = true;
        this._stopCallbacks();
        this.removeChrome();
        this._destroyAuxiliary();
        // The actor owns the panel, frames and hit targets.
        this.actor?.destroy();
    }

    _stopCallbacks() {
        this._animation?.destroy();
        this._animation = null;
        this._stopSleepEffect();
        if (this._hoverCheckId) {
            GLib.Source.remove(this._hoverCheckId);
            this._hoverCheckId = 0;
        }
        if (this._dragGuardId) {
            GLib.Source.remove(this._dragGuardId);
            this._dragGuardId = 0;
        }
        if (this._dragCancelId) {
            GLib.Source.remove(this._dragCancelId);
            this._dragCancelId = 0;
        }
        this._removeMessageTimeout();
    }

    _destroyAuxiliary() {
        this._destroyQuickMenu();
        this._cancelPointerGesture();
        this._finishDrag();
        this._removeBubbleChrome();
        this._bubble.destroy();
    }

    _onActorDestroyed() {
        const onDestroyed = this._destroying ? null : this._onDestroyed;
        this._destroying = true;
        this.actor = null;
        this._stopCallbacks();
        if (this._chromeAdded) {
            for (const target of this._hitTargets)
                Main.layoutManager.untrackChrome(target);
            this._chromeAdded = false;
        }
        this._destroyAuxiliary();
        this._hitTargets = [];
        this._frameCache?.clear();
        this._frameCache = null;
        this._spriteActor = null;
        this._visibleFrameKey = null;
        this._onInteraction = null;
        this._onPositionChanged = null;
        this._onDestroyed = null;
        this._onAnimationCompleted = null;
        onDestroyed?.();
    }

    _createHitTarget() {
        const target = new St.Button({
            reactive: true,
            can_focus: false,
            button_mask: St.ButtonMask.ONE,
            track_hover: true,
            accessible_name: 'Lúmen. Enter abre o painel. Menu abre as ações rápidas.',
            style: 'background-color: transparent; border: none; padding: 0;',
        });
        target._delegate = this._dragDelegate;
        const draggable = DND.makeDraggable(target, {restoreOnSuccess: false});
        target.connect('clicked', () => {
            const event = Clutter.get_current_event();
            if (event?.type() === Clutter.EventType.BUTTON_RELEASE) {
                const [x, y] = global.get_pointer();
                const settings = Clutter.Settings.get_default();
                if (!this._interactionPolicy.acceptPointerClick({
                    x, y, time: event.get_time(),
                    interval: settings.double_click_time,
                    distance: settings.double_click_distance,
                }))
                    return;
            }
            this._activate(1, {keyboard: event?.type() !== Clutter.EventType.BUTTON_RELEASE});
        });
        target.connect('button-press-event', (_actor, event) => {
            if (event.get_button() === 1) {
                if (!this._interactionPolicy.canClick()) {
                    draggable.fakeRelease();
                    return Clutter.EVENT_STOP;
                }
                this._dragGesture.press(draggable);
            }
            if (event.get_button() === 3 && this._openQuickMenu())
                return Clutter.EVENT_STOP;
            return Clutter.EVENT_PROPAGATE;
        });
        target.connect('button-release-event', () => {
            this._dragGesture.release(draggable);
            return Clutter.EVENT_PROPAGATE;
        });
        target.connect('touch-event', (_actor, event) => {
            if (event.type() === Clutter.EventType.TOUCH_BEGIN &&
                global.display.is_pointer_emulating_sequence(event.get_event_sequence())) {
                if (!this._interactionPolicy.canClick()) {
                    draggable.fakeRelease();
                    return Clutter.EVENT_STOP;
                }
                this._dragGesture.press(draggable);
            } else if (event.type() === Clutter.EventType.TOUCH_END || event.type() === Clutter.EventType.TOUCH_CANCEL) {
                this._dragGesture.release(draggable);
            }
            return Clutter.EVENT_PROPAGATE;
        });
        target.connect('key-focus-in', () => {
            if (!this._destroying)
                this._focusRing.visible = true;
        });
        target.connect('key-focus-out', () => {
            if (!this._destroying)
                this._focusRing.visible = false;
        });
        draggable.connect('drag-begin', () => {
            if (this._destroying)
                return;
            this._dragGesture.begin(draggable);
            if (!this._startDrag()) {
                // Shell creates the drag actor after emitting drag-begin.
                if (!this._dragCancelId) {
                    this._dragCancelId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                        this._dragCancelId = 0;
                        this._cancelPointerGesture();
                        return GLib.SOURCE_REMOVE;
                    });
                }
                return;
            }
            this._onInteraction?.('drag-begin');
        });
        draggable.connect('drag-end', () => {
            if (!this._dragGesture.finish(draggable) || !this._dragging)
                return;
            this._finishDrag();
            if (this._destroying || !this.actor)
                return;
            // The drop target has already saved the normalized position.
            this._onInteraction?.('drag-end');
        });
        // Shell animates a cancelled drag back to its source before emitting
        // drag-end. Keep the original hidden until that animation finishes.
        target.connect('enter-event', () => {
            this._queueHoverCheck();
            return Clutter.EVENT_PROPAGATE;
        });
        target.connect('leave-event', () => {
            this._queueHoverCheck();
            return Clutter.EVENT_PROPAGATE;
        });
        target.connect('motion-event', () => {
            if (this._hovered)
                this._queueHoverCheck();
            return Clutter.EVENT_PROPAGATE;
        });
        target.connect('key-press-event', (_actor, event) => this._handleInteractionKey(event));
        return target;
    }

    _handleInteractionKey(event) {
        const key = event.get_key_symbol();
        const shift = Boolean(event.get_state() & Clutter.ModifierType.SHIFT_MASK);
        if (key === Clutter.KEY_Menu || (key === Clutter.KEY_F10 && shift))
            return this._openQuickMenu(true) ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
        if (key === Clutter.KEY_Escape) {
            global.display.focus_default_window(event.get_time());
            return Clutter.EVENT_STOP;
        }
        if (![Clutter.KEY_Return, Clutter.KEY_KP_Enter, Clutter.KEY_space].includes(key))
            return Clutter.EVENT_PROPAGATE;
        this._activate(1, {keyboard: true});
        return Clutter.EVENT_STOP;
    }

    _focusInteraction() {
        if (this._destroying || !this._presentationVisible)
            return;
        this._focusProxy.grab_key_focus();
    }

    _openQuickMenu(keyboard = false) {
        if (this._destroying || !this._quickActionsEnabled || !this._presentation.allowsQuickActions ||
            !this._interactionPolicy.canOpenMenu({keyboard}))
            return false;
        const options = this._onInteraction?.('quick-menu-request') ?? {};
        if (!this._quickMenu) {
            this._quickMenu = new PopupMenu.PopupMenu(this.actor, 0.5, St.Side.BOTTOM);
            Main.uiGroup.add_child(this._quickMenu.actor);
            this._quickMenu.actor.hide();
            this._quickMenuManager = new PopupMenu.PopupMenuManager(this.actor);
            this._quickMenuManager.addMenu(this._quickMenu);
            for (const [id, label] of [
                ['stop', 'Parar'], ['walk', 'Andar'], ['sit', 'Sentar'],
                ['wave', 'Acenar'], ['pet', 'Carinho'],
            ]) {
                const item = this._quickMenu.addAction(label, () => {
                    this._pendingQuickAction = id;
                });
                this._quickMenuItems.set(id, item);
            }
            this._quickMenu.connect('open-state-changed', (_menu, open) => {
                this._interactionPolicy.menuOpen = open;
                if (open) {
                    this._onInteraction?.('quick-menu-open');
                    if (this._panel.actor.visible)
                        this.togglePanel();
                } else {
                    const action = this._pendingQuickAction;
                    this._pendingQuickAction = null;
                    if (!this._destroying)
                        this._onInteraction?.('quick-menu-close', action);
                }
            });
        }
        for (const [id, item] of this._quickMenuItems) {
            if (id !== 'stop')
                item.setSensitive(options.actionsAllowed !== false && (id !== 'walk' || Boolean(options.walkingAllowed)));
        }
        this._pendingQuickAction = null;
        this._quickMenu.open();
        if (keyboard)
            this._quickMenu.actor.navigate_focus(null, St.DirectionType.TAB_FORWARD, false);
        return this._quickMenu.isOpen;
    }

    _closeQuickMenu() {
        this._pendingQuickAction = null;
        if (this._quickMenu?.isOpen)
            this._quickMenu.close();
    }

    _destroyQuickMenu() {
        this._closeQuickMenu();
        if (!this._quickMenu)
            return;
        this._quickMenuManager?.removeMenu(this._quickMenu);
        this._quickMenu.destroy();
        this._quickMenu = null;
        this._quickMenuManager = null;
        this._quickMenuItems.clear();
    }

    _activate(count = 1, options = {}) {
        if (this._destroying || !this._interactionPolicy.canClick(count, options))
            return;
        if (this._onInteraction)
            this._onInteraction('click');
        else
            this.togglePanel();
    }

    _syncHitboxes(state) {
        this._hitboxState = state;
        this._hitboxes = getSpriteHitboxes(state, this._displaySize);
        this._updateHitTargets(true);
    }

    _updateHitTargets(force = false) {
        if (!this.actor)
            return;
        const [actorX, actorY] = this.actor.get_position();
        const monitors = Main.layoutManager.monitors;
        const spriteX = actorX + this._displaySize / 2;
        const spriteY = actorY + SPRITE_Y;
        const fullyOnMonitor = monitors.some(monitor => spriteX >= monitor.x && spriteY >= monitor.y &&
            spriteX + this._displaySize <= monitor.x + monitor.width &&
            spriteY + this._displaySize <= monitor.y + monitor.height);
        if (!force && fullyOnMonitor && this._hitboxesUnclipped)
            return;
        this._hitboxesUnclipped = fullyOnMonitor;
        const clipped = fullyOnMonitor ? this._hitboxes : this._hitboxes.map(rect => {
            const absolute = clipRectangleToMonitors({...rect, x: actorX + rect.x, y: actorY + rect.y}, monitors);
            return absolute ? {...absolute, x: absolute.x - actorX, y: absolute.y - actorY} : null;
        });
        const focused = global.stage.get_key_focus();
        const hadFocus = this._hitTargets.includes(focused);
        let largest = -1;
        for (let i = 0; i < clipped.length; i++) {
            if (clipped[i] && (largest < 0 ||
                clipped[i].width * clipped[i].height > clipped[largest].width * clipped[largest].height))
                largest = i;
        }
        for (let i = 0; i < this._hitTargets.length; i++) {
            const target = this._hitTargets[i];
            const rect = clipped[i];
            const visible = Boolean(rect && this._presentationVisible);
            if (target.visible !== visible)
                target.visible = visible;
            if (target.reactive !== (visible && this._mouseEnabled))
                target.reactive = visible && this._mouseEnabled;
            const canFocus = visible && this._mouseEnabled && i === largest;
            if (target.can_focus !== canFocus)
                target.can_focus = canFocus;
            if (rect) {
                const previous = this._appliedHitboxes[i];
                if (!previous || previous.width !== rect.width || previous.height !== rect.height)
                    target.set_size(rect.width, rect.height);
                if (!previous || previous.x !== rect.x || previous.y !== rect.y)
                    target.set_position(rect.x, rect.y);
                this._appliedHitboxes[i] = rect;
            }
        }
        if (hadFocus && largest >= 0 && focused !== this._hitTargets[largest] &&
            this._hitTargets[largest].can_focus)
            this._hitTargets[largest].grab_key_focus();
    }

    _queueHoverCheck() {
        if (this._destroying || this._hoverCheckId)
            return;
        // Crossing between adjacent bands emits leave and enter separately.
        // Check after both events have been dispatched.
        this._hoverCheckId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._hoverCheckId = 0;
            if (this._destroying || !this.actor)
                return GLib.SOURCE_REMOVE;
            const [pointerX, pointerY] = global.get_pointer();
            const [x, y] = this.actor.get_position();
            const hovered = this._mouseEnabled && this._presentationVisible && !this._dragging &&
                this._hitTargets.some(target => target.visible && target.hover) &&
                containsSpritePoint(this._hitboxState, this._displaySize, pointerX - x, pointerY - y);
            const direction = getGazeDirection(pointerX, x + this._spriteX, this._displaySize);
            this._setHovered(hovered, direction);
            return GLib.SOURCE_REMOVE;
        });
    }

    _setHovered(hovered, direction = 'center') {
        if (this._destroying)
            return;
        if (this._hovered === hovered) {
            if (hovered && this._gazeDirection !== direction) {
                this._gazeDirection = direction;
                this._onInteraction?.('hover-direction', direction);
            }
            return;
        }
        this._hovered = hovered;
        this._gazeDirection = hovered ? direction : 'center';
        if (!hovered && this._renderState && this._hitboxState !== this._renderState)
            this._syncHitboxes(this._renderState);
        this._onInteraction?.(hovered ? 'hover' : 'hover-end', this._gazeDirection);
    }

    _createDragActor() {
        const actor = new St.Widget({
            width: this._viewWidth,
            height: this._viewHeight,
            reactive: false,
        });
        const icon = new Clutter.Actor({
            content: this._dragContent ?? this._spriteActor?.content,
            content_gravity: Clutter.ContentGravity.RESIZE_FILL,
            reactive: false,
        });
        icon.set_content_scaling_filters(Clutter.ScalingFilter.NEAREST, Clutter.ScalingFilter.NEAREST);
        icon.set_pivot_point(0.5, 0.5);
        icon.set_size(this._displaySize, this._displaySize);
        icon.scale_x = (this._dragMirror ?? this._visibleFrameMirrorX) ? -1 : 1;
        icon.set_position(this._spriteX, SPRITE_Y);
        actor.add_child(icon);
        return actor;
    }

    _updateSleepEffect() {
        if (this._destroying)
            return;
        const sleeping = this._autonomousAction?.id === 'sleep' &&
            this._animationsEnabled && this._presentationVisible;
        if (!sleeping) {
            this._stopSleepEffect();
            return;
        }
        if (this._sleepSourceId)
            return;
        this._sleepGlyphIndex = 0;
        const showGlyph = () => {
            if (this._destroying)
                return;
            const glyphs = ['Z', 'Zz', 'Zzz…'];
            const y = SPRITE_Y + this._displaySize * 0.43;
            this._sleepGlyph.remove_all_transitions();
            this._sleepGlyph.text = glyphs[this._sleepGlyphIndex++ % glyphs.length];
            this._sleepGlyph.set_position(this._spriteX + this._displaySize * 0.82, y);
            this._sleepGlyph.opacity = 255;
            this._sleepGlyph.visible = true;
            this._sleepGlyph.ease({
                y: y - this._displaySize * 0.18,
                opacity: 0,
                duration: 1350,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        };
        showGlyph();
        if (this._destroying)
            return;
        this._sleepSourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1700, () => {
            if (this._destroying) {
                this._sleepSourceId = 0;
                return GLib.SOURCE_REMOVE;
            }
            showGlyph();
            return this._destroying ? GLib.SOURCE_REMOVE : GLib.SOURCE_CONTINUE;
        });
    }

    _stopSleepEffect() {
        if (this._sleepSourceId) {
            GLib.Source.remove(this._sleepSourceId);
            this._sleepSourceId = 0;
        }
        if (!this._destroying) {
            this._sleepGlyph.remove_all_transitions();
            this._sleepGlyph.visible = false;
        }
    }

    _removeMessageTimeout() {
        if (this._messageTimeoutId) {
            GLib.Source.remove(this._messageTimeoutId);
            this._messageTimeoutId = 0;
        }
    }

    _startDrag() {
        if (this._destroying || !this.actor)
            return false;
        if (!this._interactionPolicy.beginDrag())
            return false;
        if (this._dragGuardId) {
            GLib.Source.remove(this._dragGuardId);
            this._dragGuardId = 0;
        }
        this._dragging = true;
        this._dragContent = this._spriteActor?.content;
        this._dragMirror = this._visibleFrameMirrorX;
        this._setHovered(false);
        this.actor.opacity = 0;
        this.refreshDragBounds();
        return true;
    }

    _cancelPointerGesture() {
        if (this._dragCancelId) {
            GLib.Source.remove(this._dragCancelId);
            this._dragCancelId = 0;
        }
        const wasDragging = this._dragging;
        try {
            this._dragGesture.cancel(global.get_current_time());
        } catch (error) {
            console.warn(`Lúmen: falha ao cancelar arraste do Shell: ${error.message}`);
        } finally {
            // The Shell can emit drag-end later, after its snap-back animation.
            // Local state and the behavior pause must be released immediately.
            if (wasDragging && this._dragging) {
                this._finishDrag();
                if (!this._destroying && this.actor)
                    this._onInteraction?.('drag-end');
            }
        }
    }

    _finishDrag() {
        const wasDragging = this._dragging;
        this._dragging = false;
        this._interactionPolicy.endDrag();
        if (wasDragging && !this._destroying && !this._dragGuardId) {
            // The button release may still emit clicked after drag-end.
            this._dragGuardId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                this._dragGuardId = 0;
                this._interactionPolicy.releaseClickGuard();
                return GLib.SOURCE_REMOVE;
            });
        }
        this._dragContent = null;
        this._dragMirror = null;
        if (!this._destroying && this.actor)
            this.actor.opacity = 255;
        for (const overlay of [...this._dragOverlays])
            this._destroyDragOverlay(overlay);
    }

    _renderMessage() {
        if (this._destroying)
            return;
        if (!this._presentationVisible || !this._message ||
            (this._panel.actor.visible && !this._message.persistent) || !this._bubble.actor) {
            this._hideBubble();
            return;
        }
        this._syncBubbleChrome();
        this._bubble.show(this._message);
        this._layoutBubble();
    }

    _bubbleContext() {
        const [x, y] = this.actor.get_position();
        const panel = this._panel.actor.visible;
        return {
            petPosition: panel ? {x, y} : {x: x + this._spriteX, y: y + SPRITE_Y},
            petSize: panel ? {width: this._viewWidth, height: this._viewHeight}
                : {width: this._displaySize, height: this._displaySize},
            monitors: Main.layoutManager.monitors,
            primaryMonitor: Main.layoutManager.primaryMonitor,
            getWorkArea: monitor => Main.layoutManager.getWorkAreaForMonitor(monitor.index),
        };
    }

    _getBubbleLayoutKey(bounds) {
        if (!bounds)
            return null;
        const {monitor, area} = bounds;
        return [monitor.index, area.x, area.y, area.width, area.height].join(':');
    }

    _layoutBubble() {
        if (this._destroying || !this.actor || !this._bubble.actor || !this._message)
            return;
        const context = this._bubbleContext();
        const bounds = getBubbleBounds(context);
        if (!bounds)
            return;
        const width = Math.min(340, bounds.area.width);
        const height = this._bubble.layout(width, bounds.area.height);
        this._bubbleSize = {width, height};
        this._bubbleLayoutKey = this._getBubbleLayoutKey(bounds);
        this._placeBubble(context);
    }

    _placeBubble(context) {
        const placement = getBubblePlacement({...context, bubbleSize: this._bubbleSize});
        if (placement)
            this._bubble.setPosition(placement.x, placement.y);
    }

    _positionBubble() {
        if (this._destroying || !this.actor || !this._bubble.actor || !this._message ||
            !this._bubbleChromeAdded || !this._bubbleSize)
            return;
        const context = this._bubbleContext();
        if (this._getBubbleLayoutKey(getBubbleBounds(context)) !== this._bubbleLayoutKey) {
            this._layoutBubble();
            return;
        }
        this._placeBubble(context);
    }

    refreshBubbleLayout() {
        if (this._message && this._bubbleChromeAdded)
            this._layoutBubble();
    }

    _syncBubbleChrome() {
        if (this._destroying || !this._bubble.actor || this._bubbleChromeAdded)
            return;
        Main.layoutManager.addTopChrome(this._bubble.actor, {
            affectsStruts: false,
            affectsInputRegion: true,
            trackFullscreen: false,
        });
        this._bubbleChromeAdded = true;
        if (!this._bubbleFocusGroupAdded) {
            Main.ctrlAltTabManager.addGroup(this._bubble.actor, 'Balão do Lúmen', 'dialog-information-symbolic', {
                proxy: this._bubble.actor,
                focusCallback: () => this._bubble.focusFirst(),
            });
            this._bubbleFocusGroupAdded = true;
        }
    }

    _hideBubble() {
        const focus = global.stage.get_key_focus();
        if (this._bubble.actor && focus && this._bubble.actor.contains(focus))
            global.display.focus_default_window(global.get_current_time());
        this._bubble.hide();
        this._removeBubbleChrome();
    }

    _removeBubbleChrome() {
        if (this._bubbleChromeAdded) {
            if (this._bubble.actor)
                Main.layoutManager.removeChrome(this._bubble.actor);
            this._bubbleChromeAdded = false;
        }
        this._bubbleLayoutKey = null;
        this._bubbleSize = null;
    }

    _showFrame(state, index) {
        if (this._destroying || !this.actor)
            return;
        const frame = this._frameCache.get(state, index);
        const renderState = frame?.state ?? state;
        const stateChanged = renderState !== this._renderState;
        this._renderState = renderState;
        // Keep the original silhouette while looking at the pointer. Otherwise
        // the pose change itself can move the hit area out from under it.
        if (renderState !== this._hitboxState && !(this._hovered && ['looking', 'gaze-left', 'gaze-right'].includes(renderState)))
            this._syncHitboxes(renderState);
        if (!frame) {
            this._spriteActor.visible = false;
            this._spriteActor.content = null;
            this._visibleFrameKey = null;
            return;
        }
        const key = `${frame.file}:${frame.mirrorX}`;
        if (key !== this._visibleFrameKey) {
            this._spriteActor.content = frame.asset;
            this._spriteActor.scale_x = frame.mirrorX ? -1 : 1;
            this._spriteActor.visible = true;
            this._visibleFrameKey = key;
            this._visibleFrameMirrorX = frame.mirrorX;
        }
        if (stateChanged && this._chromeAdded && !this._dragging) {
            const [x, y] = this.actor.get_position();
            const fitted = normalizeSpritePositionForSave({x, y}, this._displaySize, renderState,
                Main.layoutManager.monitors);
            if (fitted?.wasClamped)
                this.setPosition(fitted.actor.x, fitted.actor.y);
        }
    }
}
