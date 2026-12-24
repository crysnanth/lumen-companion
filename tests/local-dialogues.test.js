import {getBubbleTimeoutMs, normalizeBubbleMessage} from '../gnome-extension/lib/bubble-message.js';
import {DialogueTimeout} from '../gnome-extension/lib/dialogue-timeout.js';
import {BehaviorController} from '../gnome-extension/lib/behavior-controller.js';
import {DIALOGUE_CATALOG, DialogueController, isLocalDialogueBehavior} from '../gnome-extension/lib/dialogue-controller.js';
import {IdleDialogueMonitor} from '../gnome-extension/lib/idle-dialogue-monitor.js';
import {shouldShowIntegrationTestFeedback} from '../gnome-extension/lib/integration-status.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

const catalogIds = DIALOGUE_CATALOG.map(scene => scene.id);
assert(new Set(catalogIds).size === catalogIds.length && catalogIds.length >= 6,
    'the catalog contains varied, uniquely identified scripts');
for (const scene of DIALOGUE_CATALOG) {
    assert(scene.choices.length >= 2 && scene.choices.length <= 3 &&
        scene.choices.every(option => option.behavior === null || isLocalDialogueBehavior(option.behavior)),
    'every script has two or three safe local choices');
}
let rejected = false;
try {
    new DialogueController({catalog: [{id: 'unsafe', title: 'Oi', message: 'Escolha', cooldownMs: 0,
        choices: [{id: 'bad', label: 'Executar', reply: 'Não', behavior: 'system-command'},
            {id: 'later', label: 'Depois', reply: 'Ok', behavior: null}]}]});
} catch (error) {
    rejected = error instanceof TypeError;
}
assert(rejected && !isLocalDialogueBehavior('system-command'), 'unknown effects are rejected at the catalog boundary');

let now = 0;
const dialogues = new DialogueController({now: () => now, cooldownMs: 1000});
const first = dialogues.start({dialogueId: 'pause', walkingAllowed: false});
assert(first?.choices.length === 2 && !first.choices.some(option => option.id === 'walk') &&
    dialogues.choose('walk') === null, 'an unoffered walking choice cannot be invoked');
assert(dialogues.choose('pet')?.behavior === 'pet' && dialogues.choose('pet') === null, 'choices are one-shot');
now = 999;
assert(dialogues.start({dialogueId: 'greeting'}) === null, 'global cooldown applies across scripts');
now = 1000;
assert(dialogues.start({dialogueId: 'pause'}) === null, 'per-script cooldown remains after global cooldown');
const seen = new Set();
for (let i = 0; i < DIALOGUE_CATALOG.length; i++) {
    const scene = dialogues.start({source: i % 2 ? 'idle' : 'click', walkingAllowed: true});
    assert(scene && !seen.has(scene.id), 'selection rotates through eligible scripts without immediate repeats');
    seen.add(scene.id);
    dialogues.cancel();
    now += 300000;
}
assert(seen.size === DIALOGUE_CATALOG.length, 'all scripts can be reached');
assert(dialogues.start({source: 'network'}) === null, 'unknown dialogue sources are rejected');

class FakeIdleMonitor {
    idle = 0;
    next = 1;
    watches = new Map();
    get_idletime() { return this.idle; }
    add_idle_watch(interval, callback) {
        const id = this.next++;
        this.watches.set(id, {kind: 'idle', interval, callback});
        return id;
    }
    add_user_active_watch(callback) {
        const id = this.next++;
        this.watches.set(id, {kind: 'active', callback});
        return id;
    }
    remove_watch(id) { this.watches.delete(id); }
    fire(kind) {
        const watch = [...this.watches].find(([, item]) => item.kind === kind);
        assert(watch, `${kind} watch exists`);
        watch[1].callback(this, watch[0]);
    }
}
const monitor = new FakeIdleMonitor();
let prompts = 0;
const idle = new IdleDialogueMonitor(monitor, () => prompts++);
idle.configure(false, 60000);
assert(monitor.watches.size === 0, 'disabled idle dialogue has no watches');
idle.configure(true, 60000);
const stale = [...monitor.watches.values()][0].callback;
idle.configure(true, 60000);
assert(monitor.watches.size === 1, 'reconfiguration does not duplicate watches');
monitor.fire('idle');
monitor.fire('idle');
assert(prompts === 1 && monitor.watches.size === 2, 'one prompt per idle episode');
monitor.fire('active');
monitor.fire('idle');
assert(prompts === 2, 'a new activity cycle can trigger another eligible episode');
idle.configure(true, 120000);
assert(monitor.watches.size === 1, 'changing the interval releases both old watches');
stale(monitor, 1);
assert(prompts === 2, 'a stale watch cannot trigger a prompt');
idle.destroy();
assert(monitor.watches.size === 0, 'destroy removes every monitor watch');

