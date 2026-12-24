import {ShellDragGesture} from '../gnome-extension/lib/shell-drag-gesture.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

const calls = [];
const draggable = {
    fakeRelease: () => calls.push('release-press'),
    _cancelDrag: time => calls.push(['cancel-drag', time]),
    _ungrabEvents: () => calls.push('ungrab-modal'),
};
const gesture = new ShellDragGesture();
gesture.press(draggable);
gesture.cancel(10);
gesture.cancel(11);
assert(calls.length === 1 && calls[0] === 'release-press',
    'disabling before the drag threshold releases the press grab once');
assert(!gesture.finish(draggable), 'an old drag-end cannot complete a canceled press');

gesture.press(draggable);
gesture.begin(draggable);
gesture.cancel(20);
gesture.cancel(21);
assert(calls.length === 3 && calls[1][0] === 'cancel-drag' && calls[1][1] === 20 &&
    calls[2] === 'ungrab-modal', 'canceling an active drag stops Shell DND and releases its modal grab once');
gesture.press(draggable);
assert(!gesture.finish(draggable), 'a late drag-end cannot clear a newer press');
gesture.release(draggable);
gesture.cancel(30);
assert(calls.length === 3, 'an ordinary release leaves no grab to cancel');

gesture.press(draggable);
gesture.begin(draggable);
assert(gesture.finish(draggable) && !gesture.finish(draggable), 'a normal drag finishes once');
const failing = {
    _cancelDrag: () => { throw new Error('Shell cancellation failed'); },
    _ungrabEvents: () => calls.push('ungrab-after-error'),
};
gesture.press(failing);
gesture.begin(failing);
let failed = false;
try {
    gesture.cancel(40);
} catch (_error) {
    failed = true;
}
gesture.cancel(41);
assert(failed && calls.at(-1) === 'ungrab-after-error' && !gesture.finish(failing),
    'an error still releases the modal grab and invalidates the gesture');
print('PASS: Shell drag press, cancellation, modal release and stale callbacks');
