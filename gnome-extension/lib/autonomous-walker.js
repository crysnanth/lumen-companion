import GLib from 'gi://GLib';
import {clampPosition, findAdjacentMonitors, findMonitorForPet, getWorkArea} from './monitor-geometry.js';

const STEP_MS = 60;
const DEFAULT_SPEED = 115;
const WORK_AREA_INSET = 12;

function canWalkInArea(area, size, horizontal) {
    return area.width >= size.width && area.height >= size.height &&
        (horizontal ? area.width > size.width : area.height > size.height);
}

function getUsableSharedSpan(currentArea, nextArea, size, horizontal) {
    const start = horizontal ? Math.max(currentArea.y, nextArea.y) : Math.max(currentArea.x, nextArea.x);
    const end = horizontal
        ? Math.min(currentArea.bottom, nextArea.bottom)
        : Math.min(currentArea.right, nextArea.right);
    const extent = horizontal ? size.height : size.width;
    return end - start >= extent ? {min: start, max: end - extent} : null;
}

function hasOpenSeam(current, currentArea, next, nextArea, direction) {
    // The inset is a visual margin. A larger gap indicates a reserved edge
    // such as a dock, which the sprite must not cross.
    switch (direction) {
    case 'right':
        return currentArea.right >= current.x + current.width - WORK_AREA_INSET &&
            nextArea.x <= next.x + WORK_AREA_INSET;
    case 'left':
        return currentArea.x <= current.x + WORK_AREA_INSET &&
            nextArea.right >= next.x + next.width - WORK_AREA_INSET;
    case 'down':
        return currentArea.bottom >= current.y + current.height - WORK_AREA_INSET &&
            nextArea.y <= next.y + WORK_AREA_INSET;
    case 'up':
        return currentArea.y <= current.y + WORK_AREA_INSET &&
            nextArea.bottom >= next.y + next.height - WORK_AREA_INSET;
    default:
        return false;
    }
}

