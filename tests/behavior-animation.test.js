import {AnimationController} from '../gnome-extension/lib/animation-controller.js';
import {BehaviorController} from '../gnome-extension/lib/behavior-controller.js';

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
    const animation = new AnimationController((state, index) => frames.push({at: clock.now, state, index}), undefined, {
        schedule: clock.schedule,
        cancel: clock.cancel,
        now: () => clock.now,
    });
    const behavior = new BehaviorController(action => animation.setAutonomousAction(action), {
        schedule: (callback, delay) => clock.schedule(delay, callback),
        cancel: clock.cancel,
        now: () => clock.now,
        random: () => 0,
        minIdleMs: 100,
        maxIdleMs: 100,
    });
    return {clock, frames, animation, behavior};
}

// Both the variable-duration spontaneous action and the manual reaction must
// remain visually active until their behavior deadline, allowing hover as soon
// as the action ends.
for (const [id, state, duration] of [['stretch', 'stretching', 2600], ['pet', 'patted', 1800]]) {
    const {clock, frames, animation, behavior} = setup();
    assert(behavior.requestAction(id, {manual: id === 'pet'}), `${id} starts`);
    const actualDuration = behavior._activeAction.durationMs;
    assert(actualDuration === (id === 'stretch' ? duration : 1800), `${id} has the selected duration`);
    clock.advance(actualDuration - 1);
    assert(frames.at(-1).state === state && behavior.hasActiveAction,
        `${id} remains visible through the action deadline`);
    assert(frames.filter(frame => frame.state === state).length >= 3, `${id} displays several frames`);
    behavior.setHovered(true);
    assert(frames.at(-1).state === state, `${id} keeps its presentation while active`);
    clock.advance(1);
    assert(frames.at(-2).state === 'idle' && frames.at(-1).state === 'looking' && behavior.hasActiveAction,
        `${id} ends and immediately accepts a pointer that remained over the pet`);
    behavior.setHovered(false);
    assert(frames.at(-1).state === 'idle' && !behavior.hasActiveAction,
        `${id} returns to idle after the pointer leaves`);
    behavior.setHovered(true);
    assert(frames.at(-1).state === 'looking' && behavior.hasActiveAction,
        `hover is accepted immediately after ${id}`);
    behavior.destroy();
    animation.destroy();
    assert(clock.timers.size === 0, `${id} cleanup removes all sources`);
}

// A longer random duration scales the entire sequence and interruptions win.
{
    const {clock, frames, animation, behavior} = setup();
    assert(behavior.requestAction('stretch'), 'manual stretch starts at its maximum duration');
    const stale = [...clock.timers.values()].map(timer => timer.callback);
    clock.advance(800);
    animation.setAnimationsEnabled(false);
    assert(frames.at(-1).state === 'stretching' && frames.at(-1).index === 0,
        'disabled animations show a static action pose');
    clock.advance(1600);
    animation.setAnimationsEnabled(true);
    assert(frames.at(-1).state === 'stretching' && frames.at(-1).index > 0,
        're-enabling uses the original action timeline');
    behavior.setAgentState('approval_required');
    assert(frames.at(-1).state === 'idle' && !behavior.hasActiveAction,
        'an agent interruption immediately ends the timed presentation');
    const count = frames.length;
    for (const callback of stale)
        callback();
    clock.advance(5000);
    assert(frames.slice(count).every(frame => frame.state === 'idle') && !behavior.hasActiveAction,
        'dispatched callbacks cannot revive an interrupted action');
    behavior.destroy();
    animation.destroy();
    assert(clock.timers.size === 0, 'interruption cleanup removes all sources');
}

print('PASS: behavior and animation share action deadlines, interruption and hover lifecycle');
