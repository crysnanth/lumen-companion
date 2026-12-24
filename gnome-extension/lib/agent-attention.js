// Agent payloads can contain prompts, commands and credentials. UI guidance
// uses only locally defined text and session numbers, never payload text or IDs.
const AGENT_NAMES = Object.freeze({
    codex: 'Codex CLI',
    codex_cli: 'Codex CLI',
    claude_code: 'Claude Code',
    simulator: 'Simulador',
});

const ATTENTION = Object.freeze({
    approval_required: {
        title: 'Permissão necessária',
        message: 'O agente aguarda uma decisão de permissão na interface original.',
    },
    input_required: {
        title: 'Resposta necessária',
        message: 'O agente aguarda uma resposta na interface original.',
    },
});

const STATUS = Object.freeze({
    idle: {title: 'Ocioso', message: 'Nenhuma tarefa ativa.'},
    working: {title: 'Trabalhando', message: 'A tarefa está em execução.'},
    thinking: {title: 'Pensando', message: 'O agente está preparando a resposta.'},
    approval_required: ATTENTION.approval_required,
    input_required: ATTENTION.input_required,
    failed: {title: 'Erro na tarefa', message: 'O agente informou uma falha. Confira a interface original.'},
    completed: {title: 'Tarefa concluída', message: 'O agente informou a conclusão da tarefa.'},
});

export function getSafeAgentSource(source) {
    if (!Object.hasOwn(AGENT_NAMES, source))
        return null;
    return source === 'codex' ? 'codex_cli' : source;
}

export function getAgentName(source) {
    return AGENT_NAMES[getSafeAgentSource(source)] ?? 'Agente';
}

export function getAgentPresentation(source, state) {
    const status = Object.hasOwn(STATUS, state) ? STATUS[state] : null;
    if (!status)
        return {title: getAgentName(source), message: 'Estado do agente indisponível.'};
    return {title: `${getAgentName(source)} — ${status.title}`, message: status.message};
}

export function isAttentionState(state) {
    return Object.hasOwn(ATTENTION, state);
}

export function getAttentionPresentation(source, state) {
    if (!isAttentionState(state))
        return null;
    const presentation = getAgentPresentation(source, state);
    const location = source === 'codex' || source === 'codex_cli' ? 'ao terminal do Codex CLI' :
        source === 'claude_code' ? 'ao terminal ou à janela do Claude Code' : 'ao aplicativo ou terminal do agente';
    return {
        ...presentation,
        guidance: `Volte ${location} em que esta sessão está aberta e responda ao pedido exibido ali. ` +
            'Se houver várias sessões, confira o pedido em cada uma.',
    };
}

/** Opaque labels distinguish concurrent sessions without exposing their IDs. */
export class AgentSessionLabels {
    constructor() {
        this._labels = new Map();
        this._next = 1;
    }

    _key(source, sessionId) {
        return JSON.stringify([source === 'codex' ? 'codex_cli' : source, sessionId]);
    }

    label(source, sessionId) {
        if (!source || !sessionId)
            return 'Sessão desconhecida';
        const key = this._key(source, sessionId);
        if (!this._labels.has(key))
            this._labels.set(key, `Sessão local ${this._next++}`);
        return this._labels.get(key);
    }

    retain(tasks) {
        const active = new Set(tasks.map(task => this._key(task.source, task.session_id)));
        for (const key of this._labels.keys()) {
            if (!active.has(key))
                this._labels.delete(key);
        }
    }

    clear() {
        this._labels.clear();
    }
}
