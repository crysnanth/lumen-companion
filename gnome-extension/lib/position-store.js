import {clampPosition, findMonitorForPet, getWorkArea} from './monitor-geometry.js';

function clamp(value, minimum, maximum) {
    return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}

export function getMonitorGeometryKey(monitor) {
    return [monitor.x, monitor.y, monitor.width, monitor.height].join(',');
}

// Shell replaces its monitor objects before emitting monitors-changed.
export function snapshotMonitors(monitors) {
    return monitors.map(({index, x, y, width, height, geometry_scale}) =>
        ({index, x, y, width, height, geometry_scale}));
}

function overlapArea(a, b) {
    return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
        Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
}

function matchMonitors(previous, current) {
    const matches = new Map();
    const remaining = new Set(current);
    const match = (old, next) => {
        matches.set(old, next);
        remaining.delete(next);
    };

    // Geometry survives index reordering. Match it before considering moves
    // or scale changes so one removed monitor cannot claim a surviving one.
    for (const old of previous) {
        const exact = [...remaining].find(next => getMonitorGeometryKey(next) === getMonitorGeometryKey(old));
        if (exact)
            match(old, exact);
    }
    for (const old of previous.filter(item => !matches.has(item))) {
        const sameSize = [...remaining].filter(next => next.width === old.width && next.height === old.height);
        const oldWithSize = previous.filter(item => !matches.has(item) &&
            item.width === old.width && item.height === old.height);
        if (sameSize.length === 1 && oldWithSize.length === 1)
            match(old, sameSize[0]);
    }
    for (const old of previous.filter(item => !matches.has(item))) {
        const sameIndex = [...remaining].find(next => next.index === old.index && overlapArea(old, next) > 0);
        if (sameIndex)
            match(old, sameIndex);
    }
    return matches;
}

// Preserve the live position on a surviving monitor, even during a walk.
// Coordinates and work areas from Shell are already in logical pixels.
export function reconcileMonitorPosition(position, size, previous, monitors, getWorkAreaForMonitor = null,
    previousSize = size) {
    if (!monitors.length)
        return null;
    const areas = monitors.map(monitor => getWorkArea(monitor,
        getWorkAreaForMonitor?.(monitor.index) ?? null, 0));
    const fitting = monitors.filter((_monitor, index) => areas[index].width >= size.width &&
        areas[index].height >= size.height);
    if (!fitting.length)
        return null;

    const old = previous.length ? findMonitorForPet(position, previousSize, previous) : null;
    const matched = old ? matchMonitors(previous, monitors).get(old) : null;
    const candidate = matched
        ? {x: position.x + matched.x - old.x, y: position.y + matched.y - old.y}
        : position;
    // Preserve a position spanning a shared edge if it remains fully covered.
    if (isPositionCoveredByMonitors(candidate, size, areas))
        return {position: candidate, matched: Boolean(matched)};

    const target = fitting.includes(matched) ? matched : findMonitorForPet(candidate, size, fitting);
    return {position: clampPosition(candidate, size, areas[monitors.indexOf(target)]), matched: Boolean(matched)};
}

/** Keeps a forced relocation separate from a position the pet actually moved to. */
export class MonitorLayoutState {
    constructor(monitors) {
        this._monitors = snapshotMonitors(monitors);
        this._returnPosition = null;
        this._movementPending = false;
    }

    get hasPendingMovement() {
        return this._movementPending;
    }

    get hasReturnPosition() {
        return Boolean(this._returnPosition);
    }

    get hasMonitors() {
        return this._monitors.length > 0;
    }

    noteMovement(previous, next) {
        if (previous.x === next.x && previous.y === next.y)
            return;
        this._returnPosition = null;
        this._movementPending = true;
    }

    markSaved() {
        this._returnPosition = null;
        this._movementPending = false;
    }

    reconcile(position, size, monitors, getWorkAreaForMonitor = null) {
        if (!monitors.length)
            return null;
        let result = reconcileMonitorPosition(position, size, this._monitors, monitors, getWorkAreaForMonitor);
        if (this._returnPosition) {
            const preferred = reconcileMonitorPosition(this._returnPosition.position, size,
                this._returnPosition.monitors, monitors, getWorkAreaForMonitor, this._returnPosition.size);
            if (preferred?.matched) {
                result = preferred;
                this._returnPosition = null;
            }
        } else if (this._monitors.length && result && !result.matched && !this._movementPending) {
            this._returnPosition = {position: {...position}, size: {...size}, monitors: this._monitors};
        }

        if (result)
            this._monitors = snapshotMonitors(monitors);
        return result?.position ?? null;
    }
}

function findSavedMonitor(savedPosition, monitors, primaryMonitor) {
    if (!savedPosition.monitorGeometry)
        return monitors.find(item => item.index === savedPosition.monitorIndex) ?? primaryMonitor ?? monitors[0];

    const exact = monitors.find(item => getMonitorGeometryKey(item) === savedPosition.monitorGeometry);
    if (exact)
        return exact;

    // A display can be reindexed or moved after a session restart. A unique
    // matching size is a useful fallback; ambiguous layouts use the primary.
    const [, , width, height] = savedPosition.monitorGeometry.split(',').map(Number);
    const sameSize = monitors.filter(item => item.width === width && item.height === height);
    return (sameSize.length === 1 ? sameSize[0] : null) ?? primaryMonitor ?? monitors[0];
}

