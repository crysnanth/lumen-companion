import {AnimationController} from '../gnome-extension/lib/animation-controller.js';
import {BehaviorController} from '../gnome-extension/lib/behavior-controller.js';
import {PetController} from '../gnome-extension/lib/pet-controller.js';
import {InteractionPolicy} from '../gnome-extension/lib/interaction-policy.js';
import {PresentationState} from '../gnome-extension/lib/presentation-state.js';
import {PetStateMachine} from '../gnome-extension/lib/state-machine.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

class Clock {
    now = 0;
    nextId = 1;
    timers = new Map();

    schedule = (delay, callback) => {
        const id = this.nextId++;
        this.timers.set(id, {at: this.now + delay, callback});
        return id;
    };

    cancel = id => this.timers.delete(id);

    advance(ms) {
        const end = this.now + ms;
        while (true) {
            const next = [...this.timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
            if (!next || next[1].at > end)
                break;
            this.now = next[1].at;
            this.timers.delete(next[0]);
            next[1].callback();
        }
        this.now = end;
    }
}

function setup() {
    const clock = new Clock();
    const frames = [];
    const actions = [];
    let controller;
    const presentation = new PresentationState();
    const interaction = new InteractionPolicy();
    const canOpenMenu = () => interaction.canOpenMenu() && presentation.allowsQuickActions;
    const animation = new AnimationController((state, index) => frames.push({at: clock.now, state, index}), undefined, {
        schedule: clock.schedule,
        cancel: clock.cancel,
        now: () => clock.now,
        onComplete: state => {
            presentation.complete(state);
            controller?.handleAnimationCompleted(state);
        },
    });
    const behavior = new BehaviorController(action => {
        actions.push(action?.id ?? null);
        animation.setAutonomousAction(action, presentation.agent);
    }, {
        schedule: (callback, delay) => clock.schedule(delay, callback),
        cancel: clock.cancel,
        now: () => clock.now,
        random: () => 0,
        minIdleMs: 100,
        maxIdleMs: 100,
        actions: [{id: 'wave', animation: 'waving', durationMs: 1000, weight: 1, cooldownMs: 5000}],
    });
    const view = {
        updatePanel: () => {},
        setBaseState: (state, resume = 'idle') => presentation.setBaseState(state, resume),
        setState: (state, resume = 'idle') => {
            view.setBaseState(state, resume);
            animation.setState(state, resume);
        },
        showMessage: () => {},
        hideMessage: () => {},
    };
    controller = new PetController(view, new PetStateMachine(() => clock.now), behavior);
    let eventNumber = 0;
    const event = (kind, task = 'task') => controller.handleEvent({
        schema_version: 1,
        source: 'codex_cli',
        session_id: 'session',
        task_id: task,
        kind,
        timestamp: new Date(Date.UTC(2026, 11, 24) + ++eventNumber * 1000).toISOString(),
    });
    const destroy = () => {
        controller.destroy();
        behavior.destroy();
        animation.destroy();
        assert(clock.timers.size === 0, 'all sources are removed');
    };
    return {clock, frames, actions, animation, behavior, controller, event, destroy, presentation,
        interaction, canOpenMenu, getBase: () => presentation.agent};
}

for (const entry of ['before-alert', 'during-alert', 'leave-during-alert']) {
    const sample = setup();
    if (entry !== 'during-alert')
        sample.behavior.setHovered(true);
    sample.event('approval_required');
    if (entry === 'during-alert')
        sample.behavior.setHovered(true);
    if (entry === 'leave-during-alert')
        sample.behavior.setHovered(false);
    assert(sample.frames.at(-1).state === 'approval_required' && !sample.behavior.hasActiveAction,
        `${entry}: the alert owns presentation`);
    sample.event('task_interrupted');
    if (entry === 'leave-during-alert') {
        assert(!sample.behavior.hasActiveAction && sample.frames.at(-1).state === 'idle',
            'leaving during the alert does not restore hover');
        sample.clock.advance(100);
        assert(sample.actions.at(-1) === 'wave', 'spontaneous actions can resume after the pointer leaves');
    } else {
        assert(sample.behavior._activeAction?.id === 'hover' && sample.frames.at(-1).state === 'looking' &&
            sample.behavior._timer === 0 && sample.getBase() === 'idle',
        `${entry}: a stationary pointer restores hover and the correct base state`);
        sample.clock.advance(60000);
        assert(!sample.actions.includes('wave'), `${entry}: no spontaneous action starts under the pointer`);
        sample.behavior.setHovered(false);
        assert(sample.frames.at(-1).state === 'idle' && sample.getBase() === 'idle',
            `${entry}: leaving hover restores idle instead of the old alert`);
    }
    sample.destroy();
}

for (const entry of ['hover-active', 'action-active']) {
    const sample = setup();
    if (entry === 'action-active')
        assert(sample.behavior.requestAction('wave'), 'a deliberate action starts');
    sample.behavior.setHovered(true);
    const priorActions = sample.actions.length;
    sample.behavior.setEnabled(false);
    assert(sample.behavior._activeAction?.id === 'hover' && sample.frames.at(-1).state === 'looking' &&
        sample.behavior._timer === 0, `${entry}: disabling autonomy preserves or restores manual hover`);
    if (entry === 'hover-active')
        assert(sample.actions.length === priorActions, 'an active hover is not interrupted and replayed');
    sample.behavior.setEnabled(true);
    sample.clock.advance(6000);
    assert(sample.behavior._activeAction?.id === 'hover' && sample.behavior._timer === 0,
        `${entry}: re-enabling autonomy does not schedule actions under the pointer`);
    sample.behavior.setHovered(false);
    assert(!sample.behavior.hasActiveAction && sample.frames.at(-1).state === 'idle',
        `${entry}: leaving restores idle`);
    sample.destroy();
}

{
    const sample = setup();
    sample.behavior.setHovered(true);
    sample.event('approval_required');
    sample.behavior.pause('drag');
    sample.behavior.pause('fullscreen');
    sample.event('task_interrupted');
    sample.behavior.resume('drag');
    assert(!sample.behavior.hasActiveAction && sample.behavior._timer === 0,
        'remaining pauses block hover and spontaneous behavior');
    sample.behavior.resume('fullscreen');
    assert(sample.behavior._activeAction?.id === 'hover' && sample.behavior._timer === 0,
        'the last pause restores stationary hover');
    sample.destroy();
}

{
    const sample = setup();
    sample.behavior.setHovered(true);
    sample.event('approval_required');
    sample.behavior.setEnabled(false);
    sample.event('task_interrupted');
    assert(sample.behavior._activeAction?.id === 'hover' && sample.behavior._timer === 0,
        'manual hover can return while spontaneous behavior is disabled');
    sample.behavior.setHovered(false);
    sample.clock.advance(60000);
    assert(!sample.actions.includes('wave') && sample.behavior._timer === 0,
        'disabling autonomy prevents spontaneous actions after hover leaves');
    sample.behavior.setEnabled(true);
    sample.clock.advance(100);
    assert(sample.actions.at(-1) === 'wave', 're-enabling autonomy rearms scheduling');
    sample.destroy();
}

{
    const sample = setup();
    sample.behavior.setHovered(true);
    sample.event('task_completed');
    assert(sample.frames.at(-1).state === 'completed' && !sample.behavior.hasActiveAction,
        'completion takes priority over stationary hover');
    sample.clock.advance(499);
    assert(sample.frames.at(-1).state === 'completed' && sample.behavior._timer === 0,
        'hover and idle scheduling wait for the completion animation');
    sample.clock.advance(1);
    assert(sample.frames.at(-1).state === 'looking' && sample.behavior._activeAction?.id === 'hover',
        'hover returns after the completion animation finishes');
    sample.destroy();
}

{
    const sample = setup();
    sample.behavior.setHovered(true);
    sample.event('task_completed');
    const stale = sample.clock.timers.get(sample.animation._sourceId).callback;
    sample.event('approval_required', 'new-task');
    stale();
    sample.clock.advance(1000);
    assert(sample.frames.at(-1).state === 'approval_required' && !sample.behavior.hasActiveAction,
        'a new alert invalidates the pending completion and blocks hover');
    sample.event('task_interrupted', 'new-task');
    assert(sample.behavior._activeAction?.id === 'hover', 'hover returns only after the new alert clears');
    sample.destroy();
}

{
    const sample = setup();
    // Both pointer and keyboard use the same menu guard in PetView.
    sample.behavior.setHovered(true, 'left');
    assert(sample.canOpenMenu(), 'quick menu is available while hovering idle');
    sample.event('approval_required');
    assert(!sample.canOpenMenu(), 'the alert owns presentation and blocks the quick menu');
    sample.event('task_interrupted');
    assert(sample.behavior._activeAction?.id === 'hover' && sample.presentation.agent === 'idle' &&
        sample.presentation.presented === 'idle' && sample.canOpenMenu(),
    'resolving an alert restores the menu while stationary hover is active');
    sample.behavior.setHovered(false);
    assert(sample.canOpenMenu(), 'leaving hover does not retain the old alert guard');
    sample.behavior.setHovered(true, 'right');
    sample.event('task_completed', 'completion-task');
    assert(!sample.canOpenMenu(), 'completion blocks quick actions until its animation finishes');
    sample.clock.advance(500);
    assert(sample.presentation.presented === 'idle' && sample.canOpenMenu(),
        'completion releases the guard and restores hover');
    sample.event('approval_required', 'new-task');
    sample.presentation.complete('completed');
    assert(sample.presentation.presented === 'approval_required' && !sample.canOpenMenu(),
        'a stale completion cannot release a newer alert');
    sample.event('task_interrupted', 'new-task');
    sample.interaction.enabled = false;
    assert(!sample.canOpenMenu(), 'disabled interactions still block both menu entry paths');
    sample.destroy();
}

print('PASS: stationary hover recovers after alerts, pauses and completion without competing with agents');
