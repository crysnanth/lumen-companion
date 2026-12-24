import {PetController} from '../gnome-extension/lib/pet-controller.js';
import {BehaviorController} from '../gnome-extension/lib/behavior-controller.js';
import {FAILED_TASK_TTL_MS, PetStateMachine} from '../gnome-extension/lib/state-machine.js';
import {formatPanelSnapshot} from '../gnome-extension/lib/pet-panel-formatter.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

const calls = [];
const behaviorStates = [];
const view = {
    updatePanel: snapshot => calls.push(['panel', snapshot.state, snapshot.source, snapshot.tasks]),
    setState: (state, resumeState) => calls.push(['state', state, resumeState]),
    showMessage: (title, message, persistent, actions, metadata) =>
        calls.push(['show', title, message, persistent, actions, metadata]),
    hideMessage: () => calls.push(['hide']),
};
const controller = new PetController(view, undefined, {
    setAgentState: state => behaviorStates.push(state),
});
const event = {
    schema_version: 1,
    source: 'codex_cli',
    session_id: 'controller-test',
    task_id: 'approval',
    kind: 'approval_required',
    title: 'Permissão necessária',
    message: 'Aguardando aprovação',
    timestamp: '2026-10-24T12:00:00Z',
};

controller.handleEvent(event);
assert(controller.getSnapshot().state === 'approval_required', 'approval is visible before preferences change');
assert(behaviorStates.at(-1) === 'approval_required', 'agent attention is sent to the behavior arbiter immediately');
assert(calls.some(call => call[0] === 'show' && call[1].includes('Codex CLI')),
    'agent attention identifies the source in the persistent bubble');
const approval = calls.find(call => call[0] === 'show');
assert(approval[2].includes('interface original') && approval[4][0].label === 'Ver onde responder' &&
    approval[5].startsWith('Sessão local '), 'approval identifies the session and offers guidance');
approval[4][0].onClick();
assert(calls.at(-1)[2].includes('terminal do Codex CLI'),
    'the guidance points to the original terminal without approving anything');
const snapshot = controller.reconcileSources(['claude_code']);
assert(snapshot.state === 'idle' && controller.getSnapshot().state === 'idle',
    'reconciling away from Codex clears its retained task state');
assert(calls.some(call => call[0] === 'state' && call[1] === 'idle') && calls.at(-1)[0] === 'hide',
    'source reconciliation updates the visual state and clears the persistent alert');
assert(behaviorStates.at(-1) === 'idle', 'autonomy can resume after a source is reconciled away');

controller.handleEvent({...event, source: 'claude_code', session_id: 'claude-session', task_id: 'work',
    kind: 'working', timestamp: '2026-10-24T12:00:01Z', message: 'Executando tarefa'});
const panelUpdate = calls.filter(call => call[0] === 'panel').at(-1);
assert(panelUpdate[3].length === 1 && panelUpdate[3][0].session_label.startsWith('Sessão local ') &&
    !('session_id' in panelUpdate[3][0]), 'controller sends an opaque session label to the panel');

const longSessionId = 'S'.repeat(128);
const completionText = 'Q'.repeat(200);
controller.handleEvent({...event, session_id: longSessionId, task_id: 'finished', kind: 'task_completed',
    timestamp: '2026-10-24T12:00:03Z', title: 'Concluída', message: completionText});
const completionBubble = calls.filter(call => call[0] === 'show').at(-1);
assert(completionBubble[1].includes('Tarefa concluída') && !completionBubble[2].includes(completionText) &&
    completionBubble[5].startsWith('Sessão local ') && !completionBubble[5].includes(longSessionId),
    'completion uses local text and an opaque label instead of payload text and IDs');
assert(!completionBubble[5].includes('responda'), 'completion metadata does not ask for a response');

controller.handleEvent({...event, session_id: longSessionId, task_id: 'failed', kind: 'task_failed',
    timestamp: '2026-10-24T12:00:04Z', title: 'Falhou', message: 'Falha no agente'});
const failureBubble = calls.filter(call => call[0] === 'show').at(-1);
assert(failureBubble[1].includes('Erro na tarefa') && failureBubble[2].includes('interface original') &&
    failureBubble[5].startsWith('Sessão local ') && !failureBubble[5].includes(longSessionId),
    'failed tasks use local text and opaque session metadata');

