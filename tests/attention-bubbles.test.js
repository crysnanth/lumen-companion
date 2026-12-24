import {AgentSessionLabels, getAgentName, getAttentionPresentation} from '../gnome-extension/lib/agent-attention.js';
import {BehaviorController} from '../gnome-extension/lib/behavior-controller.js';
import {PetController} from '../gnome-extension/lib/pet-controller.js';
import {formatPanelSnapshot} from '../gnome-extension/lib/pet-panel-formatter.js';
import {PetStateMachine} from '../gnome-extension/lib/state-machine.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

const labels = new AgentSessionLabels();
const firstLabel = labels.label('codex', 'private-session-a');
assert(firstLabel === labels.label('codex_cli', 'private-session-a'), 'legacy source shares session identity');
assert(firstLabel !== labels.label('codex_cli', 'private-session-b') &&
    firstLabel !== labels.label('claude_code', 'private-session-a'), 'sessions and sources have distinct labels');
labels.retain([{source: 'codex_cli', session_id: 'private-session-a'}]);
assert(labels.label('codex_cli', 'private-session-a') === firstLabel, 'remaining sessions keep their label');
assert(labels.label('codex_cli', 'private-session-b') !== firstLabel, 'removed labels cannot identify another session');
assert(getAgentName('unknown-private-source') === 'Agente' &&
    getAttentionPresentation('unknown-private-source', 'input_required').guidance.includes('aplicativo ou terminal'),
    'unknown sources receive generic guidance without trusting the source as a window identity');
assert(getAttentionPresentation('codex_cli', 'working') === null, 'ordinary work is not an attention request');

let nextId = 0;
const timers = new Map();
const trace = [];
const behavior = new BehaviorController(action => trace.push(['action', action?.id ?? null]), {
    schedule: callback => {
        const id = ++nextId;
        timers.set(id, callback);
        return id;
    },
    cancel: id => timers.delete(id),
});
let bubble = null;
let panel = null;
const view = {
    updatePanel: snapshot => { panel = snapshot; },
    setState: state => trace.push(['state', state]),
    showMessage: (title, message, persistent, actions, metadata, options) => {
        bubble = {title, message, persistent, actions, metadata, options};
    },
    hideMessage: () => { bubble = null; },
};
const controller = new PetController(view, new PetStateMachine(() => 0), behavior);
const secret = 'PRIVATE_PROMPT_token=secret; command --secret';
const event = (kind, source, session, task, second) => ({
    schema_version: 1, kind, source, session_id: session, task_id: task,
    timestamp: `2026-12-24T12:00:0${second}Z`, title: secret, message: secret, tool_name: secret,
});
assert(behavior.requestAction('walk'), 'walking starts before the attention request');
controller.handleEvent(event('input_required', 'claude_code', 'private-session-a', 'private-task-a', 1));
const inputLabel = bubble.metadata;
const staleAction = bubble.actions[0].onClick;
assert(bubble.title.includes('Claude Code') && bubble.title.includes('Resposta necessária') && bubble.persistent &&
    bubble.actions.length === 1 && bubble.actions[0].label === 'Ver onde responder' && !behavior.hasActiveAction,
    'input interrupts walking and displays one persistent guidance action');
assert(!JSON.stringify(bubble).includes(secret) && !JSON.stringify(panel).includes(secret) &&
    !JSON.stringify(panel).includes('private-session-a') && !JSON.stringify(panel).includes('private-task-a'),
    'attention bubbles and panel never expose payload text or raw identity');
staleAction();
assert(bubble.message.includes('terminal ou à janela do Claude Code') && bubble.persistent,
    'guidance points to the original interface without sending a response');
controller.handleEvent(event('approval_required', 'codex_cli', 'private-session-b', 'private-task-b', 2));
const approvalLabel = bubble.metadata;
assert(bubble.title.includes('Codex CLI') && bubble.title.includes('Permissão necessária') &&
    approvalLabel !== inputLabel && bubble.options.kind === 'alert', 'approval wins and has a distinct session label');
const beforeStale = bubble;
staleAction();
assert(bubble === beforeStale, 'an action from the previous session cannot change the current alert');
controller.handleEvent(event('working', 'claude_code', 'private-session-a', 'private-task-a', 3));
assert(bubble.title.includes('Codex CLI') && bubble.metadata === approvalLabel,
    'generic activity does not clear a pending request or change the selected alert');
const panelText = formatPanelSnapshot(panel, 320).text;
assert(panelText.includes('Codex CLI') && panelText.includes('Claude Code') && !panelText.includes(secret) &&
    !panelText.includes('private-session'), 'panel identifies both origins without exposing requests');
controller.handleEvent(event('idle', 'codex_cli', 'private-session-b', 'private-task-b', 4));
assert(bubble.title.includes('Claude Code') && bubble.metadata === inputLabel &&
    behaviorStatesRemainBlocked(), 'resolving one session reveals the other without resuming autonomy');
function behaviorStatesRemainBlocked() {
    return !behavior.canStartIdleDialogue && controller.getSnapshot().state === 'input_required';
}
controller.handleEvent(event('task_interrupted', 'claude_code', 'private-session-a', 'private-task-a', 5));
assert(!bubble && controller.getSnapshot().state === 'idle', 'the last correlated resolution clears the alert');
controller.handleEvent(event('approval_required', 'codex_cli', 'private-session-c', 'shared-task', 6));
const olderLabel = bubble.metadata;
controller.handleEvent(event('approval_required', 'codex_cli', 'private-session-d', 'shared-task', 7));
const newerAction = bubble.actions[0].onClick;
assert(bubble.metadata !== olderLabel && panel.tasks.length === 2,
    'two sessions from the same source remain distinct even with the same task ID');
controller.handleEvent(event('idle', 'codex_cli', 'private-session-d', 'shared-task', 8));
assert(bubble.metadata === olderLabel && panel.tasks.length === 1 && !behavior.canStartIdleDialogue,
    'resolving the newest session restores the older pending request');
const olderBubble = bubble;
newerAction();
assert(bubble === olderBubble, 'a resolved session cannot open guidance for another session');
controller.handleEvent(event('idle', 'codex_cli', 'private-session-c', 'shared-task', 9));
assert(!bubble && controller.getSnapshot().state === 'idle', 'the second session resolves independently');
controller.handleEvent(event('input_required', secret, 'private-session-e', 'private-task-e', 1));
assert(bubble.title.startsWith('Agente') && !JSON.stringify(bubble).includes(secret),
    'an unrecognized source cannot inject its name into the attention bubble');
bubble.actions[0].onClick();
assert(bubble.message.includes('aplicativo ou terminal do agente'), 'unknown sources receive safe guidance');
controller.destroy();
behavior.destroy();
assert(timers.size === 0, 'teardown cancels all behavior sources');
print('PASS: private attention guidance, correlated sessions, priority, stale actions and teardown');
