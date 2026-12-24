import {AUTONOMOUS_ACTIONS, BehaviorController} from '../gnome-extension/lib/behavior-controller.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

class Clock {
    now = 0;
    nextId = 1;
    timers = new Map();
    scheduled = [];

    schedule = (callback, delay) => {
        const id = this.nextId++;
        this.timers.set(id, {callback, at: this.now + delay});
        this.scheduled.push({at: this.now, delay});
        assert(this.timers.size === 1, 'the behavior owns at most one pending source');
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

function create(options = {}) {
    const clock = new Clock();
    const events = [];
    const behavior = new BehaviorController(action => events.push({at: clock.now, action}), {
        schedule: clock.schedule,
        cancel: clock.cancel,
        now: () => clock.now,
        random: () => 0,
        minIdleMs: 100,
        maxIdleMs: 100,
        ...options,
    });
    return {clock, events, behavior};
}

const action = (id, weight, cooldownMs = 0, durationMs = 100) => ({id, weight, cooldownMs, durationMs});
assert(['look', 'wave', 'sit', 'stretch', 'sleep', 'walk'].every(id =>
    AUTONOMOUS_ACTIONS.some(item => item.id === id && item.spontaneous !== false)),
    'the default repertoire covers all requested spontaneous actions');

const weighted = create({minIdleMs: 100, maxIdleMs: 200, random: () => 0.5, actions: [
    {...action('a', 1), minDurationMs: 100, durationMs: 200},
    {...action('b', 3), minDurationMs: 100, durationMs: 200},
]});
weighted.behavior.start();
assert(weighted.clock.scheduled[0].delay === 150, 'idle intervals use the injected random source');
weighted.clock.advance(150);
assert(weighted.events[0].action.id === 'b' && weighted.events[0].action.durationMs === 150,
    'weighted selection and duration use the injected random source');
weighted.clock.advance(149);
assert(weighted.events.length === 1, 'the selected action stays active through its duration');
weighted.clock.advance(1);
assert(weighted.events.at(-1).action === null, 'the action ends at its selected duration');
weighted.behavior.destroy();

for (const [pick, expected] of [[0, 'a'], [0.249, 'a'], [0.25, 'b'], [0.999, 'b']]) {
    const sample = create({random: () => pick, actions: [action('zero', 0), action('a', 1), action('b', 3)]});
    sample.behavior.start();
    sample.clock.advance(100);
    assert(sample.events[0].action.id === expected, `weighted boundary ${pick} selects ${expected}`);
    sample.behavior.destroy();
}

const cooldown = create({actions: [action('a', 1, 10000)]});
cooldown.behavior.start();
cooldown.clock.advance(200);
assert([...cooldown.clock.timers.values()][0].at === 10100,
    'when all actions are cooling down the next source targets the earliest eligibility');
const scheduledCount = cooldown.clock.scheduled.length;
cooldown.clock.advance(9899);
assert(cooldown.clock.scheduled.length === scheduledCount && cooldown.events.length === 2,
    'cooldowns do not cause periodic wakeups');
cooldown.clock.advance(1);
assert(cooldown.events.at(-1).action.id === 'a', 'a single enabled action can run after its cooldown');
cooldown.behavior.destroy();

const repetition = create({actions: [action('a', 100), action('b', 1, 5000)]});
repetition.behavior.requestAction('b');
repetition.clock.advance(100);
repetition.events.length = 0;
repetition.clock.advance(400);
const started = repetition.events.filter(event => event.action).map(event => event.action.id);
assert(started.join(',') === 'a,a' && [...repetition.clock.timers.values()][0].at === 5000,
    'after two repeats the next choice waits for a different action, including its cooldown');
repetition.clock.advance(4500);
assert(repetition.events.at(-1).action.id === 'b', 'the alternative runs when its cooldown expires');
repetition.behavior.destroy();

const limited = create({random: () => 1, actions: [
    {...action('long', 1, 0, 120000), minDurationMs: 1},
]});
limited.behavior.start();
limited.clock.advance(100);
assert(limited.events[0].action.durationMs === 18000, 'spontaneous actions have a hard duration ceiling');
limited.clock.advance(18000);
assert(limited.events.at(-1).action === null, 'the hard ceiling ends the action');
assert(limited.behavior.requestAction('long') && limited.events.at(-1).action.durationMs === 18000,
    'manual actions also respect the duration ceiling');
limited.behavior.destroy();

const context = create({actions: [action('walk', 1), {...action('pet', 1), spontaneous: false}]});
context.behavior.start();
const staleIdle = [...context.clock.timers.values()][0].callback;
context.behavior.setQuietMode(true);
staleIdle();
assert(context.events.length === 0 && context.clock.timers.size === 0 &&
    !context.behavior.requestAction('walk'), 'quiet mode stops walking and excludes manual-only actions from idle');
context.behavior.setQuietMode(false);
assert(context.clock.timers.size === 1 && context.behavior.requestAction('walk'),
    'leaving quiet mode rearms idle and a deliberate walk can replace it');
const actionTimer = [...context.clock.timers.keys()][0];
context.behavior.setFrequency(2);
assert([...context.clock.timers.keys()][0] === actionTimer, 'changing frequency keeps the active action deadline');
context.behavior.setQuietMode(true);
assert(context.events.at(-1).action === null && context.clock.timers.size === 0,
    'quiet mode immediately stops an active walk');
context.behavior.setQuietMode(false);
context.behavior.pause('fullscreen');
context.behavior.pause('roaming');
context.behavior.resume('fullscreen');
assert(context.clock.timers.size === 0 && !context.behavior.requestAction('pet'),
    'a remaining context pause blocks every action');
context.behavior.resume('roaming');
assert(context.clock.timers.size === 1 && context.behavior.requestAction('pet'),
    'manual-only actions are available after all pauses clear');
context.behavior.setAgentState('approval_required');
assert(context.events.at(-1).action === null && context.clock.timers.size === 0,
    'agent attention immediately cancels a manual or spontaneous action');
context.behavior.destroy();
assert(context.clock.timers.size === 0, 'destroy removes the final source');

const settings = create({actions: [action('a', 1)]});
settings.behavior.start();
const oldIdle = [...settings.clock.timers.values()][0].callback;
for (let i = 0; i < 5; i++) {
    settings.behavior.setFrequency(2);
    settings.behavior.setQuietMode(true);
    assert([...settings.clock.timers.values()][0].at === 60000, 'quiet mode uses the longer interval');
    settings.behavior.setQuietMode(false);
    assert([...settings.clock.timers.values()][0].at === 10000, 'normal frequency returns after quiet mode');
    settings.behavior.setEnabled(false);
    assert(settings.clock.timers.size === 0, 'disabling removes the pending source');
    settings.behavior.setEnabled(true);
}
oldIdle();
assert(settings.events.length === 0 && settings.clock.timers.size === 1,
    'a canceled source cannot affect later settings or duplicate timers');
const afterDestroy = [...settings.clock.timers.values()][0].callback;
settings.behavior.destroy();
afterDestroy();
assert(settings.events.length === 0 && settings.clock.timers.size === 0,
    'a dispatched callback cannot revive a destroyed controller');

function seededTrace(seed) {
    const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 0x100000000;
    };
    const sample = create({random, minIdleMs: 100, maxIdleMs: 200,
        actions: [action('a', 1, 500), action('b', 3, 500), action('c', 2, 500)]});
    sample.behavior.start();
    sample.clock.advance(10000);
    sample.behavior.destroy();
    return sample.events.filter(event => event.action).map(event => `${event.at}:${event.action.id}`).join(',');
}
assert(seededTrace(42) === seededTrace(42) && seededTrace(42) !== seededTrace(99),
    'a seeded source reproduces the same schedule and different seeds vary it');

print('PASS: deterministic idle weights, intervals, duration bounds, cooldowns, context and timer lifecycle');
