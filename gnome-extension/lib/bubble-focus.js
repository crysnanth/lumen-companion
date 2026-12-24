// Keep keyboard navigation independent of Shell's default traversal through
// the scroll view, which may skip nested buttons.
export function nextBubbleFocusIndex(current, count, backwards = false) {
    if (!Number.isInteger(count) || count <= 0)
        return -1;
    if (!Number.isInteger(current) || current < 0 || current >= count)
        return backwards ? count - 1 : 0;
    return (current + (backwards ? -1 : 1) + count) % count;
}

export function getBubbleFocusOrder(root, close, actions) {
    return [root, ...(close?.visible && close.can_focus ? [close] : []),
        ...actions.filter(button => button.visible && button.can_focus)];
}

export function nextBubbleFocusTarget(order, focus, backwards = false) {
    // The root contains every descendant, so check the controls first.
    const index = order.findIndex((item, i) => i > 0 && (item === focus || (focus && item.contains?.(focus))));
    return order[nextBubbleFocusIndex(index >= 0 ? index : 0, order.length, backwards)] ?? null;
}