export function isPositionCoveredByMonitors(position, size, monitors) {
    if (!monitors.length || size.width <= 0 || size.height <= 0)
        return false;

    const left = position.x;
    const right = left + size.width;
    const top = position.y;
    const bottom = top + size.height;
    const xEdges = new Set([left, right]);
    for (const monitor of monitors) {
        const monitorLeft = Math.max(left, monitor.x);
        const monitorRight = Math.min(right, monitor.x + monitor.width);
        if (monitorRight > monitorLeft) {
            xEdges.add(monitorLeft);
            xEdges.add(monitorRight);
        }
    }
    const sortedEdges = [...xEdges].sort((a, b) => a - b);

    for (let index = 0; index < sortedEdges.length - 1; index++) {
        const sliceLeft = sortedEdges[index];
        const sliceRight = sortedEdges[index + 1];
        if (sliceRight <= sliceLeft)
            continue;

        const intervals = monitors
            .filter(monitor => monitor.x <= sliceLeft && monitor.x + monitor.width >= sliceRight)
            .map(monitor => [Math.max(top, monitor.y), Math.min(bottom, monitor.y + monitor.height)])
            .filter(([start, end]) => end > start)
            .sort((a, b) => a[0] - b[0]);
        let coveredUntil = top;
        for (const [start, end] of intervals) {
            if (start > coveredUntil)
                break;
            coveredUntil = Math.max(coveredUntil, end);
            if (coveredUntil >= bottom)
                break;
        }
        if (coveredUntil < bottom)
            return false;
    }
    return true;
}

// Preserve a band across a shared edge. At a gap or outer edge, keep only
// its largest visible part so no reactive target extends off the displays.
export function clipRectangleToMonitors(rect, monitors) {
    if (monitors.some(monitor => rect.x >= monitor.x && rect.y >= monitor.y &&
        rect.x + rect.width <= monitor.x + monitor.width &&
        rect.y + rect.height <= monitor.y + monitor.height))
        return rect;
    if (isPositionCoveredByMonitors(rect, rect, monitors))
        return rect;

    let largest = null;
    for (const monitor of monitors) {
        const x = Math.max(rect.x, monitor.x);
        const y = Math.max(rect.y, monitor.y);
        const width = Math.min(rect.x + rect.width, monitor.x + monitor.width) - x;
        const height = Math.min(rect.y + rect.height, monitor.y + monitor.height) - y;
        if (width > 0 && height > 0 && (!largest || width * height > largest.width * largest.height))
            largest = {x, y, width, height};
    }
    return largest;
}

export function getPositionPersistence(position, size, monitors) {
    if (!monitors.length)
        return null;

    const centerX = position.x + size.width / 2;
    const centerY = position.y + size.height / 2;
    const containsCenter = monitor => centerX >= monitor.x && centerX < monitor.x + monitor.width &&
        centerY >= monitor.y && centerY < monitor.y + monitor.height;
    const centeredMonitor = monitors.find(containsCenter) ?? null;
    const monitor = centeredMonitor ?? monitors.reduce((nearest, candidate) => {
        const dx = Math.max(candidate.x - centerX, 0, centerX - (candidate.x + candidate.width));
        const dy = Math.max(candidate.y - centerY, 0, centerY - (candidate.y + candidate.height));
        const distance = dx ** 2 + dy ** 2;
        return distance < nearest.distance ? {monitor: candidate, distance} : nearest;
    }, {monitor: monitors[0], distance: Infinity}).monitor;

    return {
        monitor,
        centerOnMonitor: Boolean(centeredMonitor),
        positionCovered: isPositionCoveredByMonitors(position, size, monitors),
        x: Math.round(position.x - monitor.x),
        y: Math.round(position.y - monitor.y),
    };
}

export function normalizePositionForSave(position, size, monitors) {
    const saved = getPositionPersistence(position, size, monitors);
    if (!saved || saved.positionCovered)
        return saved ? {...saved, position} : null;

    const monitor = saved.monitor;
    const boundedPosition = {
        x: clamp(position.x, monitor.x, monitor.x + monitor.width - size.width),
        y: clamp(position.y, monitor.y, monitor.y + monitor.height - size.height),
    };
    return {
        ...getPositionPersistence(boundedPosition, size, monitors),
        position: boundedPosition,
        wasClamped: true,
    };
}

export function restoreStoredPosition(savedPosition, size, monitors, primaryMonitor = null, poseOffset = null) {
    if (!monitors.length)
        return null;
    const monitor = findSavedMonitor(savedPosition, monitors, primaryMonitor);
    const position = {x: monitor.x + savedPosition.x, y: monitor.y + savedPosition.y};
    // Saved coordinates use the stable sprite origin. The currently displayed
    // pose may have transparent margins around that origin.
    const offset = poseOffset ?? {x: 0, y: 0, ...size};
    const visiblePosition = {x: position.x + offset.x, y: position.y + offset.y};
    if (isPositionCoveredByMonitors(visiblePosition, offset, monitors))
        return {monitor, ...position, wasClamped: false};

    return {
        monitor,
        x: clamp(visiblePosition.x, monitor.x, monitor.x + monitor.width - offset.width) - offset.x,
        y: clamp(visiblePosition.y, monitor.y, monitor.y + monitor.height - offset.height) - offset.y,
        wasClamped: true,
    };
}
