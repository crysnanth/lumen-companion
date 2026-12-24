import GLib from 'gi://GLib';

export const AUTONOMOUS_ACTIONS = Object.freeze([
    {id: 'walk', animation: 'walk-right', minDurationMs: 3500, durationMs: 7000, weight: 2, cooldownMs: 30000},
    {id: 'look', animation: 'looking', minDurationMs: 2200, durationMs: 3200, weight: 3, cooldownMs: 18000,
        resumeAfterAgent: true},
    {id: 'pet', animation: 'patted', durationMs: 1800, weight: 1, cooldownMs: 20000, spontaneous: false},
    {id: 'sit', animation: 'sitting', minDurationMs: 4000, durationMs: 8000, weight: 2, cooldownMs: 24000,
        resumeAfterAgent: true},
    {id: 'stretch', animation: 'stretching', minDurationMs: 2600, durationMs: 3200, weight: 2, cooldownMs: 30000},
    {id: 'wave', animation: 'waving', minDurationMs: 1800, durationMs: 3000, weight: 1, cooldownMs: 45000},
    {id: 'sleep', animation: 'sleeping-cozy', minDurationMs: 9000, durationMs: 18000, weight: 1, cooldownMs: 60000,
        resumeAfterAgent: true},
]);

const RESUME_WINDOW_MS = 60000;
const MAX_ACTION_MS = 18000;
const MAX_CONSECUTIVE_ACTIONS = 2;
const IDLE_RANGES = [[45000, 90000], [18000, 45000], [10000, 22000]];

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
        minIdleMs = null,
        maxIdleMs = null,
        frequency = 1,
        actions = AUTONOMOUS_ACTIONS,
    } = {}) {
        this._onAction = onAction;
        this._schedule = schedule;
        this._cancel = cancel;
        this._random = random;
        this._now = now;
        this._frequency = Number.isInteger(frequency) && IDLE_RANGES[frequency] ? frequency : 1;
        this._idleRange = [minIdleMs ?? IDLE_RANGES[this._frequency][0], maxIdleMs ?? IDLE_RANGES[this._frequency][1]];
        if (this._idleRange.some(value => !Number.isFinite(value) || value < 1) ||
            this._idleRange[1] < this._idleRange[0])
            throw new TypeError('Invalid idle interval');
        this._quietMode = false;
        const ids = new Set();
        this._actions = actions.map(action => {
            if (typeof action.id !== 'string' || !action.id || ids.has(action.id) ||
                !Number.isFinite(action.durationMs) || action.durationMs < 1 ||
                (action.minDurationMs !== undefined && (!Number.isFinite(action.minDurationMs) ||
                    action.minDurationMs < 1 || action.minDurationMs > action.durationMs)) ||
                !Number.isFinite(action.weight) || action.weight < 0 ||
                !Number.isFinite(action.cooldownMs) || action.cooldownMs < 0)
                throw new TypeError(`Invalid autonomous action: ${action.id}`);
            ids.add(action.id);
            return {...action};
        });
        this._cooldowns = new Map();
        this._lastSpontaneousAction = null;
        this._consecutiveActions = 0;
        this._disabledActions = new Set();
        this._timer = 0;
        this._timerGeneration = 0;
        this._activeAction = null;
        this._actionStartedAt = 0;
        this._hovered = false;
        this._hoverDirection = 'center';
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

    get canStartIdleDialogue() {
        return !this._destroyed && this._agentState === 'idle' &&
            this._pauseReasons.size === 0 && !this._activeAction && !this._hovered;
    }

    setEnabled(enabled) {
        enabled = Boolean(enabled);
        if (this._destroyed || this._enabled === enabled)
            return;
        this._enabled = enabled;
        if (!this._enabled) {
            this._suspendedAction = null;
            this._clearTimer();
            // Hover is a manual pointer interaction. Keep it active when
            // spontaneous actions are disabled, or restore it after canceling
            // an action the pointer entered during.
            if (this._activeAction?.id !== 'hover')
                this._finishAction();
            this._scheduleNext();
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
        if (this._destroyed || !this._actions.some(action => action.id === id) ||
            this._disabledActions.has(id) === !enabled)
            return;
        if (enabled) {
            this._disabledActions.delete(id);
        } else {
            this._disabledActions.add(id);
            if (this._suspendedAction?.action.id === id)
                this._suspendedAction = null;
            if (this._activeAction?.id === id) {
                this._clearTimer();
                this._finishAction();
            }
        }
        this._restartIdle();
    }

    setFrequency(frequency) {
        const selected = Number.isInteger(frequency) && IDLE_RANGES[frequency] ? frequency : 1;
        if (this._destroyed || selected === this._frequency)
            return;
        this._frequency = selected;
        this._idleRange = IDLE_RANGES[selected];
        this._restartIdle();
    }

    setQuietMode(enabled) {
        enabled = Boolean(enabled);
        if (this._destroyed || this._quietMode === enabled)
            return;
        this._quietMode = enabled;
        if (enabled && this._activeAction?.id === 'walk') {
            this._clearTimer();
            this._finishAction();
        }
        this._restartIdle();
    }

    pause(reason = 'manual') {
        if (this._destroyed || this._pauseReasons.has(reason))
            return;
        this._pauseReasons.add(reason);
        // A local question can safely resume the same resumable idle action
        // after dismissal. Other pauses still discard suspended movement.
        if (reason === 'dialogue')
            this._suspendForAgent();
        else
            this._suspendedAction = null;
        this._clearTimer();
        this._finishAction();
    }

    resume(reason = 'manual') {
        if (!this._destroyed && this._pauseReasons.delete(reason))
            this._scheduleNext();
    }

    cancelCurrent() {
        this._suspendedAction = null;
        this._clearTimer();
        this._finishAction();
        this._scheduleNext();
    }

    requestAction(id, {manual = true, allowDuringDialogue = false} = {}) {
        const action = this._actions.find(candidate => candidate.id === id && this._isAllowed(candidate));
        if (!action || (!manual && (!this._isSpontaneous(action) || (this._cooldowns.get(id) ?? 0) > this._now())))
            return false;
        // An explicit choice may replace pointer tracking, but never an agent
        // state, a pause or another deliberate action.
        if (manual && this._activeAction?.id === 'hover' && this._pauseReasons.size === 0 &&
            this._agentState === 'idle') {
            this._clearTimer();
            this._finishAction();
        }
        const dialogueOnly = manual && allowDuringDialogue && !this._destroyed &&
            this._agentState === 'idle' && !this._activeAction && this._pauseReasons.size === 1 &&
            this._pauseReasons.has('dialogue');
        if (!this._canAct(manual) && !dialogueOnly)
            return false;
        this._suspendedAction = null;
        this._beginAction(action, {spontaneous: !manual});
        return true;
    }

    // Click feedback is allowed while its panel or local dialogue is open.
    // Other pauses and agent states keep presentation ownership.
    requestReaction(id = 'wave') {
        if (this._destroyed || this._agentState !== 'idle' ||
            [...this._pauseReasons].some(reason => !['panel', 'dialogue'].includes(reason)) ||
            !['wave', 'pet'].includes(id))
            return false;
        const action = this._actions.find(candidate => candidate.id === id && this._isAllowed(candidate));
        if (!action || (this._activeAction && this._activeAction.id !== 'hover'))
            return false;
        this._clearTimer();
        this._finishAction();
        if (!this._pauseReasons.has('dialogue'))
            this._suspendedAction = null;
        this._beginAction(action);
        return true;
    }

    // Hover lasts for the pointer's stay over the pet and never interrupts a
    // deliberate action or an agent's state.
    setHovered(hovered, direction = null) {
        if (this._destroyed)
            return;
        this._hovered = Boolean(hovered);
        if (direction && ['left', 'center', 'right'].includes(direction))
            this._hoverDirection = direction;
        if (!hovered) {
            this._hoverDirection = 'center';
            if (this._activeAction?.id === 'hover') {
                this._clearTimer();
                this._finishAction();
                this._scheduleNext();
            }
            return;
        }
        const animation = this._hoverDirection === 'center' ? 'looking' : `gaze-${this._hoverDirection}`;
        if (this._activeAction?.id === 'hover') {
            if (this._activeAction.animation !== animation) {
                this._activeAction = {id: 'hover', animation};
                this._onAction?.(this._activeAction);
            }
            return;
        }
        if (!this._canAct(true) || this._activeAction)
            return;
        this._clearTimer();
        this._suspendedAction = null;
        this._activeAction = {id: 'hover', animation};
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

    _isAllowed(action) {
        return !this._disabledActions.has(action.id) && !(this._quietMode && action.id === 'walk');
    }

    _isSpontaneous(action) {
        return this._isAllowed(action) && action.spontaneous !== false &&
            Number.isFinite(action.weight) && action.weight > 0;
    }

    _selectionPool() {
        const actions = this._actions.filter(action => this._isSpontaneous(action));
        if (this._consecutiveActions >= MAX_CONSECUTIVE_ACTIONS && actions.some(action =>
            action.id !== this._lastSpontaneousAction))
            return actions.filter(action => action.id !== this._lastSpontaneousAction);
        return actions;
    }

    _randomUnit() {
        const value = this._random();
        return Number.isFinite(value) ? Math.min(1 - Number.EPSILON, Math.max(0, value)) : 0;
    }

    _restartIdle() {
        // Settings can change during an action. Keep its deadline and only
        // replace a pending idle source when the action has finished.
        if (this._activeAction)
            return;
        this._clearTimer();
        this._scheduleNext();
    }

    _scheduleTimer(delay, callback) {
        const generation = ++this._timerGeneration;
        this._timer = this._schedule(() => {
            if (this._destroyed || generation !== this._timerGeneration)
                return;
            this._timer = 0;
            this._timerGeneration++;
            callback();
        }, Math.max(1, Math.ceil(delay)));
    }

    _canResumeSuspended(now) {
        const suspended = this._suspendedAction;
        return Boolean(suspended && now <= suspended.expiresAt && this._isAllowed(suspended.action));
    }

    _scheduleNext() {
        // Hover is a pointer state, and an enter event need not be emitted
        // again after an agent alert or a pause releases the presentation.
        if (this._hovered && this._canAct(true)) {
            this.setHovered(true);
            return;
        }
        if (!this._canAct() || this._timer)
            return;
        const now = this._now();
        const actions = this._selectionPool();
        const canResume = this._canResumeSuspended(now);
        if (!actions.length && !canResume)
            return;
        const [minimum, maximum] = this._quietMode ? [60000, 120000] : this._idleRange;
        const span = Math.max(0, maximum - minimum);
        const idleDelay = minimum + Math.floor(this._randomUnit() * (span + 1));
        // Sleep directly until the first eligible cooldown. No periodic
        // wakeups are needed while every action is cooling down.
        const cooldownDelay = canResume ? 0 : Math.min(...actions.map(action =>
            Math.max(0, (this._cooldowns.get(action.id) ?? 0) - now)));
        this._scheduleTimer(Math.max(idleDelay, cooldownDelay), () => this._chooseAction());
    }

    _chooseAction() {
        if (!this._canAct())
            return;
        const now = this._now();
        const suspended = this._canResumeSuspended(now) ? this._suspendedAction : null;
        this._suspendedAction = null;
        if (suspended) {
            this._beginAction({...suspended.action, durationMs: suspended.remainingMs}, {resumed: true});
            return;
        }
        const available = this._selectionPool().filter(action =>
            (this._cooldowns.get(action.id) ?? 0) <= now);
        if (available.length === 0) {
            this._scheduleNext();
            return;
        }
        const totalWeight = available.reduce((sum, action) => sum + action.weight, 0);
        let pick = this._randomUnit() * totalWeight;
        const action = available.find(candidate => (pick -= candidate.weight) < 0) ?? available.at(-1);
        this._beginAction(action, {spontaneous: true});
    }

    _beginAction(action, {spontaneous = false, resumed = false} = {}) {
        // A manual action may replace the idle timer scheduled by resume().
        // Keep the completed action as the only owner of a pending timer.
        this._clearTimer();
        const maximum = Math.min(MAX_ACTION_MS, Math.max(1, action.durationMs));
        const minimum = Math.min(maximum, Math.max(1, action.minDurationMs ?? maximum));
        const durationMs = spontaneous
            ? minimum + Math.floor(this._randomUnit() * (maximum - minimum + 1)) : maximum;
        action = {...action, durationMs};
        this._activeAction = action;
        this._actionStartedAt = this._now();
        if (!resumed)
            this._cooldowns.set(action.id, this._actionStartedAt + Math.max(0, action.cooldownMs ?? 0));
        if (spontaneous) {
            this._consecutiveActions = this._lastSpontaneousAction === action.id ? this._consecutiveActions + 1 : 1;
            this._lastSpontaneousAction = action.id;
        }
        this._onAction?.(action);
        if (this._destroyed || this._activeAction !== action)
            return;
        this._scheduleTimer(durationMs, () => {
            this._finishAction();
            this._scheduleNext();
        });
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
