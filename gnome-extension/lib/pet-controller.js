import GLib from 'gi://GLib';

import {PetStateMachine} from './state-machine.js';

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
        view.updatePanel(snapshot);
        // A terminal event for an unrelated task can leave the agent idle.
        // Preserve the current autonomous presentation in that case. The
        // arbiter has already canceled it for every non-idle agent state.
        if (result.state === 'idle' && this._behavior?.hasActiveAction)
            view.setBaseState?.(result.state, result.resumeState);
        else
            view.setState(result.state, result.resumeState);
        if (NOTIFICATION_STATES.has(result.state)) {
            const source = result.source ?? snapshot.source;
            const sourceName = source === 'codex_cli' ? 'Codex CLI' :
                source === 'claude_code' ? 'Claude Code' : source;
            const task = snapshot.tasks?.find(item => item.source === source &&
                item.task_id === result.task_id && item.session_id === result.session_id);
            const sessionId = result.session_id ?? task?.session_id;
            const title = source ? `${sourceName} — ${result.title}` : result.title;
            const attentionNeeded = result.state === 'approval_required' || result.state === 'input_required';
            let metadata = '';
            if (sessionId)
                metadata = attentionNeeded ? `Sessão ${sessionId} · responda no app original.` : `Sessão ${sessionId}`;
            const kind = result.state === 'approval_required' ? 'alert' :
                result.state === 'input_required' ? 'question' : result.state === 'failed' ? 'error' : 'casual';
            view.showMessage(title, result.message, result.persistent, [], metadata, {kind, owner: 'agent'});
        } else {
            view.hideMessage('agent');
        }
    }
}
