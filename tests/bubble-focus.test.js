import {getBubbleFocusOrder, nextBubbleFocusIndex, nextBubbleFocusTarget} from '../gnome-extension/lib/bubble-focus.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

const actor = {id: 'text', visible: true, can_focus: true};
const close = {id: 'close', visible: true, can_focus: true};
const actions = ['walk', 'pet', 'later'].map(id => ({
    id, visible: true, can_focus: true, contains: target => target?.parent === id,
}));
for (const withClose of [true, false]) {
    close.visible = withClose;
    const order = getBubbleFocusOrder(actor, close, actions);
    const expected = withClose ? ['text', 'close', 'walk', 'pet', 'later'] : ['text', 'walk', 'pet', 'later'];
    assert(order.map(item => item.id).join(',') === expected.join(','), 'visible controls follow the text');
    let focused = actor;
    for (let i = 1; i <= order.length; i++) {
        focused = nextBubbleFocusTarget(order, focused);
        assert(focused.id === expected[i % expected.length], 'Tab visits every control and returns to text');
    }
    for (let i = order.length - 1; i >= 0; i--) {
        focused = nextBubbleFocusTarget(order, focused, true);
        assert(focused.id === expected[i], 'Shift+Tab visits controls in reverse order');
    }
    assert(nextBubbleFocusTarget(order, {parent: 'pet'}).id === 'later',
        'a focused child resolves to its owning action');
}
actions[1].visible = false;
actions[2].can_focus = false;
const filtered = getBubbleFocusOrder(actor, close, actions);
assert(filtered.map(item => item.id).join(',') === 'text,walk', 'hidden and non-focusable actions are skipped');
assert(nextBubbleFocusIndex(0, 0) === -1 && nextBubbleFocusTarget([], null) === null, 'empty orders are safe');
print('PASS: bubble focus visits text, close and every visible action in both directions');
