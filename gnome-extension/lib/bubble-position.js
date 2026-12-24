import {findMonitorForPet} from './monitor-geometry.js';

const MARGIN = 8;
const GAP = 8;

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), Math.max(min, max));
}

/** Use the Shell work area so panels and docks are excluded. */
export function getBubbleBounds({petPosition, petSize, monitors = [], primaryMonitor = null, getWorkArea = null}) {
    const monitor = findMonitorForPet(petPosition, petSize, monitors) ?? primaryMonitor;
    if (!monitor)
        return null;
    let work = null;
    try {
        work = getWorkArea?.(monitor) ?? null;
    } catch (_error) {
        // The monitor may disappear while the compositor updates its work area.
    }
    if (!work || ![work.x, work.y, work.width, work.height].every(Number.isFinite) ||
        work.width <= 0 || work.height <= 0)
        work = monitor;
    // A small monitor still gets a usable area, even when an inset would
    // otherwise consume the entire dimension.
    const insetX = Math.min(MARGIN, Math.max(0, (work.width - 1) / 2));
    const insetY = Math.min(MARGIN, Math.max(0, (work.height - 1) / 2));
    const area = {
        x: work.x + insetX,
        y: work.y + insetY,
        width: Math.max(1, work.width - insetX * 2),
        height: Math.max(1, work.height - insetY * 2),
    };
    return {monitor, area};
}

export function getBubblePlacement({petPosition, petSize, bubbleSize, monitors, primaryMonitor,
    getWorkArea = null}) {
    const bounds = getBubbleBounds({petPosition, petSize, monitors, primaryMonitor, getWorkArea});
    if (!bounds)
        return null;
    const {monitor, area} = bounds;
    const width = Math.min(Math.max(1, bubbleSize.width), area.width);
    const height = Math.min(Math.max(1, bubbleSize.height), area.height);
    const maxX = area.x + area.width - width;
    const maxY = area.y + area.height - height;
    const centeredX = clamp(petPosition.x + (petSize.width - width) / 2, area.x, maxX);
    const centeredY = clamp(petPosition.y + (petSize.height - height) / 2, area.y, maxY);
    const candidates = [
        {side: 'above', x: centeredX, y: petPosition.y - height - GAP},
        {side: 'below', x: centeredX, y: petPosition.y + petSize.height + GAP},
        {side: 'right', x: petPosition.x + petSize.width + GAP, y: centeredY},
        {side: 'left', x: petPosition.x - width - GAP, y: centeredY},
    ];
    const fits = point => point.x >= area.x && point.x <= maxX && point.y >= area.y && point.y <= maxY;
    const candidate = candidates.find(fits) ?? candidates.reduce((best, point) => {
        const distance = Math.abs(point.x - clamp(point.x, area.x, maxX)) +
            Math.abs(point.y - clamp(point.y, area.y, maxY));
        return distance < best.distance ? {...point, distance} : best;
    }, {...candidates[0], distance: Infinity});
    const x = clamp(candidate.x, area.x, maxX);
    const y = clamp(candidate.y, area.y, maxY);
    return {
        monitor, area, side: candidate.side, x, y, width, height,
    };
}
