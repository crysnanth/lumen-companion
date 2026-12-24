// Proposed host-side command contract. This module has no transport and never
// sends a reply. Its request must come from a separately verified host channel,
// never from a v1 notification or a hook payload.
export const INPUT_REPLY_SCHEMA_VERSION = 1;
export const MAX_INPUT_REPLY_CHARACTERS = 500;

function record(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function identifier(value) {
    return typeof value === 'string' && value.length > 0 && value.length <= 128 &&
        value === value.trim() && !/[\u0000-\u001F\u007F]/.test(value);
}

function requestIdentifier(value) {
    // JSON-RPC permits integer and string IDs. Keep their types distinct and
    // reject numbers that JavaScript cannot represent without losing precision.
    return identifier(value) || Number.isSafeInteger(value);
}

function onlyKeys(value, keys) {
    return record(value) && Object.keys(value).every(key => keys.includes(key));
}

function validIdentity(value) {
    return record(value) && typeof value.source === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(value.source) &&
        identifier(value.connection_id) && identifier(value.session_id) && identifier(value.task_id) &&
        requestIdentifier(value.request_id);
}

/** A typed request ID is scoped to its host connection, source, session and task. */
export function getInputRequestKey(value) {
    return validIdentity(value)
        ? JSON.stringify([value.source, value.connection_id, value.session_id, value.task_id, value.request_id])
        : null;
}

function validResponseFormat(format) {
    if (!record(format))
        return false;
    if (format.type === 'text')
        return onlyKeys(format, ['type']);
    if (format.type !== 'choice' || !onlyKeys(format, ['type', 'multiple', 'option_ids']) ||
        typeof format.multiple !== 'boolean' || !Array.isArray(format.option_ids) ||
        format.option_ids.length < 1 || format.option_ids.length > 64)
        return false;
    return format.option_ids.every(identifier) && new Set(format.option_ids).size === format.option_ids.length;
}

function validAnswer(answer, format) {
    if (!record(answer) || answer.type !== format.type)
        return false;
    if (answer.type === 'text') {
        return onlyKeys(answer, ['type', 'text']) && typeof answer.text === 'string' &&
            answer.text.length <= MAX_INPUT_REPLY_CHARACTERS * 2 && answer.text.trim().length > 0 &&
            [...answer.text].length <= MAX_INPUT_REPLY_CHARACTERS &&
            !/[\u0000-\u001F\u007F]/.test(answer.text);
    }
    if (!onlyKeys(answer, ['type', 'option_ids']) || !Array.isArray(answer.option_ids) ||
        answer.option_ids.length < 1 || answer.option_ids.length > format.option_ids.length ||
        (!format.multiple && answer.option_ids.length !== 1))
        return false;
    return new Set(answer.option_ids).size === answer.option_ids.length &&
        answer.option_ids.every(id => format.option_ids.includes(id));
}

/**
 * Validate and reserve one explicitly confirmed reply in a trusted host.
 * The host must supply its own authenticated, current request and a per-host
 * reservation Set. A reservation is not a delivery acknowledgement.
 */
export function reserveInputReply({adapter, request, command, reservations, now_ms} = {}) {
    const fail = reason => ({ok: false, reason});
    if (adapter?.can_reply_to_input !== true)
        return fail('unsupported');
    if (!(reservations instanceof Set))
        return fail('missing_reservations');
    if (!Number.isFinite(now_ms) || now_ms < 0)
        return fail('invalid_clock');
    if (!onlyKeys(request, ['schema_version', 'type', 'source', 'connection_id', 'session_id', 'task_id', 'request_id',
        'purpose', 'status', 'sensitive', 'deadline_ms', 'response']) ||
        request.schema_version !== INPUT_REPLY_SCHEMA_VERSION || request.type !== 'input_request' ||
        request.purpose !== 'clarification' || request.status !== 'pending' || request.sensitive !== false ||
        (request.deadline_ms !== null && (!Number.isFinite(request.deadline_ms) || request.deadline_ms < 0)) ||
        !validResponseFormat(request.response))
        return fail('invalid_request');
    if (request.deadline_ms !== null && now_ms >= request.deadline_ms)
        return fail('expired');
    const key = getInputRequestKey(request);
    if (!key || adapter.id !== request.source)
        return fail('invalid_request');
    if (!onlyKeys(command, ['schema_version', 'type', 'source', 'connection_id', 'session_id', 'task_id', 'request_id',
        'confirmed', 'answer']) ||
        command.schema_version !== INPUT_REPLY_SCHEMA_VERSION || command.type !== 'input_reply' ||
        command.confirmed !== true || !validIdentity(command))
        return fail('invalid_command');
    if (getInputRequestKey(command) !== key)
        return fail('identity_mismatch');
    if (!validAnswer(command.answer, request.response))
        return fail('invalid_answer');
    if (reservations.has(key))
        return fail('duplicate');
    reservations.add(key);
    return {ok: true};
}
