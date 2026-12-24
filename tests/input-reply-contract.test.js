import {getAgentAdapter} from '../integrations/catalog.js';
import {defineAgentAdapter} from '../integrations/common/agent-adapter.js';
import {
    getInputRequestKey, MAX_INPUT_REPLY_CHARACTERS, reserveInputReply,
} from '../integrations/common/input-reply-contract.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

function rejected(result, reason) {
    assert(!result.ok && result.reason === reason, `expected ${reason}, got ${JSON.stringify(result)}`);
}

for (const source of ['codex_cli', 'claude_code'])
    assert(getAgentAdapter(source)?.can_reply_to_input === false, `${source} has no verified reply channel`);
const base = {id: 'fixture_agent', name: 'Fixture', events: [], capabilities: [], mapEvent: () => null};
assert(defineAgentAdapter(base).can_reply_to_input === false, 'new adapters default to no replies');
let invalid = false;
try {
    defineAgentAdapter({...base, can_reply_to_input: 'true'});
} catch (_error) {
    invalid = true;
}
assert(invalid, 'capability must be an explicit boolean');

// A synthetic host descriptor exercises the proposed contract without sending
// anything to an agent. The real catalog never enables this capability.
const adapter = {id: 'fixture_agent', can_reply_to_input: true};
const identity = {source: 'fixture_agent', connection_id: 'connection-a', session_id: 'session-a',
    task_id: 'turn-a', request_id: 'request-a'};
const request = {schema_version: 1, type: 'input_request', ...identity, purpose: 'clarification',
    status: 'pending', sensitive: false, deadline_ms: 2000, response: {type: 'text'}};
const command = {schema_version: 1, type: 'input_reply', ...identity, confirmed: true,
    answer: {type: 'text', text: 'Use the existing approach.'}};
const reservations = new Set();
const reserve = (changes = {}) => reserveInputReply({adapter, request, command, reservations, now_ms: 1000, ...changes});

rejected(reserve({adapter: getAgentAdapter('codex_cli')}), 'unsupported');
rejected(reserve({adapter: getAgentAdapter('claude_code')}), 'unsupported');
rejected(reserve({reservations: null}), 'missing_reservations');
rejected(reserve({now_ms: NaN}), 'invalid_clock');
rejected(reserve({now_ms: 2000}), 'expired');
rejected(reserve({request: {...request, deadline_ms: undefined}}), 'invalid_request');
rejected(reserve({adapter: {...adapter, id: 'other_agent'}}), 'invalid_request');
rejected(reserve({request: {...request, type: 'notification', kind: 'input_required'}}), 'invalid_request');
rejected(reserve({request: {...request, purpose: 'approval'}}), 'invalid_request');
rejected(reserve({request: {...request, purpose: 'unknown'}}), 'invalid_request');
rejected(reserve({request: {...request, status: 'resolved'}}), 'invalid_request');
rejected(reserve({request: {...request, sensitive: true}}), 'invalid_request');
rejected(reserve({request: {...request, sensitive: undefined}}), 'invalid_request');
rejected(reserve({request: {...request, response: {type: 'unknown'}}}), 'invalid_request');
rejected(reserve({command: {...command, confirmed: false}}), 'invalid_command');
rejected(reserve({command: {...command, confirmed: 'true'}}), 'invalid_command');
rejected(reserve({command: {...command, type: 'notification'}}), 'invalid_command');
rejected(reserve({command: {...command, approval: 'allow'}}), 'invalid_command');
for (const field of ['source', 'connection_id', 'session_id', 'task_id', 'request_id'])
    rejected(reserve({command: {...command, [field]: 'different'}}), 'identity_mismatch');
for (const text of ['', '  ', 'line\nbreak', 'x'.repeat(MAX_INPUT_REPLY_CHARACTERS + 1)])
    rejected(reserve({command: {...command, answer: {type: 'text', text}}}), 'invalid_answer');
assert(reservations.size === 0, 'rejected requests do not reserve or send');

assert(reserve().ok && reservations.has(getInputRequestKey(request)), 'confirmed matching reply is reserved');
rejected(reserve(), 'duplicate');
rejected(reserve({command: {...command, answer: {type: 'text', text: 'Different answer'}}}), 'duplicate');
const otherRequest = {...request, session_id: 'session-b'};
const otherCommand = {...command, session_id: 'session-b'};
assert(reserve({request: otherRequest, command: otherCommand}).ok && reservations.size === 2,
    'same request and task IDs in another session remain independent');
assert(reserve({request: {...request, connection_id: 'connection-b'},
    command: {...command, connection_id: 'connection-b'}}).ok,
    'IDs reused by a different verified host connection remain independent');
assert(getInputRequestKey({...identity, request_id: ''}) === null, 'missing request identity cannot be keyed');

const numericRequest = {...request, request_id: 7};
const numericCommand = {...command, request_id: 7};
const stringRequest = {...request, request_id: '7'};
const stringCommand = {...command, request_id: '7'};
assert(getInputRequestKey(numericRequest) !== getInputRequestKey(stringRequest), 'numeric and string IDs have distinct keys');
rejected(reserve({request: numericRequest, command: stringCommand}), 'identity_mismatch');
assert(reserve({request: numericRequest, command: numericCommand}).ok &&
    reserve({request: stringRequest, command: stringCommand}).ok, 'typed IDs reserve independently on the same connection');
rejected(reserve({request: numericRequest, command: numericCommand}), 'duplicate');
rejected(reserve({request: stringRequest, command: stringCommand}), 'duplicate');
for (const requestId of [7.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity])
    rejected(reserve({request: {...request, request_id: requestId}, command: {...command, request_id: requestId}}),
        'invalid_request');

const choiceRequest = {...request, request_id: 'choice', response: {
    type: 'choice', multiple: false, option_ids: ['one', 'two'],
}};
const choiceCommand = {...command, request_id: 'choice', answer: {type: 'choice', option_ids: ['one']}};
rejected(reserve({request: choiceRequest, command: {...choiceCommand,
    answer: {type: 'choice', option_ids: ['missing']}}}), 'invalid_answer');
rejected(reserve({request: choiceRequest, command: {...choiceCommand,
    answer: {type: 'choice', option_ids: ['one', 'two']}}}), 'invalid_answer');
assert(reserve({request: choiceRequest, command: choiceCommand}).ok, 'an offered choice is reserved');
const multiple = {...choiceRequest, request_id: 'multiple', response: {...choiceRequest.response, multiple: true}};
const multipleCommand = {...choiceCommand, request_id: 'multiple', answer: {type: 'choice', option_ids: ['one', 'two']}};
rejected(reserve({request: multiple, command: {...multipleCommand,
    answer: {type: 'choice', option_ids: ['one', 'one']}}}), 'invalid_answer');
assert(reserve({request: multiple, command: multipleCommand}).ok, 'multiple offered choices are reserved');
rejected(reserve({request: {...multiple, response: {...multiple.response, option_ids: ['one', 'one']}},
    command: multipleCommand}), 'invalid_request');

print('PASS: input reply capability, request correlation, confirmation, duplicate and permission guards');
