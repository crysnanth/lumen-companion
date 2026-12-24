import GLib from 'gi://GLib';

export const AUTONOMOUS_ACTIONS = Object.freeze([
    {id: 'walk', animation: 'walk-right', durationMs: 7000, weight: 2, cooldownMs: 30000},
    {id: 'look', animation: 'looking', durationMs: 3200, weight: 3, cooldownMs: 18000, resumeAfterAgent: true},
    {id: 'pet', animation: 'patted', durationMs: 1800, weight: 1, cooldownMs: 20000},
    {id: 'sit', animation: 'sitting', durationMs: 5000, weight: 2, cooldownMs: 24000, resumeAfterAgent: true},
    {id: 'stretch', animation: 'stretching', durationMs: 2600, weight: 2, cooldownMs: 30000},
    {id: 'wave', animation: 'waving', durationMs: 1800, weight: 1, cooldownMs: 45000},
    {id: 'sleep', animation: 'sleeping-cozy', durationMs: 18000, weight: 1, cooldownMs: 60000, resumeAfterAgent: true},
]);

const RESUME_WINDOW_MS = 60000;

/** Schedules one finite idle behavior at a time; all clocks and randomness are injectable. */
export class BehaviorController {
    constructor(onAction, {
        schedule = (callback, delay) => GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            callback();
            return GLib.SOURCE_REMOVE;
        }),
        cancel = id => GLib.Source.remove(id),
        random = Math.random,
        now = () => GLib.get_monotonic_time() / 1000,
        minIdleMs = 18000,
        maxIdleMs = 45000,
        frequency = 1,
        actions = AUTONOMOUS_ACTIONS,
    } = {}) {
        this._onAction = onAction;
        this._schedule = schedule;
        this._cancel = cancel;
        this._random = random;
        this._now = now;
        this._minIdleMs = minIdleMs;
        this._maxIdleMs = maxIdleMs;
        this._frequency = frequency;
        this._quietMode = false;
        this._actions = actions;
        this._cooldowns = new Map();
        this._disabledActions = new Set();
        this._timer = 0;
        this._timerGeneration = 0;
        this._activeAction = null;
        this._actionStartedAt = 0;
        this._suspendedAction = null;
        this._agentState = 'idle';
        this._enabled = true;
        this._pauseReasons = new Set();
        this._destroyed = false;
    }

    start() {
        if (!this._destroyed)
            this._scheduleNext();
    }

    get hasActiveAction() {
        return Boolean(this._activeAction);
    }

    setEnabled(enabled) {
        this._enabled = Boolean(enabled);
        if (!this._enabled) {
            this._suspendedAction = null;
            this._clearTimer();
            this._finishAction();
        } else {
            this._scheduleNext();
        }
    }

    setAgentState(state) {
        if (this._destroyed)
            return;
        if (state !== 'idle' && this._agentState === 'idle')
            this._suspendForAgent();
        this._agentState = state;
        // Unknown states also block autonomy. Agent presentation always wins.
        if (state !== 'idle') {
            this._clearTimer();
            this._finishAction();
            return;
        }
        this._scheduleNext();
    }

    setActionEnabled(id, enabled) {
        if (enabled) {
            this._disabledActions.delete(id);
            this._scheduleNext();
        } else {
            this._disabledActions.add(id);
            if (this._suspendedAction?.action.id === id)
                this._suspendedAction = null;
            if (this._activeAction?.id === id) {
                this._clearTimer();
                this._finishAction();
                this._scheduleNext();
            }
            if (!this._activeAction && !this._actions.some(action => !this._disabledActions.has(action.id)))
                this._clearTimer();
        }
    }

    setFrequency(frequency) {
        const values = [[45000, 90000], [18000, 45000], [10000, 22000]];
        const selected = values[frequency] ? frequency : 1;
        this._frequency = selected;
        if (!this._quietMode) {
            [this._minIdleMs, this._maxIdleMs] = values[selected];
            this.cancelCurrent();
        }
    }

    setQuietMode(enabled) {
        this._quietMode = Boolean(enabled);
        if (this._quietMode) {
            this._minIdleMs = 60000;
            this._maxIdleMs = 120000;
            if (this._activeAction?.id === 'walk')
                this.cancelCurrent();
        } else {
            this.setFrequency(this._frequency);
        }
        this._scheduleNext();
    }

    pause(reason = 'manual') {
        this._pauseReasons.add(reason);
        this._suspendedAction = null;
        this._clearTimer();
        this._finishAction();
    }

    resume(reason = 'manual') {
        this._pauseReasons.delete(reason);
        this._scheduleNext();
    }

    cancelCurrent() {
        this._suspendedAction = null;
        this._clearTimer();
        this._finishAction();
        this._scheduleNext();
    }

    requestAction(id, {manual = true} = {}) {
        if (!this._canAct(manual) || this._activeAction)
            return false;
        const action = this._actions.find(candidate => candidate.id === id && !this._disabledActions.has(id));
        if (!action)
            return false;
        this._suspendedAction = null;
        this._beginAction(action);
        return true;
    }

    // Hover lasts for the pointer's stay over the pet and never interrupts a
    // deliberate action or an agent's state.
    setHovered(hovered) {
        if (!hovered) {
            if (this._activeAction?.id === 'hover') {
                this._clearTimer();
                this._finishAction();
                this._scheduleNext();
            }
            return;
        }
        if (!this._canAct(true) || this._activeAction)
            return;
        this._clearTimer();
        this._suspendedAction = null;
        this._activeAction = {id: 'hover', animation: 'looking'};
        this._onAction?.(this._activeAction);
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._suspendedAction = null;
        this._clearTimer();
        this._finishAction();
        this._onAction = null;
    }

    _canAct(manual = false) {
        return (this._enabled || manual) && this._pauseReasons.size === 0 && !this._destroyed &&
            this._agentState === 'idle' && !this._activeAction;
    }

    _scheduleNext() {
        if (!this._canAct() || this._timer ||
            !this._actions.some(action => !this._disabledActions.has(action.id)))
            return;
        const span = Math.max(0, this._maxIdleMs - this._minIdleMs);
        const delay = this._minIdleMs + Math.floor(this._random() * (span + 1));
        const generation = this._timerGeneration;
        this._timer = this._schedule(() => {
            if (this._destroyed || generation !== this._timerGeneration)
                return;
            this._timer = 0;
            this._chooseAction();
        }, delay);
    }

    _chooseAction() {
        if (!this._canAct())
            return;
        const now = this._now();
        const suspended = this._suspendedAction;
        this._suspendedAction = null;
        if (suspended && now <= suspended.expiresAt && !this._disabledActions.has(suspended.action.id)) {
            this._beginAction({...suspended.action, durationMs: suspended.remainingMs});
            return;
        }
        const available = this._actions.filter(action => !this._disabledActions.has(action.id) &&
            (this._cooldowns.get(action.id) ?? 0) <= now);
        if (available.length === 0) {
            this._scheduleNext();
            return;
        }
        const totalWeight = available.reduce((sum, action) => sum + action.weight, 0);
        let pick = this._random() * totalWeight;
        const action = available.find(candidate => (pick -= candidate.weight) < 0) ?? available.at(-1);
        this._beginAction(action);
    }

    _beginAction(action) {
        // A manual action may replace the idle timer scheduled by resume().
        // Keep the completed action as the only owner of a pending timer.
        this._clearTimer();
        this._activeAction = action;
        this._actionStartedAt = this._now();
        this._cooldowns.set(action.id, this._actionStartedAt + action.cooldownMs);
        this._onAction?.(action);
        if (this._destroyed || this._activeAction !== action)
            return;
        const generation = this._timerGeneration;
        this._timer = this._schedule(() => {
            if (this._destroyed || generation !== this._timerGeneration)
                return;
            this._timer = 0;
            this._finishAction();
            this._scheduleNext();
        }, action.durationMs);
    }

    _finishAction() {
        if (!this._activeAction)
            return;
        this._activeAction = null;
        this._actionStartedAt = 0;
        this._onAction?.(null);
    }

    _clearTimer() {
        this._timerGeneration++;
        if (!this._timer)
            return;
        this._cancel(this._timer);
        this._timer = 0;
    }

    _suspendForAgent() {
        const action = this._activeAction;
        if (!this._enabled || !action?.resumeAfterAgent) {
            if (action)
                this._suspendedAction = null;
            return;
        }
        const now = this._now();
        const remainingMs = Math.ceil(Math.max(0, action.durationMs - Math.max(0, now - this._actionStartedAt)));
        this._suspendedAction = remainingMs > 0
            ? {action, remainingMs, expiresAt: now + RESUME_WINDOW_MS}
            : null;
    }
}
