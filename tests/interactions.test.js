import {BehaviorController} from '../gnome-extension/lib/behavior-controller.js';
import {getGazeDirection, InteractionPolicy} from '../gnome-extension/lib/interaction-policy.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

const policy = new InteractionPolicy();
const click = (time, x = 10, y = 10) => policy.acceptPointerClick({time, x, y, interval: 250, distance: 5});
assert(click(1000), 'first pointer click is accepted');
assert(!click(1100, 12, 11) && !click(1200, 12, 11), 'repeated clicks in the double-click interval are ignored');
assert(click(1500), 'a later click is accepted');
assert(click(1550, 30), 'a click at a different location is accepted');
assert(click(0xfffffff0, 50) && !click(10, 50), 'event timestamp wrap preserves the click interval');
assert(policy.beginDrag() && !policy.canClick() && !policy.canOpenMenu(), 'drag owns input');
policy.endDrag();
assert(!policy.canClick(), 'release cannot activate the button before the drag guard is released');
policy.beginDrag();
policy.releaseClickGuard();
assert(!policy.canClick(), 'an old release cannot clear a new drag guard');
policy.endDrag();
policy.releaseClickGuard();
assert(policy.canClick() && policy.canOpenMenu(), 'input recovers after drag cleanup');
policy.menuOpen = true;
assert(!policy.canClick() && !policy.beginDrag() && !policy.canOpenMenu(), 'a menu owns input');
policy.menuOpen = false;
policy.enabled = false;
assert(!policy.canClick() && !policy.beginDrag() && !policy.canOpenMenu(), 'disabled interactions reject input');
assert(policy.canClick(1, {keyboard: true}) && policy.canOpenMenu({keyboard: true}) && !policy.beginDrag(),
    'keyboard access remains available when pointer interactions are disabled');
policy.enabled = true;
policy.visible = false;
assert(!policy.canClick() && !policy.beginDrag() && !policy.canOpenMenu(), 'hidden interactions reject input');
assert(getGazeDirection(100, 100, 100) === 'left' &&
    getGazeDirection(150, 100, 100) === 'center' &&
    getGazeDirection(200, 100, 100) === 'right' &&
    getGazeDirection(100, 0, 0) === 'center' &&
    getGazeDirection(NaN, 0, 100) === 'center', 'gaze follows the cursor and handles invalid geometry');

let nextId = 1;
const timers = new Map();
const actions = [];
const behavior = new BehaviorController(action => actions.push(action ? `${action.id}:${action.animation}` : null), {
    schedule: (callback, delay) => {
        const id = nextId++;
        timers.set(id, {callback, delay});
        return id;
    },
    cancel: id => timers.delete(id),
    now: () => 0,
    random: () => 0,
});
behavior.start();
behavior.setHovered(true, 'left');
assert(actions.at(-1) === 'hover:gaze-left' && timers.size === 0, 'hover cancels idle scheduling');
const count = actions.length;
behavior.setHovered(true, 'left');
assert(actions.length === count, 'unchanged direction does not restart animation');
behavior.setHovered(true, 'right');
assert(actions.at(-1) === 'hover:gaze-right', 'direction updates while the pointer remains over the pet');
assert(behavior.requestAction('pet') && actions.at(-1) === 'pet:patted',
    'a quick action replaces hover');
assert(!behavior.requestAction('sit'), 'a second action cannot replace a deliberate action');
behavior.setAgentState('approval_required');
assert(actions.at(-1) === null && timers.size === 0, 'urgent agent state cancels the interaction');
assert(!behavior.requestAction('pet') && !behavior.requestReaction('wave'), 'urgent state rejects manual feedback');
behavior.setAgentState('idle');
assert(actions.at(-1) === 'hover:gaze-right', 'a stationary pointer recovers its direction after the alert');
behavior.pause('drag');
assert(actions.at(-1) === null && timers.size === 0, 'drag interrupts hover and scheduling');
assert(!behavior.requestReaction('wave') && !behavior.requestAction('sit'), 'drag blocks reactions and actions');
behavior.resume('drag');
assert(actions.at(-1) === 'hover:gaze-right', 'drag release restores stationary hover');
behavior.pause('panel');
assert(behavior.requestReaction('wave') && actions.at(-1) === 'wave:waving',
    'click feedback can play while the panel is open');
assert(!behavior.requestReaction('pet'), 'feedback does not replace a running action');
behavior.pause('fullscreen');
assert(!behavior.requestReaction('wave'), 'fullscreen blocks click feedback');
behavior.destroy();
assert(timers.size === 0, 'destroy removes all behavior sources');
print('PASS: pointer, drag, contextual input, gaze, feedback, priority and cleanup');
