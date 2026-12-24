import {canReplaceBubble, normalizeBubbleMessage, sameBubbleMessage, sanitizeBubbleText} from '../gnome-extension/lib/bubble-message.js';
import {DialogueController} from '../gnome-extension/lib/dialogue-controller.js';
import {PetController} from '../gnome-extension/lib/pet-controller.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

assert(sanitizeBubbleText(' a\r\nb\u0000c\u202E ', 20) === 'a\nb c',
    'control and directional override characters are removed while line breaks remain');
const unicode = sanitizeBubbleText('🙂'.repeat(10), 4);
assert(Array.from(unicode).length === 4 && unicode.endsWith('…'), 'limits preserve Unicode code points');
const casual = normalizeBubbleMessage({title: 'Oi', message: 'Olá'});
assert(!casual.persistent && casual.dismissible && casual.kind === 'casual', 'casual speech may expire or close');
for (const kind of ['question', 'alert', 'error']) {
    const message = normalizeBubbleMessage({kind, persistent: false, dismissible: true});
    assert(message.persistent && !message.dismissible, `${kind} cannot disappear automatically or be dismissed`);
}
const localQuestion = normalizeBubbleMessage({kind: 'question', dismissible: true, onDismiss: () => {}});
assert(!canReplaceBubble(localQuestion, 'local', 'local') && canReplaceBubble(localQuestion, 'local', 'agent'),
    'local feedback cannot overwrite a question, while agent presentation can preempt it');
assert(!canReplaceBubble(normalizeBubbleMessage({kind: 'alert'}), 'agent', 'local'),
    'local messages cannot replace persistent agent attention');
let dismissed = 0;
const question = normalizeBubbleMessage({kind: 'question', dismissible: true, onDismiss: () => dismissed++,
    actions: [{label: 'Escolher', onClick: () => {}}, {label: 'Inválido'}, null,
        {label: 'Extra', onClick: () => {}}]});
assert(question.persistent && question.dismissible && question.actions.length === 1,
    'a local question can be explicitly cancelled and actions are bounded and validated');
question.onDismiss();
assert(dismissed === 1, 'dismissal invokes the local cancellation handler');
const alert = normalizeBubbleMessage({kind: 'alert', dismissible: true, onDismiss: () => dismissed++,
    title: 'A'.repeat(200), message: 'M'.repeat(1000), metadata: 'S'.repeat(300)});
assert(sameBubbleMessage(alert, normalizeBubbleMessage({kind: 'alert', dismissible: true,
    title: 'A'.repeat(200), message: 'M'.repeat(1000), metadata: 'S'.repeat(300)})) &&
    !sameBubbleMessage(alert, casual), 'unchanged persistent messages can retain the reading position');
assert(!alert.dismissible && !alert.onDismiss && alert.title.length === 80 &&
    alert.message.length === 600 && alert.metadata.length === 180, 'agent alerts remain owned by the source and text is bounded');

let now = 0;
const dialogue = new DialogueController({now: () => now});
const scene = dialogue.start();
now += 60 * 60 * 1000;
assert(scene.timeoutMs === null && dialogue.choose('pet')?.behavior === 'pet',
    'local questions remain answerable until explicit choice or dismissal');

const shown = [];
const controller = new PetController({
    updatePanel: () => {}, setState: () => {}, hideMessage: () => {},
    showMessage: (title, message, persistent, actions, metadata, options) =>
        shown.push(normalizeBubbleMessage({title, message, persistent, actions, metadata, ...options})),
});
let sequence = 0;
for (const [kind, expected] of [['approval_required', 'alert'], ['input_required', 'question'],
    ['task_failed', 'error'], ['task_completed', 'casual']]) {
    controller.handleEvent({schema_version: 1, source: 'codex_cli', session_id: 's',
        task_id: `task-${sequence}`, kind, timestamp: new Date(1700000000000 + sequence++ * 1000).toISOString()});
    assert(shown.at(-1).kind === expected, `${kind} selects the corresponding presentation`);
    if (expected !== 'casual')
        assert(shown.at(-1).persistent && !shown.at(-1).dismissible, 'agent attention cannot be dismissed locally');
    // Resolve the previous task before sending the next state.
    controller.handleEvent({schema_version: 1, source: 'codex_cli', session_id: 's',
        task_id: `task-${sequence - 1}`, kind: 'task_interrupted',
        timestamp: new Date(1700000000000 + sequence * 1000 - 500).toISOString()});
}
controller.destroy();

// An unrelated terminal event must not clear a local question. A real
// agent alert takes ownership, and subsequent idle clears that alert.
let visible = {owner: 'local', message: localQuestion};
const ownedController = new PetController({
    updatePanel: () => {}, setState: () => {},
    showMessage: (title, message, persistent, actions, metadata, options) => {
        if (canReplaceBubble(visible?.message, visible?.owner, options.owner))
            visible = {owner: options.owner, message: normalizeBubbleMessage({title, message, persistent,
                actions, metadata, ...options})};
    },
    hideMessage: owner => { if (visible?.owner === owner) visible = null; },
});
const event = {schema_version: 1, source: 'codex_cli', session_id: 'session', task_id: 'task',
    timestamp: '2026-12-24T12:00:00Z'};
ownedController.handleEvent({...event, kind: 'idle'});
assert(visible?.owner === 'local', 'an unrelated idle event leaves the local question visible');
ownedController.handleEvent({...event, task_id: 'other', kind: 'approval_required'});
assert(visible?.owner === 'agent' && visible.message.kind === 'alert', 'agent attention preempts the local question');
ownedController.handleEvent({...event, task_id: 'other', kind: 'task_interrupted', timestamp: '2026-12-24T12:00:01Z'});
assert(visible === null, 'resolving the agent alert clears only the agent message');
ownedController.destroy();
print('PASS: bubble sanitization, local cancellation, persistence and agent presentation types');
