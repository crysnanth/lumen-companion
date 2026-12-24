// Mutter notifies positive idle transitions and the next user activity.
// No polling is needed, and one idle episode can produce at most one prompt.
export class IdleDialogueMonitor {
    constructor(monitor, onIdle) {
        this._monitor = monitor;
        this._onIdle = onIdle;
        this._idleWatch = 0;
        this._activeWatch = 0;
        this._interval = 0;
        this._generation = 0;
    }

    configure(enabled, intervalMs) {
        const interval = Number.isFinite(intervalMs) && intervalMs > 0 ? Math.round(intervalMs) : 0;
        if (!enabled || !interval || !this._monitor) {
            this.stop();
            return;
        }
        if (this._idleWatch && this._interval === interval)
            return;
        this.stop();
        this._interval = interval;
        const generation = this._generation;
        // Enabling while the user is already idle should wait for a new
        // activity cycle instead of showing an immediate surprise prompt.
        if (this._monitor.get_idletime() >= interval)
            this._watchActivity(generation);
        this._idleWatch = this._monitor.add_idle_watch(interval, () => {
            if (generation !== this._generation || this._activeWatch)
                return;
            this._watchActivity(generation);
            this._onIdle?.();
        });
    }

    _watchActivity(generation) {
        if (this._activeWatch)
            return;
        this._activeWatch = this._monitor.add_user_active_watch((_monitor, watchId) => {
            if (generation !== this._generation)
                return;
            this._monitor.remove_watch(watchId);
            this._activeWatch = 0;
        });
    }

    stop() {
        this._generation++;
        if (this._idleWatch)
            this._monitor?.remove_watch(this._idleWatch);
        if (this._activeWatch)
            this._monitor?.remove_watch(this._activeWatch);
        this._idleWatch = 0;
        this._activeWatch = 0;
        this._interval = 0;
    }

    destroy() {
        this.stop();
        this._monitor = null;
        this._onIdle = null;
    }
}
