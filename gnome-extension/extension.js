import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import GLib from 'gi://GLib';
import St from 'gi://St';
import {EventBridge} from './lib/event-bridge.js';
import {PetController} from './lib/pet-controller.js';
import {PetView} from './lib/pet-view.js';
import {BehaviorController} from './lib/behavior-controller.js';
import {AutonomousWalker} from './lib/autonomous-walker.js';
import {DialogueController} from './lib/dialogue-controller.js';
import {DialogueTimeout} from './lib/dialogue-timeout.js';
import {IdleDialogueMonitor} from './lib/idle-dialogue-monitor.js';
import {SoundController} from './lib/sound-controller.js';
import {getMotionPolicy} from './lib/motion-policy.js';
import {IntegrationConfigWatcher} from './lib/integration-config.js';
import {
    getActorPosition,
    getSpriteBounds,
    getSpritePoseOffset,
    getSpritePosition,
    normalizeSpritePositionForSave,
    shouldShowSprite,
} from './lib/sprite-geometry.js';
import {
    getMonitorGeometryKey,
    getPositionPersistence,
    MonitorLayoutState,
    restoreStoredPosition,
} from './lib/position-store.js';
import {
    getLastEventSettingKey,
    shouldRecordLastEvent,
    shouldShowIntegrationTestFeedback,
} from './lib/integration-status.js';

const DISPLAY_SIZES = {
    small: 96,
    medium: 128,
    large: 160,
};

function clamp(value, minimum, maximum) {
    return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}

// GSettings only emits changed for a key read while the handler is connected.
function connectSetting(settings, key, callback) {
    const id = settings.connect(`changed::${key}`, callback);
    settings.get_value(key);
    return id;
}

