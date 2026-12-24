import {
    getPositionPersistence,
    getMonitorGeometryKey,
    normalizePositionForSave,
    restoreStoredPosition,
} from '../gnome-extension/lib/position-store.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

const left = {index: 0, x: 0, y: 0, width: 1000, height: 800};
const right = {index: 1, x: 1000, y: 0, width: 1000, height: 800};
const saved = getPositionPersistence({x: 864, y: 200}, {width: 256, height: 160}, [left, right]);
assert(saved.monitor === left && saved.centerOnMonitor && saved.positionCovered && saved.x === 864 && saved.y === 200,
    'save data recognizes a pet position covered across adjacent monitors');
const restored = restoreStoredPosition({monitorIndex: saved.monitor.index, x: saved.x, y: saved.y},
    {width: 256, height: 160}, [left, right], left);
assert(restored.x === 864 && restored.y === 200 && !restored.wasClamped,
    'restoring a saved cross-monitor position preserves the exact coordinates');

const draggedOutside = normalizePositionForSave({x: -120, y: 200}, {width: 256, height: 160}, [left]);
assert(draggedOutside.wasClamped && draggedOutside.position.x === 0,
    'a drag beyond the outer monitor edge is clamped before saving');
const restoredOutside = restoreStoredPosition({monitorIndex: left.index, x: -120, y: 200},
    {width: 256, height: 160}, [left], left);
assert(restoredOutside.wasClamped && restoredOutside.x === 0,
    'an invalid saved coordinate is clamped during restoration');

const inGap = getPositionPersistence({x: 1200, y: 810}, {width: 256, height: 160}, [left, right]);
assert(inGap && !inGap.centerOnMonitor,
    'positions with their center outside every monitor are marked for repair during save');

const reorderedLeft = {...left, index: 1};
const reorderedRight = {...right, index: 0};
const savedGeometry = getMonitorGeometryKey(left);
const reordered = restoreStoredPosition({
    monitorIndex: 0, monitorGeometry: savedGeometry, x: 100, y: 200,
}, {width: 128, height: 128}, [reorderedRight, reorderedLeft], reorderedRight);
assert(reordered.monitor === reorderedLeft && reordered.x === 100 && reordered.y === 200,
    'a changed monitor index does not move the pet to a different screen');
const movedLeft = {...left, x: -1000, y: -800};
const wideRight = {...reorderedRight, width: 1200};
const moved = restoreStoredPosition({
    monitorIndex: 0, monitorGeometry: savedGeometry, x: 100, y: 200,
}, {width: 128, height: 128}, [wideRight, movedLeft], wideRight);
assert(moved.monitor === movedLeft && moved.x === -900 && moved.y === -600,
    'a uniquely sized moved monitor preserves the relative position');
const duplicate = {...left, index: 4, x: 2000};
const ambiguous = restoreStoredPosition({
    monitorIndex: 0, monitorGeometry: getMonitorGeometryKey({...left, x: -1000}), x: 100, y: 200,
}, {width: 128, height: 128}, [reorderedRight, reorderedLeft, duplicate], reorderedRight);
assert(ambiguous.monitor === reorderedRight, 'ambiguous moved monitors use the primary safely');
const removed = restoreStoredPosition({
    monitorIndex: 0, monitorGeometry: savedGeometry, x: 9999, y: 9999,
}, {width: 128, height: 128}, [reorderedRight], reorderedRight);
assert(removed.monitor === reorderedRight && removed.wasClamped &&
    removed.x === 1872 && removed.y === 672, 'removed monitor fallback is clamped to the remaining screen');

print('PASS: position persistence preserves cross-monitor coordinates and detects invalid centers');
