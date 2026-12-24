import GLib from 'gi://GLib';

import {PetStateMachine} from './state-machine.js';
import {AgentSessionLabels, getAttentionPresentation, isAttentionState} from './agent-attention.js';

const NOTIFICATION_STATES = new Set([
    'approval_required',
    'input_required',
    'failed',
    'completed',
]);
export class PetController {
    constructor(view, stateMachine = new PetStateMachine(), behaviorController = null, {
        schedule = (delay, callback) => GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, callback),
        cancel = id => GLib.Source.remove(id),
    } = {}) {
        this._view = view;
        this._stateMachine = stateMachine;
        this._behavior = behaviorController;
        this._staleCheckId = 0;
        this._expiryDeadline = null;
        this._expiryGeneration = 0;
        this._schedule = schedule;
        this._cancel = cancel;
        this._started = false;
        this._destroyed = false;
        this._completionResumeState = null;
        this._sessionLabels = new AgentSessionLabels();
        this._attention = null;
    }

    start() {
        if (this._destroyed || this._started)
            return;
        this._started = true;
        this._scheduleExpiryCheck();
    }

    refreshStaleTasks(now) {
        if (this._destroyed)
            return null;
        const result = this._stateMachine.expireStale(now);
        if (result.changed)
            this._applyResult(result);
        this._scheduleExpiryCheck();
        return result;
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._expiryGeneration++;
        if (this._staleCheckId) {
            this._cancel(this._staleCheckId);
            this._staleCheckId = 0;
        }
        this._expiryDeadline = null;
        this._started = false;
        this._completionResumeState = null;
        this._attention = null;
        this._sessionLabels.clear();
        this._view = null;
        this._behavior = null;
    }

    handleEvent(event) {
        const result = this._stateMachine.handleEvent(event);
        if (!result.accepted)
            return result;

        this._applyResult(result);
        this._scheduleExpiryCheck();

        return result;
    }

    reconcileSources(sourceIds) {
        const snapshot = this._stateMachine.retainSources(sourceIds);
        this._applyResult(snapshot);
        this._scheduleExpiryCheck();
        return snapshot;
    }

    getSnapshot() {
        return this._stateMachine.getSnapshot();
    }

    handleAnimationCompleted(state) {
        if (this._destroyed || state !== 'completed' || this._completionResumeState === null)
            return;
        const resumeState = this._completionResumeState;
        this._completionResumeState = null;
        this._behavior?.setAgentState(resumeState);
    }

    _scheduleExpiryCheck() {
        if (this._destroyed || !this._started)
            return;
        const expiry = this._stateMachine.getNextExpiry();
        if (this._staleCheckId && expiry?.deadline === this._expiryDeadline)
            return;
        if (this._staleCheckId)
            this._cancel(this._staleCheckId);
        const generation = ++this._expiryGeneration;
        this._staleCheckId = 0;
        this._expiryDeadline = expiry?.deadline ?? null;
        if (!expiry)
            return;

        this._staleCheckId = this._schedule(Math.max(1, expiry.delayMs), () => {
            if (this._destroyed || generation !== this._expiryGeneration)
                return GLib.SOURCE_REMOVE;
            this._staleCheckId = 0;
            this._expiryDeadline = null;
            this.refreshStaleTasks();
            return GLib.SOURCE_REMOVE;
        });
    }

    _applyResult(result) {
        if (this._destroyed)
            return;
        // The completion animation owns presentation until it finishes. A
        // newer agent event replaces it and invalidates its pending resume.
        this._completionResumeState = result.state === 'completed' ? result.resumeState ?? 'idle' : null;
        this._behavior?.setAgentState(result.state);
        this._render(result);
    }

    _render(result) {
        if (this._destroyed)
            return;
        const view = this._view;
        const snapshot = this._stateMachine.getSnapshot();
        this._sessionLabels.retain(snapshot.tasks);
        const panelTasks = snapshot.tasks.map(task => {
            const attention = getAttentionPresentation(task.source, task.state);
            return {
                source: task.source,
                state: task.state,
                session_label: this._sessionLabels.label(task.source, task.session_id),
                title: attention?.title ?? task.title,
                message: attention?.message ?? task.message,
            };
        });
        view.updatePanel({state: snapshot.state, tasks: panelTasks});
        // A terminal event for an unrelated task can leave the agent idle.
        // Preserve the current autonomous presentation in that case. The
        // arbiter has already canceled it for every non-idle agent state.
        if (result.state === 'idle' && this._behavior?.hasActiveAction)
            view.setBaseState?.(result.state, result.resumeState);
        else
            view.setState(result.state, result.resumeState);
        if (isAttentionState(result.state)) {
            this._showAttention(result);
            return;
        }
        this._attention = null;
        if (NOTIFICATION_STATES.has(result.state)) {
            const source = result.source ?? snapshot.source;
            const sourceName = source === 'codex_cli' ? 'Codex CLI' :
                source === 'claude_code' ? 'Claude Code' : source;
            const task = snapshot.tasks?.find(item => item.source === source &&
                item.task_id === result.task_id && item.session_id === result.session_id);
            const sessionId = result.session_id ?? task?.session_id;
            const title = source ? `${sourceName} — ${result.title}` : result.title;
            let metadata = '';
            if (sessionId)
                metadata = `Sessão ${sessionId}`;
            const kind = result.state === 'failed' ? 'error' : 'casual';
            view.showMessage(title, result.message, result.persistent, [], metadata, {kind, owner: 'agent'});
        } else {
            view.hideMessage('agent');
        }
    }

    _showAttention(result) {
        const key = JSON.stringify([result.source, result.session_id, result.task_id, result.state]);
        if (this._attention?.key !== key) {
            const attention = {key, expanded: false};
            attention.action = {label: 'Ver onde responder', onClick: () => {
                if (this._destroyed || this._attention !== attention)
                    return;
                const selected = this._stateMachine.getSnapshot();
                if (JSON.stringify([selected.source, selected.session_id, selected.task_id, selected.state]) !== key)
                    return;
                attention.expanded = !attention.expanded;
                this._showAttention(selected);
            }};
            this._attention = attention;
        }
        const attention = this._attention;
        const text = getAttentionPresentation(result.source, result.state);
        const message = attention.expanded ? `${text.message}\n${text.guidance}` : text.message;
        const metadata = this._sessionLabels.label(result.source, result.session_id);
        const kind = result.state === 'approval_required' ? 'alert' : 'question';
        this._view.showMessage(text.title, message, true, [attention.action], metadata, {kind, owner: 'agent'});
    }
}