const expiryCalls = [];
const expiryView = {
    updatePanel: snapshot => expiryCalls.push(['panel', snapshot.state]),
    setState: state => expiryCalls.push(['state', state]),
    showMessage: (_title, _message, persistent) => expiryCalls.push(['show', persistent]),
    hideMessage: () => expiryCalls.push(['hide']),
};
let fakeNow = Date.now();
const expiryController = new PetController(expiryView, new PetStateMachine(() => fakeNow));
const failedEvent = {...event, kind: 'task_failed', task_id: 'stale', timestamp: '2026-10-24T12:00:02Z'};
expiryController.handleEvent(failedEvent);
assert(expiryCalls.at(-1)[0] === 'show' && expiryCalls.at(-1)[1] === true,
    'failure first displays a persistent alert');
fakeNow += FAILED_TASK_TTL_MS + 1;
expiryController.getSnapshot();
const duplicateResult = expiryController.handleEvent(failedEvent);
assert(!duplicateResult.accepted && expiryController.getSnapshot().state === 'failed',
    'snapshot reads and rejected duplicates do not silently remove stale state');
const expiryResult = expiryController.refreshStaleTasks();
assert(expiryResult.changed && expiryController.getSnapshot().state === 'idle',
    'the stale timer path removes an expired failure after snapshot reads');
assert(expiryCalls.some(call => call[0] === 'panel' && call[1] === 'idle') && expiryCalls.at(-1)[0] === 'hide',
    'stale failure expiration refreshes the panel and hides the persistent alert');

controller.start();
controller.destroy();
controller.destroy();
const callsAfterDestroy = calls.length;
controller.start();
controller.handleEvent({...event, task_id: 'late', timestamp: '2026-10-24T12:00:05Z'});
assert(controller.refreshStaleTasks() === null && calls.length === callsAfterDestroy &&
    controller._staleCheckId === 0, 'destroyed controllers cannot update a disposed view or restart timers');

// Exercise the actual state machine and behavior arbiter together. A completion
// from another session cannot hide an alert or restart autonomy.
let now = 0;
let nextId = 1;
const timers = new Map();
const trace = [];
const behavior = new BehaviorController(action => trace.push(['action', action?.id ?? null, action?.durationMs]), {
    schedule: (callback, delay) => {
        const id = nextId++;
        timers.set(id, {callback, delay});
        return id;
    },
    cancel: id => timers.delete(id),
    now: () => now,
    random: () => 0,
    minIdleMs: 100,
    maxIdleMs: 100,
    actions: [{id: 'sleep', animation: 'sleeping-cozy', durationMs: 1000, weight: 1,
        cooldownMs: 5000, resumeAfterAgent: true}],
});
const orchestrated = new PetController({
    updatePanel: () => {},
    setState: state => trace.push(['state', state]),
    showMessage: () => {},
    hideMessage: () => {},
}, new PetStateMachine(() => now), behavior);
behavior.requestAction('sleep');
now = 250;
orchestrated.handleEvent(event);
assert(trace.findIndex(entry => entry[0] === 'action' && entry[1] === null) <
    trace.findIndex(entry => entry[0] === 'state' && entry[1] === 'approval_required'),
'autonomy is canceled before urgent agent presentation');
orchestrated.handleEvent({...event, source: 'claude_code', session_id: 'other', task_id: 'done',
    kind: 'task_completed', timestamp: '2026-10-24T12:00:01Z'});
assert(trace.at(-1)[1] === 'approval_required' && timers.size === 0,
    'another session completing does not resume autonomy over a pending alert');
orchestrated.handleEvent({...event, kind: 'task_interrupted', timestamp: '2026-10-24T12:00:02Z'});
const [{callback: resume, delay}] = timers.values();
timers.clear();
now += delay;
resume();
assert(trace.at(-1)[1] === 'sleep' && trace.at(-1)[2] === 750,
    'safe recovery begins only after the last urgent task is resolved');
orchestrated.handleEvent({...event, task_id: 'complete', kind: 'task_completed',
    timestamp: '2026-10-24T12:00:03Z'});
const lastAction = trace.findLastIndex(entry => entry[0] === 'action' && entry[1] === null);
const completion = trace.findLastIndex(entry => entry[0] === 'state' && entry[1] === 'completed');
assert(lastAction >= 0 && completion > lastAction,
    'a completion cancels the current autonomous presentation before its transient animation');