export default class LumenPetExtension extends Extension {
    enable() {
        this._shuttingDown = false;
        this._monitorLayout = new MonitorLayoutState(Main.layoutManager.monitors);
        this._hasUsableMonitor = true;
        this._shutdownSignalId = global.connect('shutdown', () => this._shutdown());
        this._settings = this.getSettings();
        this._shellSettings = St.Settings.get();
        this._pet = new PetView(this, (x, y) => this._savePosition(x, y), (interaction, detail) => {
            if (interaction === 'drag-begin')
                this._behavior?.pause('drag');
            else if (interaction === 'panel-open') {
                this._finishDialogue();
                this._behavior?.pause('panel');
            }
            else if (interaction === 'drag-end')
                this._behavior?.resume('drag');
            else if (interaction === 'panel-close') {
                this._finishDialogue();
                this._behavior?.resume('panel');
            }
            else if (interaction === 'hover' || interaction === 'hover-end' || interaction === 'hover-direction')
                this._behavior?.setHovered(interaction !== 'hover-end', detail);
            else if (interaction === 'quick-menu-request')
                return {walkingAllowed: this._walkingAllowed(), actionsAllowed: !this._motionPolicy().paused};
            else if (interaction === 'quick-menu-open')
                this._behavior?.pause('quick-menu');
            else if (interaction === 'quick-menu-close') {
                this._behavior?.resume('quick-menu');
                if (detail === 'stop')
                    this._behavior?.cancelCurrent();
                else if (detail)
                    this._behavior?.requestAction(detail, {allowDuringDialogue: true});
            } else if (interaction === 'click') {
                if (this._handlePetClick() !== false)
                    this._behavior?.requestReaction('wave');
            }
        }, () => this._shutdown(), state => this._controller?.handleAnimationCompleted(state));
        this._pet.setSize(this._getDisplaySize());
        this._pet.setAnimationsEnabled(this._animationsEnabled());
        this._pet.setMouseInteractionsEnabled(this._settings.get_boolean('mouse-interactions-enabled'));
        this._pet.setQuickActionsEnabled(this._settings.get_boolean('quick-actions-enabled'));
        this._walker = new AutonomousWalker({
            getPosition: () => {
                const [x, y] = this._pet.actor.get_position();
                return getSpritePosition({x, y}, this._getDisplaySize());
            },
            setPosition: (x, y) => {
                const actor = getActorPosition({x, y}, this._getDisplaySize());
                const [oldX, oldY] = this._pet.actor.get_position();
                this._pet.setPosition(actor.x, actor.y);
                const [newX, newY] = this._pet.actor.get_position();
                this._monitorLayout.noteMovement({x: oldX, y: oldY}, {x: newX, y: newY});
            },
            getSize: () => getSpriteBounds(this._getDisplaySize()),
            getMonitors: () => Main.layoutManager.monitors,
            getWorkAreaForMonitor: index => Main.layoutManager.getWorkAreaForMonitor?.(index) ?? null,
            canEnterMonitor: monitor => !this._settings.get_boolean('hide-in-fullscreen') ||
                !global.display.get_monitor_in_fullscreen(monitor.index),
            onDirectionChanged: direction => {
                if (this._currentBehavior?.id === 'walk')
                    this._pet?.setAutonomousAction({...this._currentBehavior,
                        animation: direction === 'left' ? 'walk-left' : 'walk-right'});
            },
            onStopped: () => {
                if (this._pet?.actor)
                    this._persistPosition(...this._pet.actor.get_position());
                if (!this._shuttingDown && this._currentBehavior?.id === 'walk')
                    this._behavior?.cancelCurrent();
            },
        });
        this._dialogue = new DialogueController({now: () => GLib.get_monotonic_time() / 1000});
        this._dialogueActive = false;
        this._dialogueSource = null;
        this._idleInviteDialogue = null;
        this._dialogueTimeout = new DialogueTimeout({
            schedule: (delayMs, callback) => GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, callback),
            cancel: sourceId => GLib.Source.remove(sourceId),
            onTimeout: () => this._finishDialogue(),
        });
        this._behavior = new BehaviorController(action => this._onBehaviorAction(action));
        this._behavior.setEnabled(this._settings.get_boolean('autonomous-behaviors-enabled'));
        this._behavior.setFrequency(this._settings.get_int('behavior-frequency'));
        this._syncMotionPreferences();
        const soundDirectory = this.dir
            .get_child('assets')
            .get_child('sounds');
        let soundPlayer = null;
        try {
            soundPlayer = global.display.get_sound_player();
        } catch (error) {
            console.warn(`Lúmen: áudio indisponível neste GNOME Shell: ${error.message}`);
        }
        this._sounds = new SoundController(soundPlayer, soundDirectory);
        this._sounds.setEnabled(this._settings.get_boolean('sounds-enabled'));
        this._controller = new PetController(this._pet, undefined, this._behavior);
        this._controller.start();
        this._behavior.start();
        let idleMonitor = null;
        try {
            idleMonitor = global.backend.get_core_idle_monitor();
        } catch (error) {
            console.warn(`Lúmen: monitor de inatividade indisponível: ${error.message}`);
        }
        this._idleDialogueMonitor = new IdleDialogueMonitor(idleMonitor, () => this._startIdleDialogue());
        this._syncIdleDialogues();
        this._integrationConfig = new IntegrationConfigWatcher(() => {
            const result = this._controller?.reconcileSources(this._integrationConfig.getActiveSources());
            if (result && result.state !== 'idle')
                this._finishDialogue();
        });
        this._integrationConfig.start();
        this._controller.reconcileSources(this._integrationConfig.getActiveSources());
        this._eventBridge = new EventBridge(event => {
            if (event?.schema_version === 1 && event.kind === 'integration_test' &&
                ['codex_cli', 'claude_code'].includes(event.source) &&
                typeof event.test_id === 'string' && event.test_id.length > 0) {
                const snapshot = this._controller.getSnapshot();
                const showFeedback = shouldShowIntegrationTestFeedback(snapshot, this._dialogueActive);
                if (showFeedback)
                    this._pet.showMessage('Teste recebido', 'A comunicação com o Lúmen está funcionando.');
                return {
                    accepted: true,
                    state: snapshot.state,
                    reason: showFeedback
                        ? 'integration test received'
                        : 'integration test received; current dialogue or notification preserved',
                };
            }
            if (!this._integrationConfig.isEventEnabled(event?.source))
                return {accepted: false, state: 'idle', reason: 'integration disabled or not preferred'};
            const result = this._controller.handleEvent(event);
            if (result.accepted) {
                if (result.state !== 'idle')
                    this._finishDialogue();
                this._sounds.play(result.state);
                const key = getLastEventSettingKey(event?.source);
                if (key && typeof event.kind === 'string') {
                    const now = Date.now();
                    const previous = this._settings.get_string(key);
                    if (shouldRecordLastEvent(previous, event.kind, now))
                        this._settings.set_string(key, `${new Date(now).toISOString()}\t${event.kind}`);
                }
            }
            return result;
        });
        this._eventBridge.start();

