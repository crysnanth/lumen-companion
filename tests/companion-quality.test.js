import {AutonomousWalker} from '../gnome-extension/lib/autonomous-walker.js';
import {BehaviorController} from '../gnome-extension/lib/behavior-controller.js';
import {getBubblePlacement} from '../gnome-extension/lib/bubble-position.js';
import {DialogueController} from '../gnome-extension/lib/dialogue-controller.js';
import {getMotionPolicy} from '../gnome-extension/lib/motion-policy.js';
import {PetController} from '../gnome-extension/lib/pet-controller.js';
import {shouldShowSprite} from '../gnome-extension/lib/sprite-geometry.js';
import {PetStateMachine} from '../gnome-extension/lib/state-machine.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

class Clock {
    now = 0;
    next = 1;
    timers = new Map();
    schedule = (callback, delay) => {
        const id = this.next++;
        this.timers.set(id, {at: this.now + delay, callback});
        return id;
    };
    cancel = id => this.timers.delete(id);
    advance(ms) {
        const end = this.now + ms;
        while (true) {
            const next = [...this.timers].sort((a, b) => a[1].at - b[1].at)[0];
            if (!next || next[1].at > end)
                break;
            this.now = next[1].at;
            this.timers.delete(next[0]);
            next[1].callback();
        }
        this.now = end;
    }
}

const clock = new Clock();
const monitors = [
    {index: 0, x: 0, y: 0, width: 800, height: 600},
    {index: 1, x: 800, y: 0, width: 800, height: 600},
];
const size = {width: 96, height: 96};
let position = {x: 680, y: 180};
let displayed = null;
let panel = null;
let behavior;
const walker = new AutonomousWalker({
    getPosition: () => position,
    setPosition: (x, y) => { position = {x, y}; },
    getSize: () => size,
    getMonitors: () => monitors,
    getWorkAreaForMonitor: index => monitors[index],
    schedule: clock.schedule, cancel: clock.cancel, now: () => clock.now,
});
behavior = new BehaviorController(action => {
    if (action?.id === 'walk')
        walker.start({durationMs: action.durationMs, speed: 200, roamAll: true, direction: 'right'});
    else
        walker.stop();
}, {schedule: clock.schedule, cancel: clock.cancel, now: () => clock.now, random: () => 0,
    minIdleMs: 1000000, maxIdleMs: 1000000});
const controller = new PetController({
    updatePanel: value => { panel = value; },
    setState: value => { displayed = value; },
    showMessage: () => {}, hideMessage: () => {},
}, new PetStateMachine(() => clock.now), behavior);
const event = (kind, session, second) => ({schema_version: 1, source: 'codex_cli', session_id: session,
    task_id: 'task', kind, timestamp: `2026-12-24T12:00:0${second}Z`});

behavior.start();
assert(behavior.requestAction('walk'), 'a local walk starts');
clock.advance(850);
assert(position.x >= 800 && position.x < 860, 'the walk crosses the monitor seam at a bounded speed');
controller.handleEvent(event('approval_required', 'first', 1));
const stopped = {...position};
assert(displayed === 'approval_required' && !behavior.hasActiveAction, 'agent attention interrupts walking');
clock.advance(1000);
assert(position.x === stopped.x && position.y === stopped.y && clock.timers.size === 0,
    'no walking or idle polling continues during attention');
controller.handleEvent(event('input_required', 'second', 2));
controller.handleEvent(event('idle', 'first', 3));
assert(displayed === 'input_required' && panel.tasks.length === 1 && !behavior.requestAction('walk'),
    'resolving one session leaves the other in control');
behavior.pause('movement');
controller.handleEvent(event('idle', 'second', 4));
assert(displayed === 'idle' && !behavior.requestAction('walk') && clock.timers.size === 0,
    'movement pause survives the agent resolution');
behavior.resume('movement');
assert(behavior.requestAction('walk'), 'movement resumes only after the pause is lifted');
behavior.pause('fullscreen');
assert(!behavior.hasActiveAction && clock.timers.size === 0, 'fullscreen stops local movement and timers');
assert(!shouldShowSprite({hideInFullscreen: true, actorPosition: {x: 800, y: 100}, displaySize: 96,
    monitors, isFullscreen: index => index === 1}), 'the sprite is hidden on the fullscreen monitor');
const bubble = getBubblePlacement({petPosition: {x: 900, y: 180}, petSize: size, monitors,
    bubbleSize: {width: 300, height: 200}, getWorkArea: monitor => monitor});
assert(bubble.monitor.index === 1 && bubble.x >= 800 && bubble.x + bubble.width <= 1600,
    'a bubble stays on the destination monitor');
const dialogue = new DialogueController({now: () => clock.now});
const question = dialogue.start({source: 'click', walkingAllowed: false});
assert(question && !question.choices.some(choice => choice.behavior === 'walk') && !dialogue.choose('walk') &&
    dialogue.choose('pet'), 'local choices cannot start an unavailable walk');
assert(!getMotionPolicy({roaming: true, systemAnimations: false}).walking,
    'desktop motion restrictions block roaming');
controller.destroy();
behavior.destroy();
walker.destroy();
assert(clock.timers.size === 0, 'all sources are removed at teardown');
print('PASS: integrated companion movement, multi-agent priority, fullscreen, dialogue and cleanup');
