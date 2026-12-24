// Messages are plain text. Keep untrusted agent payloads bounded and remove
// control characters that could alter the surrounding interface.
const KINDS = new Set(['casual', 'question', 'alert', 'error']);
const MAX_ACTIONS = 3;

export function sanitizeBubbleText(value, limit) {
    if (typeof value !== 'string')
        return '';
    const clean = value.replace(/[\u0000-\u0008\u000B-\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, ' ')
        .replace(/\r\n?/g, '\n').trim();
    const chars = Array.from(clean);
    if (chars.length <= limit)
        return clean;
    return chars.slice(0, Math.max(0, limit - 1)).join('') + '…';
}

export function normalizeBubbleMessage({title = '', message = '', metadata = '', actions = [],
    persistent = false, kind = null, dismissible = null, onDismiss = null} = {}) {
    const type = KINDS.has(kind) ? kind : persistent ? (actions?.length ? 'question' : 'alert') : 'casual';
    const lasting = Boolean(persistent) || type !== 'casual';
    const canDismiss = dismissible === null ? !lasting : Boolean(dismissible);
    // Agent alerts are resolved by their source. Only a local question with
    // an explicit cancellation handler can be dismissed by the user.
    const allowedDismiss = canDismiss && (!lasting || (type === 'question' && typeof onDismiss === 'function'));
    return {
        title: sanitizeBubbleText(title, 80),
        message: sanitizeBubbleText(message, 600),
        metadata: sanitizeBubbleText(metadata, 180),
        kind: type,
        persistent: lasting,
        dismissible: allowedDismiss,
        onDismiss: allowedDismiss && typeof onDismiss === 'function' ? onDismiss : null,
        actions: (Array.isArray(actions) ? actions : []).slice(0, MAX_ACTIONS).flatMap(action => {
            const label = sanitizeBubbleText(action?.label, 32).replace(/\s+/g, ' ');
            return label && typeof action?.onClick === 'function' ? [{label, onClick: action.onClick}] : [];
        }),
    };
}

// Repeated agent snapshots should not reset the reader's scroll position.
export function sameBubbleMessage(left, right) {
    if (!left || !right)
        return false;
    return ['title', 'message', 'metadata', 'kind', 'persistent', 'dismissible', 'onDismiss']
        .every(key => left[key] === right[key]) &&
        left.actions.length === right.actions.length && left.actions.every((action, index) =>
            action.label === right.actions[index].label && action.onClick === right.actions[index].onClick);
}

// A local question is only replaced by an agent presentation or an explicit
// local dismissal. Agent attention cannot be overwritten by local feedback.
export function canReplaceBubble(current, currentOwner, nextOwner) {
    if (!current?.persistent || currentOwner === nextOwner && currentOwner === 'agent')
        return true;
    if (currentOwner === 'agent' && nextOwner === 'local')
        return false;
    return !(currentOwner === 'local' && current.kind === 'question' && nextOwner === 'local');
}

export function getBubbleTimeoutMs(message, requested = null) {
    if (message?.persistent)
        return null;
    return Number.isFinite(requested) && requested > 0 ? Math.min(60000, Math.ceil(requested)) : 5000;
}