/** Moves only while active; no timer is kept while paused or at rest. */
export class AutonomousWalker {
    constructor({getPosition, setPosition, getSize, getMonitors, getWorkAreaForMonitor, canEnterMonitor = null,
        onStopped = null,
        onDirectionChanged = null,
        schedule = (callback, delay) => GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => callback()),
        cancel = id => GLib.Source.remove(id), random = Math.random,
        now = () => GLib.get_monotonic_time() / 1000} = {}) {
        this._getPosition = getPosition;
        this._setPosition = setPosition;
        this._getSize = getSize;
        this._getMonitors = getMonitors;
        this._getWorkAreaForMonitor = getWorkAreaForMonitor;
        this._canEnterMonitor = canEnterMonitor;
        this._onStopped = onStopped;
        this._onDirectionChanged = onDirectionChanged;
        this._schedule = schedule;
        this._cancel = cancel;
        this._random = random;
        this._now = now;
        this._sourceId = 0;
        this._deadline = 0;
        this._direction = 1;
        this._speed = DEFAULT_SPEED;
        this._roamAll = true;
        this._monitor = null;
        this._crossingMonitorSeam = false;
        this._destroyed = false;
        this._generation = 0;
    }

    start({durationMs = 6000, speed = DEFAULT_SPEED, roamAll = true, direction = null} = {}) {
        if (this._destroyed || this._sourceId)
            return false;
        const monitors = this._getMonitors();
        if (!monitors.length)
            return false;
        const generation = ++this._generation;
        this._speed = speed;
        this._roamAll = roamAll;
        this._crossingMonitorSeam = false;
        this._monitor = findMonitorForPet(this._getPosition(), this._getSize(), monitors);
        const area = getWorkArea(this._monitor,
            this._getWorkAreaForMonitor?.(this._monitor.index) ?? null, WORK_AREA_INSET);
        const size = this._getSize();
        const available = roamAll
            ? ['left', 'right', 'up', 'down'].filter(side =>
                findAdjacentMonitors(this._monitor, side, monitors).length > 0)
            : [];
        const choices = available.length ? available : ['left', 'right'];
        this._direction = direction ?? choices[Math.floor(this._random() * choices.length)];
        const horizontal = this._direction === 'left' || this._direction === 'right';
        if (!canWalkInArea(area, size, horizontal))
            return false;
        // Let the first step gradually recover any out-of-bounds placement.
        if (this._destroyed || generation !== this._generation)
            return false;
        this._onDirectionChanged?.(this._direction);
        if (this._destroyed || generation !== this._generation)
            return false;
        this._deadline = this._now() + durationMs;
        this._sourceId = this._schedule(() => this._step(generation), STEP_MS);
        return true;
    }

    get direction() {
        return this._direction;
    }

    stop() {
        this._generation++;
        const wasActive = Boolean(this._sourceId);
        if (this._sourceId) {
            this._cancel(this._sourceId);
            this._sourceId = 0;
        }
        this._deadline = 0;
        if (wasActive)
            this._onStopped?.();
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this.stop();
        this._onStopped = null;
        this._onDirectionChanged = null;
    }

    _step(generation) {
        if (this._destroyed || generation !== this._generation)
            return GLib.SOURCE_REMOVE;
        if (this._now() >= this._deadline) {
            this._sourceId = 0;
            this._generation++;
            this._deadline = 0;
            this._onStopped?.();
            return GLib.SOURCE_REMOVE;
        }

        const monitors = this._getMonitors();
        if (!monitors.length) {
            this._sourceId = 0;
            this._generation++;
            this._onStopped?.();
            return GLib.SOURCE_REMOVE;
        }
        const monitorChanged = !monitors.includes(this._monitor);
        if (monitorChanged) {
            this._monitor = findMonitorForPet(this._getPosition(), this._getSize(), monitors);
            this._crossingMonitorSeam = false;
        }

        const workArea = getWorkArea(this._monitor,
            this._getWorkAreaForMonitor?.(this._monitor.index) ?? null, WORK_AREA_INSET);
        const size = this._getSize();
        let position = this._getPosition();
        const horizontal = this._direction === 'left' || this._direction === 'right';
        if (!canWalkInArea(workArea, size, horizontal)) {
            this._sourceId = 0;
            this._generation++;
            this._deadline = 0;
            this._onStopped?.();
            return GLib.SOURCE_REMOVE;
        }

        // A disconnected monitor can leave the sprite entirely off screen.
        // Restore it immediately before continuing on the remaining display.
        if (monitorChanged) {
            const restored = clampPosition(position, size, workArea);
            this._setPosition(restored.x, restored.y);
            if (this._destroyed || generation !== this._generation)
                return GLib.SOURCE_REMOVE;
            position = restored;
        }

        // A manual placement or a changed panel/dock can leave the sprite
        // outside the new work area. Return at walking speed, without jumping.
        // When traversing monitors, preserve the travel axis across the seam.
        const bounded = clampPosition(position, size, workArea);
        const target = !this._crossingMonitorSeam ? bounded : horizontal
            ? {x: position.x, y: bounded.y}
            : {x: bounded.x, y: position.y};
        const dx = target.x - position.x;
        const dy = target.y - position.y;
        const distance = Math.hypot(dx, dy);
        if (distance > 0) {
            if (horizontal && dx !== 0) {
                const direction = dx < 0 ? 'left' : 'right';
                if (direction !== this._direction) {
                    this._direction = direction;
                    this._onDirectionChanged?.(direction);
                }
            }
            if (this._destroyed || generation !== this._generation)
                return GLib.SOURCE_REMOVE;
            const scale = Math.min(1, this._speed * STEP_MS / 1000 / distance);
            this._setPosition(position.x + dx * scale, position.y + dy * scale);
            if (this._destroyed || generation !== this._generation)
                return GLib.SOURCE_REMOVE;
            this._sourceId = this._schedule(() => this._step(generation), STEP_MS);
            return GLib.SOURCE_REMOVE;
        }
        const sign = ['left', 'up'].includes(this._direction) ? -1 : 1;
        const min = horizontal ? workArea.x : workArea.y;
        const max = horizontal
            ? Math.max(workArea.x, workArea.x + workArea.width - size.width)
            : Math.max(workArea.y, workArea.y + workArea.height - size.height);
        const next = (horizontal ? position.x : position.y) + sign * this._speed * STEP_MS / 1000;
        if (next < min || next > max) {
            const candidates = this._roamAll
                ? findAdjacentMonitors(this._monitor, this._direction, monitors).flatMap(candidate => {
                    const candidateArea = getWorkArea(candidate,
                        this._getWorkAreaForMonitor?.(candidate.index) ?? null, WORK_AREA_INSET);
                    const span = getUsableSharedSpan(workArea, candidateArea, size, horizontal);
                    return canWalkInArea(candidateArea, size, horizontal) && span &&
                        hasOpenSeam(this._monitor, workArea, candidate, candidateArea, this._direction) &&
                        (this._canEnterMonitor?.(candidate) ?? true) ? [{monitor: candidate, span}] : [];
                }) : [];
            const coordinate = horizontal ? position.y : position.x;
            const adjacent = candidates.find(({span}) => coordinate >= span.min && coordinate <= span.max)?.monitor;
            if (!adjacent && candidates.length && !this._crossingMonitorSeam) {
                // Offset displays may share only part of an edge. Approach the
                // nearest usable part at walking speed before crossing it.
                const targets = candidates.map(({span}) => Math.min(Math.max(coordinate, span.min), span.max));
                const aligned = targets.reduce((best, target) =>
                    Math.abs(target - coordinate) < Math.abs(best - coordinate) ? target : best);
                const edge = sign < 0 ? min : max;
                const dx = (horizontal ? edge : aligned) - position.x;
                const dy = (horizontal ? aligned : edge) - position.y;
                const distance = Math.hypot(dx, dy);
                if (distance > 0) {
                    const scale = Math.min(1, this._speed * STEP_MS / 1000 / distance);
                    this._setPosition(position.x + dx * scale, position.y + dy * scale);
                    if (this._destroyed || generation !== this._generation)
                        return GLib.SOURCE_REMOVE;
                    this._sourceId = this._schedule(() => this._step(generation), STEP_MS);
                    return GLib.SOURCE_REMOVE;
                }
            }
            if (adjacent) {
                this._crossingMonitorSeam = true;
                const nextX = horizontal ? next : position.x;
                const nextY = horizontal ? position.y : next;
                this._setPosition(nextX, nextY);
                if (this._destroyed || generation !== this._generation)
                    return GLib.SOURCE_REMOVE;
                if ((this._direction === 'right' && nextX >= adjacent.x) ||
                    (this._direction === 'left' && nextX + size.width <= adjacent.x + adjacent.width) ||
                    (this._direction === 'down' && nextY >= adjacent.y) ||
                    (this._direction === 'up' && nextY + size.height <= adjacent.y + adjacent.height)) {
                    this._monitor = adjacent;
                    this._crossingMonitorSeam = false;
                    // Keep this step's position. The next step recovers the
                    // destination's inset at walking speed without a jump.
                }
            } else {
                if (this._crossingMonitorSeam) {
                    // A previously open seam may have become reserved while
                    // crossing. Return gradually to the current work area.
                    this._crossingMonitorSeam = false;
                    this._sourceId = this._schedule(() => this._step(generation), STEP_MS);
                    return GLib.SOURCE_REMOVE;
                }
                this._direction = this._direction === 'left' ? 'right' :
                    this._direction === 'right' ? 'left' :
                        this._direction === 'up' ? 'down' : 'up';
                this._onDirectionChanged?.(this._direction);
                if (this._destroyed || generation !== this._generation)
                    return GLib.SOURCE_REMOVE;
                const nextX = horizontal ? (this._direction === 'left' || this._direction === 'right' ? next : position.x) : position.x;
                const nextY = horizontal ? position.y : next;
                const clamped = clampPosition({x: nextX, y: nextY}, size, workArea);
                this._setPosition(clamped.x, clamped.y);
            }
        } else {
            this._setPosition(horizontal ? next : position.x, horizontal ? position.y : next);
        }
        if (this._destroyed || generation !== this._generation)
            return GLib.SOURCE_REMOVE;
        this._sourceId = this._schedule(() => this._step(generation), STEP_MS);
        return GLib.SOURCE_REMOVE;
    }
}
