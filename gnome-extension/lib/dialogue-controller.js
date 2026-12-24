// Dialogues are local scripts. Effects can only name existing pet behaviors.
const LOCAL_BEHAVIORS = ['walk', 'look', 'pet', 'sit', 'stretch', 'wave', 'sleep'];

export function isLocalDialogueBehavior(id) {
    return LOCAL_BEHAVIORS.includes(id);
}

const choice = (id, label, reply, behavior = null) => Object.freeze({id, label, reply, behavior});
const dialogue = (id, title, message, cooldownMs, choices) =>
    Object.freeze({id, title, message, cooldownMs, choices: Object.freeze(choices)});

export const DIALOGUE_CATALOG = Object.freeze([
    dialogue('pause', 'Oi! Quer fazer uma pausa?',
        'Escolha uma reação local. Nenhuma resposta é enviada a agentes.', 45000, [
            choice('walk', 'Dar uma volta', 'Vamos explorar um pouco.', 'walk'),
            choice('pet', 'Fazer carinho', 'Isso foi bom!', 'pet'),
            choice('later', 'Agora não', 'Tudo bem. Vou ficar por aqui.'),
        ]),
    dialogue('greeting', 'Olá de novo!',
        'Como você quer me cumprimentar hoje?', 120000, [
            choice('wave', 'Acenar', 'Oi! Um aceno para você também.', 'wave'),
            choice('pet', 'Carinho', 'Que bom receber carinho!', 'pet'),
            choice('later', 'Só um oi', 'Oi! Vou continuar por aqui.'),
        ]),
    dialogue('curiosity', 'Uma curiosidade',
        'Quer observar o desktop comigo por um instante?', 180000, [
            choice('look', 'Vamos olhar', 'Vou olhar ao redor.', 'look'),
            choice('sit', 'Vamos sentar', 'Um lugar tranquilo para observar.', 'sit'),
            choice('later', 'Outra hora', 'Combinado.'),
        ]),
    dialogue('joke', 'Uma piada curta?',
        'Tenho uma piada sobre pixels. Quer ouvir?', 240000, [
            choice('yes', 'Conta!', 'Por que o pixel levou uma escada? Para subir de resolução!', 'wave'),
            choice('later', 'Outra hora', 'Vou guardar a piada para depois.'),
        ]),
    dialogue('explore', 'Vamos explorar?',
        'Podemos conhecer um pouco mais deste monitor.', 240000, [
            choice('walk', 'Caminhar', 'Vamos explorar um pouco.', 'walk'),
            choice('look', 'Olhar daqui', 'Vou observar deste cantinho.', 'look'),
            choice('later', 'Ficar aqui', 'Este cantinho está bom também.', 'sit'),
        ]),
    dialogue('rest', 'Hora de descansar?',
        'Quer que eu continue por aqui ou descanse um pouco?', 180000, [
            choice('sleep', 'Cochilar', 'Vou tirar um cochilo.', 'sleep'),
            choice('stretch', 'Alongar', 'Um bom alongamento ajuda.', 'stretch'),
            choice('later', 'Continuar', 'Continuo por aqui.'),
        ]),
]);

function validateCatalog(catalog) {
    if (!Array.isArray(catalog) || !catalog.length)
        throw new TypeError('Invalid dialogue catalog');
    const ids = new Set();
    return catalog.map(scene => {
        if (!scene || typeof scene.id !== 'string' || !scene.id || ids.has(scene.id) ||
            typeof scene.title !== 'string' || !scene.title || typeof scene.message !== 'string' || !scene.message ||
            !Number.isFinite(scene.cooldownMs) || scene.cooldownMs < 0 || !Array.isArray(scene.choices) ||
            scene.choices.length < 2 || scene.choices.length > 3)
            throw new TypeError('Invalid dialogue');
        ids.add(scene.id);
        const choices = new Set();
        for (const option of scene.choices) {
            if (!option || typeof option.id !== 'string' || !option.id || choices.has(option.id) ||
                typeof option.label !== 'string' || !option.label || typeof option.reply !== 'string' || !option.reply ||
                (option.behavior !== null && !isLocalDialogueBehavior(option.behavior)))
                throw new TypeError(`Invalid dialogue choice in ${scene.id}`);
            choices.add(option.id);
        }
        return {...scene, choices: scene.choices.map(option => ({...option}))};
    });
}

