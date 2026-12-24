import {BehaviorController} from '../gnome-extension/lib/behavior-controller.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

class FakeClock {
    constructor() {
        this.now = 0;
        this.nextId = 1;
        this.timers = new Map();
    }

    schedule = (callback, delay) => {
        const id = this.nextId++;
        this.timers.set(id, {callback, at: this.now + delay});
        return id;
    };

    cancel = id => this.timers.delete(id);

    advance(milliseconds) {
        const end = this.now + milliseconds;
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

const clock = new FakeClock();
const actions = [];
const controller = new BehaviorController(action => actions.push(action?.id ?? null), {
    schedule: clock.schedule,
    cancel: clock.cancel,
    random: () => 0,
    now: () => clock.now,
    minIdleMs: 100,
    maxIdleMs: 100,
    actions: [
        {id: 'walk', animation: 'walk-right', durationMs: 300, weight: 1, cooldownMs: 500},
        {id: 'wave', animation: 'waving', durationMs: 200, weight: 1, cooldownMs: 500},
        {id: 'pet', animation: 'patted', durationMs: 180, weight: 1, cooldownMs: 500},
    ],
});

controller.start();
clock.advance(100);
assert(actions.join(',') === 'walk', 'an idle action starts after one scheduled delay');
controller.setAgentState('approval_required');
assert(actions.join(',') === 'walk,', 'urgent agent attention cancels the active behavior immediately');
assert(clock.timers.size === 0, 'urgent attention leaves no behavior timer pending');
clock.advance(1000);
assert(actions.length === 2, 'a canceled action does not fire again');

controller.setAgentState('idle');
clock.advance(100);
assert(actions.at(-1) === 'walk', 'autonomy resumes after the urgent event clears');
controller.pause();
assert(actions.at(-1) === null && clock.timers.size === 0, 'manual pause cancels action and timer');
controller.resume();
clock.advance(100);
assert(actions.at(-1) === 'wave', 'the cooldown skips the previous action on the next choice');
controller.pause('fullscreen');
controller.pause('panel');
controller.resume('panel');
assert(clock.timers.size === 0, 'clearing one pause reason does not override another');
controller.resume('fullscreen');
assert(clock.timers.size === 1, 'autonomy resumes only after every pause reason clears');
controller.pause('dialogue');
controller.setAgentState('working');
controller.setAgentState('idle');
assert(clock.timers.size === 0, 'an agent lifecycle cannot clear a pending dialogue pause');
controller.resume('dialogue');
assert(clock.timers.size === 1, 'ending a dialogue pause rearms autonomy after the agent becomes idle');
assert(controller.requestAction('pet'), 'a chosen dialogue action starts after autonomy resumes');
assert(clock.timers.size === 1, 'a manual action replaces the idle timer instead of orphaning it');
controller.destroy();
assert(clock.timers.size === 0, 'destroy removes the active action timer with no orphan remaining');

const hoverClock = new FakeClock();
const hoverActions = [];
const hoverController = new BehaviorController(action => hoverActions.push(action?.id ?? null), {
    schedule: hoverClock.schedule,
    cancel: hoverClock.cancel,
    now: () => hoverClock.now,
    minIdleMs: 100,
    maxIdleMs: 100,
});
hoverController.start();
hoverController.setHovered(true);
hoverClock.advance(5000);
assert(hoverActions.join(',') === 'hover' && hoverClock.timers.size === 0,
    'hover lasts while the pointer remains and does not schedule a fixed timeout');
hoverController.setHovered(false);
assert(hoverActions.join(',') === 'hover,' && hoverClock.timers.size === 1,
    'leaving immediately ends hover and rearms idle behavior');
hoverController.setHovered(true);
hoverController.setAgentState('approval_required');
hoverController.setHovered(false);
assert(hoverActions.at(-1) === null && hoverClock.timers.size === 0,
    'leaving cannot dismiss urgent agent state or rearm autonomy');
hoverController.setAgentState('idle');
hoverController.requestAction('sleep');
hoverController.setHovered(true);
hoverController.setHovered(false);
assert(hoverActions.at(-1) === 'sleep', 'hover cannot cancel a deliberate action');
hoverController.destroy();
assert(hoverClock.timers.size === 0, 'hover lifecycle leaves no timers on destruction');

const shutdownClock = new FakeClock();
let shutdownBehavior;
shutdownBehavior = new BehaviorController(action => {
    if (action)
        shutdownBehavior.destroy();
}, {
    schedule: shutdownClock.schedule,
    cancel: shutdownClock.cancel,
    now: () => shutdownClock.now,
    minIdleMs: 100,
    maxIdleMs: 100,
});
shutdownBehavior.start();
shutdownClock.advance(100);
shutdownBehavior.destroy();
assert(shutdownClock.timers.size === 0,
    'destroying during an action callback cannot leave an action timer');

// Agent states cancel the current action immediately. Only explicitly safe,
// stationary actions can resume after a fresh idle interval.
const recoveryClock = new FakeClock();
const recoveryActions = [];
const recovery = new BehaviorController(action => recoveryActions.push(action), {
    schedule: recoveryClock.schedule,
    cancel: recoveryClock.cancel,
    now: () => recoveryClock.now,
    random: () => 0,
    minIdleMs: 100,
    maxIdleMs: 100,
    actions: [
        {id: 'sit', animation: 'sitting', durationMs: 1000, weight: 1, cooldownMs: 5000,
            resumeAfterAgent: true},
        {id: 'walk', animation: 'walk-right', durationMs: 800, weight: 1, cooldownMs: 5000},
    ],
});
assert(recovery.requestAction('sit'), 'a stationary action can start');
const cancelledCompletion = [...recoveryClock.timers.values()][0].callback;
recoveryClock.advance(250);
recovery.setAgentState('working');
assert(recoveryActions.at(-1) === null && recoveryClock.timers.size === 0,
    'work immediately cancels the action and leaves no timer');
recovery.setAgentState('thinking');
recovery.setAgentState('approval_required');
recovery.setAgentState('input_required');
recovery.setAgentState('failed');
recovery.setAgentState('unknown_future_state');
assert(!recovery.requestAction('walk') && recoveryClock.timers.size === 0,
    'all non-idle states, including unknown ones, block autonomy');
recovery.setAgentState('idle');
recoveryClock.advance(100);
assert(recoveryActions.at(-1).id === 'sit' && recoveryActions.at(-1).durationMs === 750,
    'a safe stationary action resumes for its remaining duration after an idle interval');
cancelledCompletion();
assert(recoveryActions.at(-1).id === 'sit' && recoveryClock.timers.size === 1,
    'a dispatched callback from before interruption cannot end the resumed action');
recoveryClock.advance(749);
assert(recoveryActions.at(-1).id === 'sit', 'resumed action stays active for its remaining duration');
recoveryClock.advance(1);
assert(recoveryActions.at(-1) === null, 'resumed action ends at its original remaining duration');
recovery.destroy();

for (const interruption of ['pause', 'disable-action', 'disable-all', 'expiry', 'walking']) {
    const clock = new FakeClock();
    const seen = [];
    const behavior = new BehaviorController(action => seen.push(action), {
        schedule: clock.schedule,
        cancel: clock.cancel,
        now: () => clock.now,
        random: () => 0,
        minIdleMs: 100,
        maxIdleMs: 100,
        actions: [
            {id: 'sit', animation: 'sitting', durationMs: 1000, weight: 1, cooldownMs: 120000,
                resumeAfterAgent: true},
            {id: 'walk', animation: 'walk-right', durationMs: 800, weight: 1, cooldownMs: 120000},
        ],
    });
    behavior.requestAction(interruption === 'walking' ? 'walk' : 'sit');
    clock.advance(250);
    behavior.setAgentState('approval_required');
    if (interruption === 'pause')
        behavior.pause('drag');
    if (interruption === 'disable-action')
        behavior.setActionEnabled('sit', false);
    if (interruption === 'disable-all') {
        behavior.setEnabled(false);
        behavior.setEnabled(true);
    }
    if (interruption === 'expiry')
        clock.advance(60001);
    behavior.setAgentState('idle');
    if (interruption === 'pause')
        behavior.resume('drag');
    clock.advance(100);
    assert(!seen.some(action => action?.id === 'sit' && action.durationMs === 750),
        `${interruption} prevents an old stationary action from resuming`);
    assert(!seen.some(action => action?.id === 'walk' && action.durationMs === 550),
        'walking never resumes using a stale route');
    behavior.destroy();
    assert(clock.timers.size === 0, 'recovery leaves no timers on destruction');
}

const disabledClock = new FakeClock();
const disabledActions = [];
const disabled = new BehaviorController(action => disabledActions.push(action?.id ?? null), {
    schedule: disabledClock.schedule,
    cancel: disabledClock.cancel,
    now: () => disabledClock.now,
    random: () => 0,
    minIdleMs: 100,
    maxIdleMs: 100,
    actions: [{id: 'sit', animation: 'sitting', durationMs: 1000, weight: 1, cooldownMs: 5000}],
});
disabled.setActionEnabled('sit', false);
disabled.start();
disabledClock.advance(10000);
assert(disabledClock.timers.size === 0 && disabledActions.length === 0,
    'no source is scheduled while every action is disabled');
disabled.setActionEnabled('sit', true);
assert(disabledClock.timers.size === 1, 'enabling an action rearms idle scheduling');
const cancelledIdle = [...disabledClock.timers.values()][0].callback;
disabled.setActionEnabled('sit', false);
cancelledIdle();
assert(disabledClock.timers.size === 0 && disabledActions.length === 0,
    'disabling the last action cancels the pending idle source and ignores its callback');
disabled.setActionEnabled('sit', true);
disabledClock.advance(100);
assert(disabledActions.at(-1) === 'sit', 'the reenabled action can run');
disabled.setActionEnabled('sit', false);
assert(disabledActions.at(-1) === null && disabledClock.timers.size === 0,
    'disabling the active last action leaves no timer');
disabled.destroy();

print('PASS: autonomous action scheduling, priority interruption, cooldown, pause and cleanup');