orchestrated.destroy();
behavior.destroy();
assert(timers.size === 0, 'integrated cleanup cancels the remaining behavior timer');

// Unrelated terminal events leave the effective agent state idle. Preserve
// the animation, movement and sleep indicator owned by the active behavior.
for (const [actionId, expectedFrame] of [
    ['sleep', 'sleeping-cozy'], ['walk', 'walk-right'], ['hover', 'looking'],
]) {
    for (const kind of ['idle', 'task_interrupted']) {
        let frame = 'idle';
        let base = 'idle';
        let glyph = false;
        let walking = false;
        let message = null;
        let id = 0;
        const sources = new Map();
        const arbiter = new BehaviorController(action => {
            frame = action?.animation ?? base;
            glyph = action?.id === 'sleep';
            walking = action?.id === 'walk';
        }, {
            schedule: callback => {
                sources.set(++id, callback);
                return id;
            },
            cancel: source => sources.delete(source),
        });
        const presentation = new PetController({
            updatePanel: () => {},
            setState: state => {
                base = state;
                frame = state;
            },
            showMessage: title => { message = title; },
            hideMessage: () => { message = null; },
        }, new PetStateMachine(), arbiter);
        if (actionId === 'hover')
            arbiter.setHovered(true);
        else
            assert(arbiter.requestAction(actionId), `start ${actionId}`);
        presentation.handleEvent({...event, kind, task_id: 'unrelated'});
        assert(frame === expectedFrame && arbiter.hasActiveAction &&
            glyph === (actionId === 'sleep') && walking === (actionId === 'walk'),
        `${kind} preserves the active ${actionId} presentation`);
        presentation.handleEvent({...event, task_id: 'urgent', kind: 'approval_required'});
        assert(frame === 'approval_required' && !arbiter.hasActiveAction && !glyph && !walking && message,
            'a real alert cancels the behavior and takes over presentation');
        presentation.handleEvent({...event, kind, task_id: 'another-unrelated'});
        assert(frame === 'approval_required' && message,
            'an unrelated terminal event cannot hide the pending alert');
        presentation.destroy();
        arbiter.destroy();
        assert(sources.size === 0, 'all presentation sources are canceled');
    }
}

// Failure expiration is scheduled only while a failure exists. Removing the
// earliest one reschedules once and a stale callback cannot remove a new timer.
{
    let time = 0;
    let sourceId = 0;
    const scheduled = new Map();
    const expiry = new PetController(view, new PetStateMachine(() => time), null, {
        schedule: (delayMs, callback) => {
            const id = ++sourceId;
            scheduled.set(id, {delayMs, callback});
            return id;
        },
        cancel: id => scheduled.delete(id),
    });
    expiry.start();
    assert(scheduled.size === 0, 'an idle controller has no polling source');
    expiry.handleEvent({...event, kind: 'task_failed', task_id: 'first'});
    const first = [...scheduled.values()][0];
    assert(first.delayMs === FAILED_TASK_TTL_MS, 'a failure schedules one expiration deadline');
    time = 1000;
    expiry.handleEvent({...event, kind: 'task_failed', task_id: 'second'});
    assert(scheduled.size === 1 && [...scheduled.values()][0] === first,
        'a later failure does not replace the earliest deadline');
    expiry.handleEvent({...event, kind: 'task_interrupted', task_id: 'first',
        timestamp: '2026-10-24T12:00:01Z'});
    assert(scheduled.size === 1 && [...scheduled.values()][0].delayMs === FAILED_TASK_TTL_MS,
        'resolving the earliest failure schedules the next deadline');
    first.callback();
    assert(scheduled.size === 1 && expiry.getSnapshot().state === 'failed',
        'an already dispatched old deadline cannot disturb the current one');
    time = FAILED_TASK_TTL_MS + 1000;
    const last = [...scheduled.values()][0].callback;
    scheduled.clear();
    last();
    assert(expiry.getSnapshot().state === 'idle' && scheduled.size === 0,
        'expiration clears the failure without a repeating source');
    expiry.destroy();
    last();
    assert(scheduled.size === 0, 'a dispatched deadline cannot restart after destruction');
}

print('PASS: controller reconciles removed sources and clears stale alerts from the view');
