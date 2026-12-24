import GLib from 'gi://GLib';

import {AnimationController} from '../gnome-extension/lib/animation-controller.js';
import {ANIMATION_MANIFEST} from '../gnome-extension/lib/animation-manifest.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

function wait(milliseconds) {
    const loop = new GLib.MainLoop(null, false);
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
        loop.quit();
        return GLib.SOURCE_REMOVE;
    });
    loop.run();
}

const frames = [];
const controller = new AnimationController((state, index) => {
    frames.push({state, index});
});

controller.setAnimationsEnabled(false);
controller.setState('working');
assert(frames.length === 1 && frames[0].index === 0,
    'disabled animation should show a single static frame');
wait(120);
assert(frames.length === 1,
    'looping state should not schedule frames when animation is disabled');

controller.setState('completed', 'working');
assert(frames.at(-1).state === 'completed' && frames.at(-1).index === 0,
    'completed state should use its static frame when animation is disabled');
wait(650);
assert(frames.at(-1).state === 'working' && frames.at(-1).index === 0,
    'completed state should still return to its resume state');
assert(frames.length === 3,
    'disabled animation should publish only state changes and completion resume');

controller.setAnimationsEnabled(true);
const countAfterEnabling = frames.length;
wait(300);
assert(frames.length > countAfterEnabling,
    'enabling animation should schedule frame updates');

controller.destroy();
const countAfterDestroy = frames.length;
wait(200);
assert(frames.length === countAfterDestroy,
    'destroy should remove the pending animation timer');

const longManifest = [...ANIMATION_MANIFEST, {
    id: 'test-long',
    files: ['a.png', 'b.png', 'c.png', 'd.png', 'e.png'],
    delays: [10, 10, 10, 10, 10],
    loop: true,
}];
const longFrames = [];
const longController = new AnimationController((_state, index) => longFrames.push(index), longManifest);
longController.setState('test-long');
wait(70);
assert(longFrames.length >= 6 && longFrames.includes(4),
    'manifest supports animations with more than four frames');
longController.destroy();
const staticFrames = [];
const staticController = new AnimationController((_state, index) => staticFrames.push(index), [
    ANIMATION_MANIFEST.find(animation => animation.id === 'idle'),
    {id: 'static-loop', files: ['only.png'], delays: [900], loop: true},
]);
staticController.setState('static-loop');
wait(100);
assert(staticFrames.length === 1, 'single-frame looping poses schedule no repeating timer');
staticController.destroy();
const walking = new AnimationController(() => {});
const walkAnimation = ANIMATION_MANIFEST.find(animation => animation.id === 'walk-right');
walking.setWalkSpeed(50);
const slowDelay = walking._frameDelay(walkAnimation, 0);
walking.setWalkSpeed(220);
assert(walking._frameDelay(walkAnimation, 0) < slowDelay,
    'walking frames follow the configured walking speed');
walking.setState('walk-right');
walking.setWalkSpeed(115);
walking.setState('idle');
walking.destroy();

// Simulate a source already dispatched by a nested main loop, including
// callbacks retained after cancellation and destruction during publication.
const pending = new Map();
const cancelled = [];
let nextSource = 1;
const scheduler = {
    schedule: (_delay, callback) => {
        const id = nextSource++;
        pending.set(id, callback);
        return id;
    },
    cancel: id => cancelled.push(id),
};
const published = [];
let lifecycle;
lifecycle = new AnimationController((state, index) => {
    published.push([state, index]);
    if (state === 'working' && index === 1)
        lifecycle.destroy();
}, ANIMATION_MANIFEST, scheduler);
lifecycle.setState('idle');
const oldIdle = pending.get(1);
lifecycle.setState('working');
const workingFrame = pending.get(2);
assert(cancelled.includes(1), 'changing state cancels its previous source');
oldIdle();
assert(published.length === 2, 'a stale callback cannot publish after a state change');
workingFrame();
assert(published.length === 3 && published[2][1] === 1, 'a live callback publishes the next frame');
assert(nextSource === 3, 'destroying during publication cannot schedule another source');
lifecycle.destroy();
lifecycle.setState('idle');
lifecycle.setAnimationsEnabled(true);
lifecycle.setWalkSpeed(100);
workingFrame();
assert(published.length === 3 && nextSource === 3,
    'repeated destruction, setters and dispatched callbacks remain inert');

const completionFrames = [];
const completion = new AnimationController((state, index) => completionFrames.push([state, index]),
    ANIMATION_MANIFEST, scheduler);
completion.setAnimationsEnabled(false);
completion.setState('completed', 'working');
const completionSource = nextSource - 1;
const completionCallback = pending.get(completionSource);
completion.destroy();
completion.destroy();
completionCallback();
assert(cancelled.includes(completionSource) && completionFrames.length === 1,
    'a dispatched completion cannot resume animation after destruction');

print('PASS: animation toggle, static states, completion resume and timer cleanup');