const alreadyIdle = new FakeIdleMonitor();
alreadyIdle.idle = 90000;
let immediate = 0;
const resumed = new IdleDialogueMonitor(alreadyIdle, () => immediate++);
resumed.configure(true, 60000);
alreadyIdle.fire('idle');
assert(immediate === 0, 'enabling while already idle waits for fresh user activity');
alreadyIdle.fire('active');
alreadyIdle.fire('idle');
assert(immediate === 1, 'a later idle episode is eligible');
resumed.destroy();

// Disabling the extension can happen with both Mutter watches outstanding.
// A later enable must own only its new watches, even if old callbacks arrive.
const sharedMonitor = new FakeIdleMonitor();
let cyclePrompts = 0;
const previous = new IdleDialogueMonitor(sharedMonitor, () => cyclePrompts++);
previous.configure(true, 60000);
sharedMonitor.fire('idle');
const oldCallbacks = [...sharedMonitor.watches].map(([id, watch]) => [id, watch.callback]);
assert(oldCallbacks.length === 2 && cyclePrompts === 1, 'idle and activity watches exist before disable');
previous.destroy();
previous.destroy();
assert(sharedMonitor.watches.size === 0, 'disable removes idle and activity watches idempotently');
const next = new IdleDialogueMonitor(sharedMonitor, () => cyclePrompts++);
next.configure(true, 120000);
for (const [id, callback] of oldCallbacks)
    callback(sharedMonitor, id);
assert(sharedMonitor.watches.size === 1 && cyclePrompts === 1,
    'old callbacks cannot affect the newly enabled monitor');
sharedMonitor.fire('idle');
assert(cyclePrompts === 2 && sharedMonitor.watches.size === 2,
    'the newly enabled monitor uses its own idle and activity watches');
next.destroy();
assert(sharedMonitor.watches.size === 0, 'the second disable removes all watches');

const behavior = new BehaviorController(() => {}, {schedule: () => 1, cancel: () => {}});
assert(behavior.canStartIdleDialogue, 'idle dialogue can start when the pet is free');
behavior.setHovered(true);
assert(!behavior.canStartIdleDialogue, 'hover blocks an unsolicited prompt');
behavior.setHovered(false);
behavior.pause('panel');
assert(!behavior.canStartIdleDialogue, 'a panel blocks unsolicited prompts');
behavior.resume('panel');
behavior.setAgentState('approval_required');
assert(!behavior.canStartIdleDialogue, 'urgent agent attention blocks unsolicited prompts');
behavior.setAgentState('idle');
assert(behavior.canStartIdleDialogue, 'the gate reopens after agent resolution');
behavior.destroy();
assert(!behavior.canStartIdleDialogue, 'destroyed controllers cannot start dialogue');
print('PASS: local catalog, safe choices, cooldowns, idle watches, priority and cleanup');

