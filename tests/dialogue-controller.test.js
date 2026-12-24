import {DialogueController} from '../gnome-extension/lib/dialogue-controller.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

let now = 1000;
const dialogue = new DialogueController({now: () => now, cooldownMs: 10000,
    dialogueCooldownMs: {pause: 30000}});
const scene = dialogue.start({walkingAllowed: false});
assert(scene?.choices.length === 2 && !scene.choices.some(choice => choice.id === 'walk'),
    'walking is not offered when roaming is disabled');
assert(scene.timeoutMs === null, 'local questions remain until a choice or explicit dismissal');
assert(dialogue.choose('invalid') === null, 'unknown local choices have no effect');
const choice = dialogue.choose('pet');
assert(choice?.behavior === 'pet' && choice.reply.length > 0,
    'a choice returns only a local behavior and scripted reply');
assert(dialogue.choose('pet') === null, 'a dialogue choice is consumed only once');
assert(dialogue.start() === null, 'dialogues respect the global cooldown');
now += 10000;
assert(dialogue.start({dialogueId: 'pause'}) === null, 'a per-dialogue cooldown can outlast the global cooldown');
now += 20000;
assert(dialogue.start({dialogueId: 'pause', walkingAllowed: true}).choices.length === 3,
    'a dialogue becomes available after both cooldowns have elapsed');
dialogue.cancel();

const timeoutDialogue = new DialogueController({now: () => now, cooldownMs: 0,
    dialogueCooldownMs: {pause: 0}, timeoutMs: 1000});
const timedScene = timeoutDialogue.start();
assert(timedScene.timeoutMs === 1000, 'dialogue-specific timeout is returned to the UI');
now += 1000;
assert(timeoutDialogue.choose('pet') === null && timeoutDialogue.start() !== null,
    'an expired dialogue cannot be answered and can be dismissed/restarted safely');
timeoutDialogue.cancel();

let monotonicNow = 5000;
let civilNow = 5000;
const monotonicDialogue = new DialogueController({now: () => monotonicNow,
    cooldownMs: 0, dialogueCooldownMs: {pause: 0}, timeoutMs: 20000});
monotonicDialogue.start();
civilNow += 60000;
assert(monotonicDialogue.choose('pet')?.behavior === 'pet',
    'a civil clock jump does not expire a dialogue measured with the monotonic clock');
monotonicDialogue.start();
monotonicNow += 20000;
assert(monotonicDialogue.choose('pet') === null,
    'a dialogue expires when its monotonic timeout elapses');
monotonicDialogue.cancel();
print('PASS: local dialogue choices, roaming gate, one-shot answers and cooldown');

let clickTime = 0;
const clickDialogue = new DialogueController({now: () => clickTime});
const firstClick = clickDialogue.handlePetClick({enabled: true, walkingAllowed: true});
assert(firstClick.kind === 'dialogue' && firstClick.dialogue.choices.length === 3, 'first click opens a question');
clickTime += 1000; // Beyond the system double-click interval.
assert(clickDialogue.handlePetClick({enabled: true}).kind === 'keep-dialogue' && clickDialogue.hasActiveDialogue,
    'a second click keeps the existing question and its choices');
clickTime += 60000;
assert(clickDialogue.handlePetClick({enabled: true}).kind === 'keep-dialogue' &&
    clickDialogue.choose('pet')?.behavior === 'pet', 'an active question survives even after cooldown');
assert(clickDialogue.handlePetClick({enabled: true}).kind === 'dialogue', 'a later click starts a new question');
assert(clickDialogue.handlePetClick({enabled: true, hasAgentTasks: true}).kind === 'panel',
    'agent work takes priority over a local question');
clickDialogue.cancel();
assert(clickDialogue.handlePetClick({enabled: false}).kind === 'panel', 'disabled dialogue opens the panel');
assert(clickDialogue.handlePetClick({enabled: true}).kind === 'panel', 'a new question on cooldown falls back to the panel');