        // The visual actor passes input through. Only the sprite's input bands
        // and visible controls receive pointer events.
        this._updateFullscreenTracking();

        this._restorePosition();
        this._reconcileMonitorLayout();
        this._updateFullscreenBehavior();
        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', () => {
            if (this._shuttingDown || !this._pet?.actor)
                return;
            this._pet.refreshDragBounds();
            this._restoringMonitors = true;
            try {
                this._behavior.cancelCurrent();
                this._reconcileMonitorLayout();
            } finally {
                this._restoringMonitors = false;
            }
            if (this._hasUsableMonitor && this._monitorLayout.hasPendingMovement) {
                const [x, y] = this._pet.actor.get_position();
                this._persistPosition(x, y);
            }
            this._pet.refreshBubbleLayout();
            this._updateFullscreenBehavior();
        });
        this._workareasChangedId = global.display.connect('workareas-changed',
            () => this._pet?.refreshBubbleLayout());
        this._fullscreenSignalId = global.display.connect('in-fullscreen-changed',
            () => this._updateFullscreenBehavior());
        this._petSizeChangedId = connectSetting(this._settings, 'pet-size', () => {
            this._pet.setSize(this._getDisplaySize());
            this._reconcileMonitorLayout();
            if (!this._hasUsableMonitor) {
                this._updateFullscreenBehavior();
                return;
            }
            // Resizing a forced fallback is not a user move. Keep the saved
            // preference for the disconnected monitor until the pet moves.
            if (!this._monitorLayout.hasReturnPosition) {
                const [x, y] = this._pet.actor.get_position();
                this._savePosition(x, y);
            }
            this._updateFullscreenBehavior();
        });
        this._motionSettingsIds = ['animations-enabled', 'roaming-enabled', 'reduced-motion',
            'quiet-mode', 'movement-paused'].map(key => connectSetting(this._settings, key,
            () => this._syncMotionPreferences()));
        this._shellAnimationsChangedId = this._shellSettings.connect('notify::enable-animations',
            () => this._syncMotionPreferences());
        this._syncMotionPreferences();
        this._fullscreenChangedId = connectSetting(this._settings, 'hide-in-fullscreen', () => {
            this._updateFullscreenBehavior();
        });
        this._soundsChangedId = connectSetting(this._settings, 'sounds-enabled', () => {
            this._sounds.setEnabled(this._settings.get_boolean('sounds-enabled'));
        });
        this._behaviorChangedId = connectSetting(this._settings, 'autonomous-behaviors-enabled', () => {
            this._behavior.setEnabled(this._settings.get_boolean('autonomous-behaviors-enabled'));
        });
        this._roamingMonitorsChangedId = connectSetting(this._settings, 'roam-all-monitors', () => {
            if (this._currentBehavior?.id === 'walk')
                this._behavior.cancelCurrent();
        });
        this._mouseInteractionsChangedId = connectSetting(this._settings, 'mouse-interactions-enabled', () => {
            this._pet.setMouseInteractionsEnabled(this._settings.get_boolean('mouse-interactions-enabled'));
            this._updateFullscreenBehavior();
        });
        this._quickActionsChangedId = connectSetting(this._settings, 'quick-actions-enabled', () => {
            this._pet.setQuickActionsEnabled(this._settings.get_boolean('quick-actions-enabled'));
        });
        this._walkSpeedChangedId = connectSetting(this._settings, 'walk-speed', () => {
            if (this._currentBehavior?.id === 'walk')
                this._behavior.cancelCurrent();
        });
        this._frequencyChangedId = connectSetting(this._settings, 'behavior-frequency', () => {
            this._behavior.setFrequency(this._settings.get_int('behavior-frequency'));
        });
        this._dialoguePreferenceChangedId = connectSetting(this._settings, 'spontaneous-dialogue-enabled', () => {
            this._finishDialogue();
            this._syncIdleDialogues();
        });
        this._idleDialogueSettingsIds = [
            connectSetting(this._settings, 'idle-dialogues-enabled', () => this._syncIdleDialogues()),
            connectSetting(this._settings, 'idle-dialogue-frequency', () => this._syncIdleDialogues()),
        ];
    }

    disable() {
        this._shutdown();
    }

    _shutdown() {
        if (this._shuttingDown)
            return;
        this._shuttingDown = true;
        if (this._shutdownSignalId) {
            global.disconnect(this._shutdownSignalId);
            this._shutdownSignalId = 0;
        }
        // Stop producers before disposing the view. The Shell may destroy
        // actors while its shutdown signal is running a nested main loop.
        this._idleDialogueMonitor?.destroy();
        this._idleDialogueMonitor = null;
        this._dialogueTimeout?.cancel();
        this._controller?.destroy();
        this._controller = null;
        this._behavior?.destroy();
        this._behavior = null;
        this._walker?.stop();
        if (this._eventBridge) {
            this._eventBridge.stop();
            this._eventBridge = null;
        }

        if (this._integrationConfig) {
            this._integrationConfig.stop();
            this._integrationConfig = null;
        }

        if (this._pet) {
            this._pet.removeChrome();
            this._pet.destroy();
            this._pet = null;
        }

        if (this._monitorsChangedId) {
            Main.layoutManager.disconnect(this._monitorsChangedId);
            this._monitorsChangedId = 0;
        }

        if (this._fullscreenSignalId) {
            global.display.disconnect(this._fullscreenSignalId);
            this._fullscreenSignalId = 0;
        }
        if (this._workareasChangedId) {
            global.display.disconnect(this._workareasChangedId);
            this._workareasChangedId = 0;
        }

        if (this._petSizeChangedId) {
            this._settings.disconnect(this._petSizeChangedId);
            this._petSizeChangedId = 0;
        }

        for (const id of this._motionSettingsIds ?? [])
            this._settings.disconnect(id);
        this._motionSettingsIds = [];
        if (this._shellAnimationsChangedId) {
            this._shellSettings.disconnect(this._shellAnimationsChangedId);
            this._shellAnimationsChangedId = 0;
        }
        this._shellSettings = null;

        if (this._fullscreenChangedId) {
            this._settings.disconnect(this._fullscreenChangedId);
            this._fullscreenChangedId = 0;
        }

        if (this._soundsChangedId) {
            this._settings.disconnect(this._soundsChangedId);
            this._soundsChangedId = 0;
        }

        for (const id of [this._behaviorChangedId, this._roamingMonitorsChangedId,
            this._mouseInteractionsChangedId, this._quickActionsChangedId,
            this._walkSpeedChangedId]) {
            if (id)
                this._settings.disconnect(id);
        }
        this._behaviorChangedId = 0;
        this._roamingMonitorsChangedId = 0;
        this._mouseInteractionsChangedId = 0;
        this._quickActionsChangedId = 0;
        this._walkSpeedChangedId = 0;
        if (this._dialoguePreferenceChangedId) {
            this._settings.disconnect(this._dialoguePreferenceChangedId);
            this._dialoguePreferenceChangedId = 0;
        }
        for (const id of this._idleDialogueSettingsIds ?? [])
            this._settings.disconnect(id);
        this._idleDialogueSettingsIds = [];
        if (this._frequencyChangedId)
            this._settings.disconnect(this._frequencyChangedId);
        this._frequencyChangedId = 0;

        this._finishDialogue();
        this._dialogue = null;
        this._walker?.destroy();
        this._walker = null;
        this._currentBehavior = null;
        this._sounds?.destroy();
        this._sounds = null;
        this._settings = null;
    }

    _getDisplaySize() {
        return DISPLAY_SIZES[this._settings.get_string('pet-size')] ?? DISPLAY_SIZES.medium;
    }

    _animationsEnabled() {
        return this._motionPolicy().animated;
    }

    _walkingAllowed() {
        return this._motionPolicy().walking;
    }

    _motionPolicy() {
        return getMotionPolicy({
            animations: this._settings.get_boolean('animations-enabled'),
            systemAnimations: this._shellSettings?.enable_animations ?? true,
            reduced: this._settings.get_boolean('reduced-motion'),
            quiet: this._settings.get_boolean('quiet-mode'),
            paused: this._settings.get_boolean('movement-paused'),
            roaming: this._settings.get_boolean('roaming-enabled'),
        });
    }

    _syncMotionPreferences() {
        if (this._shuttingDown || !this._settings || !this._behavior || !this._pet)
            return;
        const policy = this._motionPolicy();
        this._behavior.setQuietMode(this._settings.get_boolean('quiet-mode'));
        this._behavior.setActionEnabled('walk', policy.walking);
        if (policy.paused)
            this._behavior.pause('movement');
        else
            this._behavior.resume('movement');
        this._pet.setAnimationsEnabled(policy.animated);
        this._syncIdleDialogues();
    }

    _handlePetClick() {
        if (this._shuttingDown)
            return false;
        if (this._dialogueSource === 'idle-invite' && this._idleInviteDialogue) {
            const dialogue = this._idleInviteDialogue;
            this._idleInviteDialogue = null;
            this._showDialogue(dialogue, 'idle');
            return false;
        }
        const snapshot = this._controller.getSnapshot();
        const intent = this._dialogue.handlePetClick({
            hasAgentTasks: snapshot.tasks.length > 0,
            enabled: this._settings.get_boolean('spontaneous-dialogue-enabled'),
            walkingAllowed: this._walkingAllowed(),
        });
        // Keep the existing question and its optional timeout untouched.
        if (intent.kind === 'keep-dialogue')
            return false;
        this._dialogueTimeout?.cancel();
        if (intent.kind === 'panel') {
            this._finishDialogue();
            this._pet.togglePanel();
            return true;
        }
        this._showDialogue(intent.dialogue, 'click');
        return true;
    }

    _syncIdleDialogues() {
        if (!this._settings || !this._idleDialogueMonitor)
            return;
        const enabled = this._settings.get_boolean('spontaneous-dialogue-enabled') &&
            this._settings.get_boolean('idle-dialogues-enabled') && !this._settings.get_boolean('quiet-mode');
        const intervals = [20, 10, 5];
        const minutes = intervals[this._settings.get_int('idle-dialogue-frequency')] ?? 10;
        this._idleDialogueMonitor.configure(enabled, minutes * 60 * 1000);
        if (!enabled && this._dialogueSource?.startsWith('idle'))
            this._finishDialogue();
    }

    _startIdleDialogue() {
        if (this._shuttingDown || !this._settings || Main.sessionMode.isLocked || Main.sessionMode.isGreeter ||
            Main.overview.visible || !this._behavior?.canStartIdleDialogue ||
            !this._settings.get_boolean('spontaneous-dialogue-enabled') ||
            !this._settings.get_boolean('idle-dialogues-enabled') || this._settings.get_boolean('quiet-mode'))
            return;
        const snapshot = this._controller?.getSnapshot();
        if (!snapshot || snapshot.state !== 'idle' || snapshot.tasks.length > 0)
            return;
        const dialogue = this._dialogue.start({source: 'idle', walkingAllowed: this._walkingAllowed()});
        if (!dialogue)
            return;
        // An idle invitation expires quietly. The actual question becomes
        // persistent only after the user chooses to open it.
        this._behavior.pause('dialogue');
        this._dialogueActive = true;
        this._dialogueSource = 'idle-invite';
        this._idleInviteDialogue = dialogue;
        this._pet.showMessage('Lúmen', 'Estou por aqui se quiser conversar.', false, [{
            label: 'Conversar',
            onClick: () => {
                if (this._dialogueSource !== 'idle-invite' || !this._idleInviteDialogue)
                    return;
                const current = this._idleInviteDialogue;
                this._idleInviteDialogue = null;
                this._showDialogue(current, 'idle');
            },
        }], '', {
            kind: 'casual',
            timeoutMs: 20000,
            onExpire: () => this._finishDialogue(false),
            onDismiss: () => this._finishDialogue(false),
        });
    }

    _showDialogue(dialogue, source) {
        this._behavior.pause('dialogue');
        this._dialogueActive = true;
        this._dialogueSource = source;
        this._idleInviteDialogue = null;
        if (Number.isFinite(dialogue.timeoutMs) && dialogue.timeoutMs > 0)
            this._dialogueTimeout.start(dialogue.timeoutMs);
        const actions = dialogue.choices.map(choice => ({label: choice.label, onClick: () => {
            const selected = this._dialogue.choose(choice.id);
            if (!selected)
                return;
            // A click reaction or a quick action may still be playing.
            // The explicit dialogue choice takes precedence over it.
            if (selected.behavior)
                this._behavior.cancelCurrent();
            this._finishDialogue();
            if (selected.behavior && this._motionPolicy().paused) {
                this._pet.showMessage('Lúmen', 'O movimento está pausado nas preferências.');
                return;
            }
            if (selected.behavior === 'walk' && !this._walkingAllowed()) {
                this._pet.showMessage('Lúmen', 'A caminhada está desativada.');
                return;
            }
            this._pet.showMessage('Lúmen', selected.reply);
            if (selected.behavior)
                this._behavior.requestAction(selected.behavior);
        }}));
        this._pet.showMessage(dialogue.title, dialogue.message, true, actions, '', {
            kind: 'question',
            dismissible: true,
            onDismiss: () => this._finishDialogue(false),
        });
    }

    _finishDialogue(hideBubble = true) {
        const wasActive = this._dialogueActive;
        this._dialogueActive = false;
        this._dialogueSource = null;
        this._idleInviteDialogue = null;
        this._dialogueTimeout?.cancel();
        this._dialogue?.cancel();
        this._behavior?.resume('dialogue');
        if (hideBubble && wasActive)
            this._pet?.hideMessage('local');
    }

    _onBehaviorAction(action) {
        if (this._shuttingDown || !this._pet || !this._walker)
            return;
        this._currentBehavior = action;
        if (!action) {
            this._walker.stop();
            this._pet.setAutonomousAction(null);
            return;
        }
        if (action.id === 'walk') {
            this._pet.setWalkSpeed(this._settings.get_int('walk-speed'));
            const started = this._walker.start({
                durationMs: action.durationMs,
                speed: this._settings.get_int('walk-speed'),
                roamAll: this._settings.get_boolean('roam-all-monitors'),
            });
            if (!started) {
                this._behavior?.cancelCurrent();
                return;
            }
            this._pet.setAutonomousAction({...action,
                animation: this._walker.direction === 'left' ? 'walk-left' : 'walk-right'});
            return;
        }
        this._walker.stop();
        this._pet.setAutonomousAction(action);
    }

    _updateFullscreenTracking() {
        this._pet?.addChrome();
    }

    _updateFullscreenBehavior() {
        if (this._shuttingDown || !this._behavior || !this._settings || !this._pet?.actor)
            return;
        const [x, y] = this._pet.actor.get_position();
        const visible = this._hasUsableMonitor && Main.layoutManager.monitors.length > 0 && shouldShowSprite({
            hideInFullscreen: this._settings.get_boolean('hide-in-fullscreen'),
            actorPosition: {x, y},
            displaySize: this._getDisplaySize(),
            monitors: Main.layoutManager.monitors,
            isFullscreen: index => global.display.get_monitor_in_fullscreen(index),
        });
        this._pet.setPresentationVisible(visible);
        if (visible)
            this._behavior.resume('fullscreen');
        else
            this._behavior.pause('fullscreen');
    }

    _reconcileMonitorLayout() {
        const monitors = Main.layoutManager.monitors;
        if (!this._pet?.actor || !monitors.length) {
            this._hasUsableMonitor = false;
            return;
        }

        if (!this._monitorLayout.hasMonitors)
            this._restorePosition();
        const displaySize = this._getDisplaySize();
        const size = getSpriteBounds(displaySize);
        const [x, y] = this._pet.actor.get_position();
        const position = getSpritePosition({x, y}, displaySize);
        const workArea = index => Main.layoutManager.getWorkAreaForMonitor(index);
        const result = this._monitorLayout.reconcile(position, size, monitors, workArea);
        this._hasUsableMonitor = Boolean(result);
        if (!result)
            return;
        const actor = getActorPosition(result, displaySize);
        this._pet.setPosition(actor.x, actor.y);
    }

    _restorePosition() {
        const monitors = Main.layoutManager.monitors;
        if (!monitors.length || !this._pet)
            return;

        const displaySize = this._getDisplaySize();
        const geometry = this._settings.get_string('position-monitor-geometry');
        const stored = {
            monitorIndex: this._settings.get_int('position-monitor'),
            x: this._settings.get_int('position-x'),
            y: this._settings.get_int('position-y'),
            monitorGeometry: geometry,
        };
        // Older settings stored the Shell actor origin. Convert once on the
        // next save. Avoid overwriting the saved geometry during startup or
        // a temporary monitor topology change.
        if (!geometry)
            Object.assign(stored, getSpritePosition(stored, displaySize));
        const restored = restoreStoredPosition(stored, getSpriteBounds(displaySize), monitors,
            Main.layoutManager.primaryMonitor, getSpritePoseOffset(this._pet.spriteState, displaySize));
        if (!restored)
            return;
        const actor = getActorPosition(restored, displaySize);
        this._pet.setPosition(actor.x, actor.y);
    }

    _savePosition(x, y) {
        if (!this._settings || !Main.layoutManager.monitors.length || !this._pet)
            return;

        const monitors = Main.layoutManager.monitors;
        const displaySize = this._getDisplaySize();
        const saved = normalizeSpritePositionForSave({x, y}, displaySize, this._pet.spriteState, monitors);
        if (!saved)
            return;

        if (saved.wasClamped) {
            this._pet.setPosition(saved.actor.x, saved.actor.y);
        }

        this._writePosition(saved);
        this._monitorLayout.markSaved();
        this._updateFullscreenBehavior();
    }

    _persistPosition(x, y) {
        if (!this._settings || !Main.layoutManager.monitors.length || !this._pet || this._restoringMonitors ||
            !this._monitorLayout.hasPendingMovement)
            return;
        const displaySize = this._getDisplaySize();
        const saved = getPositionPersistence(getSpritePosition({x, y}, displaySize),
            getSpriteBounds(displaySize), Main.layoutManager.monitors);
        if (!saved)
            return;
        this._writePosition(saved);
        this._monitorLayout.markSaved();
    }

    _writePosition(saved) {
        if (!this._settings || !saved)
            return;
        this._settings.set_int('position-monitor', saved.monitor.index);
        this._settings.set_int('position-x', saved.x);
        this._settings.set_int('position-y', saved.y);
        this._settings.set_string('position-monitor-geometry', getMonitorGeometryKey(saved.monitor));
    }
}