class Clock {
    now = 0;
    next = 1;
    timers = new Map();
    schedule = (callback, delay) => {
        const id = this.next++;
        this.timers.set(id, {at: this.now + delay, callback});
        return id;
    };
    cancel = id => this.timers.delete(id);
    advance(ms) {
        const end = this.now + ms;
        while (true) {
            const item = [...this.timers].sort((a, b) => a[1].at - b[1].at)[0];
            if (!item || item[1].at > end)
                break;
            this.now = item[1].at;
            this.timers.delete(item[0]);
            item[1].callback();
        }
        this.now = end;
    }
}
const clock = new Clock();
const actions = [];
const returning = new BehaviorController(action => actions.push(action), {
    schedule: clock.schedule, cancel: clock.cancel, now: () => clock.now, random: () => 0,
    minIdleMs: 100, maxIdleMs: 100,
});
assert(returning.requestAction('sleep'), 'a safe idle action starts');
clock.advance(2000);
returning.pause('dialogue');
assert(actions.at(-1) === null && clock.timers.size === 0, 'dialogue immediately pauses the previous action');
assert(returning.requestReaction('wave'), 'the opening click can play a short reaction');
clock.advance(3000);
returning.resume('dialogue');
clock.advance(100);
assert(actions.at(-1)?.id === 'sleep' && actions.at(-1).durationMs === 16000,
    'dismissal resumes the remaining safe action after the click reaction');
returning.pause('dialogue');
returning.cancelCurrent();
returning.resume('dialogue');
assert(returning.requestAction('pet') && actions.at(-1)?.id === 'pet',
    'an explicit choice replaces the suspended action');
returning.pause('dialogue');
returning.setAgentState('approval_required');
returning.resume('dialogue');
clock.advance(60000);
assert(actions.at(-1) === null && clock.timers.size === 0,
    'urgent agent attention keeps all local actions stopped');
returning.destroy();
assert(clock.timers.size === 0, 'dialogue and action cleanup removes all sources');
print('PASS: dialogue dismissal resumes safe actions and explicit choices or alerts retain priority');

const invitation = normalizeBubbleMessage({kind: 'casual', message: 'Estou por aqui.'});
const question = normalizeBubbleMessage({kind: 'question'});
assert(getBubbleTimeoutMs(invitation, 20000) === 20000 && getBubbleTimeoutMs(invitation) === 5000 &&
    getBubbleTimeoutMs(invitation, 999999) === 60000 && getBubbleTimeoutMs(question, 20000) === null,
'only casual invitations expire, and timeouts are bounded');

const invitationClock = new Clock();
const local = new DialogueController({now: () => invitationClock.now});
const petBehavior = new BehaviorController(() => {}, {
    schedule: invitationClock.schedule, cancel: invitationClock.cancel, now: () => invitationClock.now,
});
const pending = local.start({source: 'idle'});
petBehavior.pause('dialogue');
const invitationTimeout = new DialogueTimeout({
    schedule: (delay, callback) => invitationClock.schedule(callback, delay),
    cancel: invitationClock.cancel,
    onTimeout: () => {
        local.cancel();
        petBehavior.resume('dialogue');
    },
});
invitationTimeout.start(getBubbleTimeoutMs(invitation, 20000));
// The integration-test event must preserve the invitation's expiry callback.
// Replacing it would remove that callback and leave the behavior paused.
assert(!shouldShowIntegrationTestFeedback({state: 'idle'}, local.hasActiveDialogue),
    'an integration test preserves the active invitation');
assert(!petBehavior.canStartIdleDialogue, 'the invitation keeps behavior paused while visible');
invitationClock.advance(20000);
assert(pending && !local.hasActiveDialogue && petBehavior.canStartIdleDialogue,
    'the preserved invitation expires and releases the dialogue pause');
assert(shouldShowIntegrationTestFeedback({state: 'idle'}, local.hasActiveDialogue),
    'integration-test feedback is available after the invitation expires');
invitationClock.advance(10000);
assert(local.start({source: 'idle'}), 'a later idle invitation can start after cooldown');
local.cancel();
invitationTimeout.cancel();
petBehavior.destroy();
assert(invitationClock.timers.size === 0, 'invitation cleanup leaves no sources');
print('PASS: casual invitation timeout releases local dialogue without expiring a question');