/** Local, one-shot questions with global and per-script cooldowns. */
export class DialogueController {
    constructor({now = () => Date.now(), cooldownMs = 30000, dialogueCooldownMs = {}, timeoutMs = null,
        catalog = DIALOGUE_CATALOG} = {}) {
        if (!Number.isFinite(cooldownMs) || cooldownMs < 0 ||
            (timeoutMs !== null && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)))
            throw new TypeError('Invalid dialogue timing');
        this._now = now;
        this._cooldownMs = cooldownMs;
        this._dialogueCooldownMs = dialogueCooldownMs;
        this._timeoutMs = timeoutMs;
        this._catalog = validateCatalog(catalog);
        this._lastStarted = -Infinity;
        this._lastStartedById = new Map();
        this._nextIndex = 0;
        this._activeDialogue = null;
    }

    get hasActiveDialogue() {
        if (this._activeDialogue && this._now() >= this._activeDialogue.expiresAt)
            this._activeDialogue = null;
        return Boolean(this._activeDialogue);
    }

    handlePetClick({hasAgentTasks = false, enabled = false, walkingAllowed = false} = {}) {
        if (hasAgentTasks || !enabled)
            return {kind: 'panel'};
        if (this.hasActiveDialogue)
            return {kind: 'keep-dialogue'};
        const dialogue = this.start({walkingAllowed, source: 'click'});
        return dialogue ? {kind: 'dialogue', dialogue} : {kind: 'panel'};
    }

    start({walkingAllowed = false, dialogueId = null, source = 'click'} = {}) {
        const now = this._now();
        if (!['click', 'idle'].includes(source) || this.hasActiveDialogue || now - this._lastStarted < this._cooldownMs)
            return null;
        // Round-robin selection avoids immediate repetition and skips scripts
        // whose cooldown or available choices make them ineligible.
        for (let offset = 0; offset < this._catalog.length; offset++) {
            const index = (this._nextIndex + offset) % this._catalog.length;
            const scene = this._catalog[index];
            if (dialogueId !== null && scene.id !== dialogueId)
                continue;
            const cooldown = this._dialogueCooldownMs[scene.id] ?? scene.cooldownMs;
            if (!Number.isFinite(cooldown) || cooldown < 0 ||
                now - (this._lastStartedById.get(scene.id) ?? -Infinity) < cooldown)
                continue;
            const choices = scene.choices.filter(option => walkingAllowed || option.behavior !== 'walk');
            if (choices.length < 2)
                continue;
            // Questions persist by default. An explicit timeout is available
            // for bounded callers and is owned by the caller's timeout source.
            const timeoutMs = this._timeoutMs;
            this._lastStarted = now;
            this._lastStartedById.set(scene.id, now);
            this._nextIndex = (index + 1) % this._catalog.length;
            this._activeDialogue = {scene, choices, expiresAt: timeoutMs === null ? Infinity : now + timeoutMs};
            return {id: scene.id, title: scene.title, message: scene.message, timeoutMs,
                choices: choices.map(option => ({...option}))};
        }
        return null;
    }

    choose(id) {
        if (!this.hasActiveDialogue)
            return null;
        // Only choices actually offered to the user can be selected.
        const option = this._activeDialogue.choices.find(candidate => candidate.id === id);
        if (!option || (option.behavior !== null && !isLocalDialogueBehavior(option.behavior)))
            return null;
        this._activeDialogue = null;
        return {reply: option.reply, behavior: option.behavior};
    }

    cancel() {
        this._activeDialogue = null;
    }
}
