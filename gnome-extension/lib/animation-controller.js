import GLib from 'gi://GLib';
import {ANIMATION_MANIFEST} from './animation-manifest.js';

export class AnimationController {
    constructor(onFrame, manifest = ANIMATION_MANIFEST, {
        schedule = (delay, callback) => GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, callback),
        cancel = id => GLib.Source.remove(id),
        now = () => GLib.get_monotonic_time() / 1000,
        onComplete = null,
    } = {}) {
        this._onFrame = onFrame;
        this._schedule = schedule;
        this._cancel = cancel;
        this._now = now;
        this._onComplete = onComplete;
        this._destroyed = false;
        this._generation = 0;
        const ids = new Set();
        for (const animation of manifest) {
            if (typeof animation.id !== 'string' || ids.has(animation.id) || !Array.isArray(animation.files) ||
                animation.files.length === 0 || !Array.isArray(animation.delays) ||
                animation.delays.length !== animation.files.length ||
                animation.delays.some(delay => !Number.isFinite(delay) || delay < 1) ||
                (animation.mirrorX?.length && animation.mirrorX.length !== animation.files.length) ||
                typeof animation.loop !== 'boolean')
                throw new TypeError(`Invalid animation manifest entry: ${animation.id}`);
            ids.add(animation.id);
        }
        this._animations = new Map(manifest.map(animation => [animation.id, animation]));
        this._state = null;
        this._step = 0;
        this._sourceId = 0;
        this._resumeState = 'idle';
        this._animationsEnabled = true;
        this._walkSpeed = 115;
        this._timedAction = null;
    }

    setWalkSpeed(speed) {
        if (this._destroyed)
            return;
        const value = Number.isFinite(speed) ? Math.min(220, Math.max(50, speed)) : 115;
        if (value === this._walkSpeed)
            return;
        this._walkSpeed = value;
        if (this._animations.get(this._state)?.speedScaled) {
            this._removeSource();
            this._scheduleNextFrame();
        }
    }

    _frameDelay(animation, step) {
        const delay = animation.delays[step];
        return animation.speedScaled
            ? Math.max(70, Math.round(delay * 115 / this._walkSpeed))
            : delay;
    }

    setAnimationsEnabled(enabled) {
        if (this._destroyed)
            return;
        if (this._animationsEnabled === enabled)
            return;

        this._animationsEnabled = enabled;
        if (!this._state)
            return;

        this._removeSource();
        this._step = this._timedAction && enabled
            ? this._getTimedFrame(this._animations.get(this._state)).step : 0;
        this._publishFrame();
        this._scheduleNextFrame();
    }

    // An autonomous action owns the end of its presentation. A non-looping
    // sequence is fitted to that action's duration and holds its final frame
    // until the behavior controller ends or interrupts it.
    setAutonomousAction(action, agentState = 'idle') {
        if (!action) {
            this.setState(agentState);
            return;
        }
        this.setState(action.animation, agentState, {durationMs: action.durationMs});
    }

    setState(state, resumeState = 'idle', {durationMs = null} = {}) {
        if (this._destroyed)
            return;
        const fallback = this._animations.has('idle') ? 'idle' : this._animations.keys().next().value;
        state = this._animations.has(state) ? state : fallback;
        resumeState = this._animations.has(resumeState) ? resumeState : fallback;
        if (!state)
            return;

        this._resumeState = resumeState;
        const duration = !this._animations.get(state).loop && Number.isFinite(durationMs) && durationMs > 0
            ? durationMs : null;
        if (this._state === state && (this._timedAction?.durationMs ?? null) === duration)
            return;

        this._removeSource();
        this._state = state;
        this._step = 0;
        this._timedAction = duration ? {durationMs: duration, startedAt: this._now()} : null;
        this._publishFrame();
        this._scheduleNextFrame();
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._removeSource();
        this._onFrame = null;
        this._onComplete = null;
        this._state = null;
        this._timedAction = null;
    }

    _publishFrame() {
        this._onFrame?.(this._state, this._step);
    }

    _getTimedFrame(animation) {
        const {durationMs, startedAt} = this._timedAction;
        const elapsed = Math.max(0, this._now() - startedAt);
        const total = animation.delays.reduce((sum, delay) => sum + delay, 0);
        let cumulative = 0;
        for (let step = 0; step < animation.delays.length; step++) {
            cumulative += animation.delays[step];
            const end = durationMs * cumulative / total;
            if (elapsed < end || step === animation.delays.length - 1)
                return {step, remaining: Math.max(1, Math.ceil(end - elapsed))};
        }
        return {step: animation.delays.length - 1, remaining: 1};
    }

    _scheduleNextFrame() {
        if (this._destroyed || this._sourceId || !this._state)
            return;
        const animation = this._animations.get(this._state);
        if (this._timedAction) {
            const generation = this._generation;
            if (!this._animationsEnabled)
                return;
            const frame = this._getTimedFrame(animation);
            if (frame.step !== this._step) {
                this._step = frame.step;
                this._publishFrame();
                if (this._destroyed || generation !== this._generation || !this._timedAction || this._sourceId)
                    return;
            }
            if (this._step === animation.files.length - 1)
                return;
            this._sourceId = this._schedule(frame.remaining, () => {
                if (this._destroyed || generation !== this._generation)
                    return GLib.SOURCE_REMOVE;
                this._sourceId = 0;
                this._generation++;
                this._scheduleNextFrame();
                return GLib.SOURCE_REMOVE;
            });
            return;
        }
        if (animation.loop && (animation.files.length === 1 || !this._animationsEnabled))
            return;
        const finish = !animation.loop &&
            (!this._animationsEnabled || this._step === animation.files.length - 1);
        const delay = !this._animationsEnabled
            ? animation.delays.reduce((total, value) => total + value, 0)
            : this._frameDelay(animation, this._step);
        const generation = this._generation;
        this._sourceId = this._schedule(delay, () => {
            // A removed source may already have been dispatched by a nested
            // main loop. It must not affect a newer source or a disposed view.
            if (this._destroyed || generation !== this._generation)
                return GLib.SOURCE_REMOVE;
            this._sourceId = 0;
            this._generation++;
            if (finish) {
                const finished = this._state;
                const resume = this._resumeState;
                this.setState(resume);
                if (!this._destroyed && this._state === resume && finished !== resume)
                    this._onComplete?.(finished);
            } else {
                this._step = (this._step + 1) % animation.files.length;
                this._publishFrame();
                this._scheduleNextFrame();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _removeSource() {
        this._generation++;
        if (this._sourceId) {
            this._cancel(this._sourceId);
            this._sourceId = 0;
        }
    }
}
