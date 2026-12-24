import {
    clipRectangleToMonitors,
    getPositionPersistence,
    getMonitorGeometryKey,
    MonitorLayoutState,
    normalizePositionForSave,
    reconcileMonitorPosition,
    restoreStoredPosition,
    snapshotMonitors,
} from '../gnome-extension/lib/position-store.js';
import {getSpriteBounds} from '../gnome-extension/lib/sprite-geometry.js';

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

const logicalLeft = {index: 0, x: 0, y: 0, width: 1000, height: 800, geometry_scale: 2};
const logicalRight = {index: 1, x: 1000, y: 0, width: 800, height: 600, geometry_scale: 1.25};
const previous = snapshotMonitors([logicalLeft, logicalRight]);
const sprite = {width: 160, height: 160};
const live = {x: 1200, y: 200};
logicalRight.geometry_scale = 1.5;
assert(previous[1].geometry_scale === 1.25, 'the old topology is an independent snapshot');
const reindexed = [{...logicalRight, index: 0}, {...logicalLeft, index: 1}];
const same = reconcileMonitorPosition(live, sprite, previous, reindexed);
assert(same.matched && same.position.x === 1200 && same.position.y === 200,
    'reindexing and scale changes preserve logical coordinates without multiplying by scale');
const movedRight = {...logicalRight, index: 0, x: -800, y: -600};
const movedLayout = [movedRight, {...logicalLeft, index: 1}];
const movedLive = reconcileMonitorPosition(live, sprite, previous, movedLayout);
assert(movedLive.matched && movedLive.position.x === -600 && movedLive.position.y === -400,
    'moving a monitor preserves the live position relative to that monitor');
const disconnected = reconcileMonitorPosition(live, sprite, previous, [logicalLeft]);
assert(!disconnected.matched && disconnected.position.x === 840 && disconnected.position.y === 200,
    'removing a monitor clamps the live position to a remaining monitor');
const reconnected = reconcileMonitorPosition(live, sprite, previous, reindexed);
assert(reconnected.matched && reconnected.position.x === live.x && reconnected.position.y === live.y,
    'a previously displaced position can be recovered when its monitor returns');
const smaller = {...logicalRight, width: 500, height: 400};
const resized = reconcileMonitorPosition({x: 1600, y: 400}, sprite, previous, [logicalLeft, smaller]);
assert(resized.matched && resized.position.x === 1340 && resized.position.y === 240,
    'a resized logical monitor clamps the live position to its new bounds');
const seam = reconcileMonitorPosition({x: 940, y: 200}, sprite, previous, reindexed);
assert(seam.position.x === 940 && seam.position.y === 200,
    'a position spanning a still-covered seam is preserved after reindexing');
const gap = reconcileMonitorPosition({x: 940, y: 200}, sprite, previous,
    [logicalLeft, {...logicalRight, x: 1100}]);
assert(gap.position.x >= 1100 && gap.position.x + sprite.width <= 1900,
    'a new physical gap cannot leave part of the sprite outside the monitors');
const reserved = reconcileMonitorPosition({x: 20, y: 10}, sprite, [logicalLeft], [logicalLeft],
    () => ({x: 0, y: 40, width: 1000, height: 760}));
assert(reserved.position.y === 40, 'a new reserved panel area is respected during reconciliation');
assert(reconcileMonitorPosition(live, sprite, previous, []) === null &&
    reconcileMonitorPosition(live, sprite, previous, [{index: 0, x: 0, y: 0, width: 100, height: 100}]) === null,
    'no displays or no fitting display leaves no safe position');

const band = {x: 980, y: 100, width: 50, height: 10};
assert(clipRectangleToMonitors(band, [logicalLeft, logicalRight]) === band,
    'a clickable band stays intact across a fully covered shared edge');
const clippedBand = clipRectangleToMonitors(band, [logicalLeft, {...logicalRight, x: 1010}]);
assert(clippedBand.x === 1000 - 20 && clippedBand.width === 20,
    'a band crossing a physical gap is restricted to its largest visible part');
const outsideBand = clipRectangleToMonitors({x: 1800, y: 900, width: 10, height: 10}, previous);
assert(outsideBand === null, 'a band entirely outside active displays is not clickable');

const forced = new MonitorLayoutState([logicalLeft, logicalRight]);
const fallback = forced.reconcile(live, sprite, [logicalLeft]);
assert(fallback.x === 840 && !forced.hasPendingMovement, 'forced relocation does not replace the preference');
forced.noteMovement(fallback, {...fallback});
assert(!forced.hasPendingMovement, 'a no-op movement does not invalidate the preferred position');
const returned = forced.reconcile(fallback, sprite, [logicalLeft, logicalRight]);
assert(returned.x === 1200 && returned.y === 200, 'reconnection restores the preference if the pet stayed still');

const walked = new MonitorLayoutState([logicalLeft, logicalRight]);
const afterRemoval = walked.reconcile(live, sprite, [logicalLeft]);
const walkedPosition = {x: 810, y: 200};
walked.noteMovement(afterRemoval, walkedPosition);
const afterReconnect = walked.reconcile(walkedPosition, sprite, [logicalLeft, logicalRight]);
assert(walked.hasPendingMovement && afterReconnect.x === 810 && afterReconnect.y === 200,
    'reconnecting during a walk preserves the live position instead of teleporting to the old monitor');
const walkedSaved = getPositionPersistence(afterReconnect, sprite, [logicalLeft, logicalRight]);
walked.markSaved();
const walkedRestored = restoreStoredPosition({monitorIndex: walkedSaved.monitor.index,
    monitorGeometry: getMonitorGeometryKey(walkedSaved.monitor), x: walkedSaved.x, y: walkedSaved.y},
sprite, [logicalLeft, logicalRight]);
assert(!walked.hasPendingMovement && walkedRestored.x === 810 && walkedRestored.y === 200,
    'a layout interruption saves the reconciled walking position for the next startup');

const removedDuringWalk = new MonitorLayoutState([logicalLeft, logicalRight]);
const lastWalk = {x: 1230, y: 200};
removedDuringWalk.noteMovement(live, lastWalk);
assert(removedDuringWalk.reconcile(lastWalk, sprite, []) === null && removedDuringWalk.hasPendingMovement,
    'movement remains pending while no display is available');
const repaired = removedDuringWalk.reconcile(lastWalk, sprite, [logicalLeft]);
assert(repaired.x === 840 && removedDuringWalk.hasPendingMovement,
    'a removed display reconciles the live walking position before saving');
const repairedSaved = getPositionPersistence(repaired, sprite, [logicalLeft]);
removedDuringWalk.markSaved();
const repairedRestored = restoreStoredPosition({monitorIndex: repairedSaved.monitor.index,
    monitorGeometry: getMonitorGeometryKey(repairedSaved.monitor), x: repairedSaved.x, y: repairedSaved.y},
sprite, [logicalLeft]);
assert(repairedRestored.x === 840 && repairedRestored.y === 200,
    'a restart after interruption restores the reconciled position');
const afterSavedReconnect = removedDuringWalk.reconcile(repaired, sprite, [logicalLeft, logicalRight]);
assert(afterSavedReconnect.x === 840, 'a saved movement cannot later restore the displaced position');

for (const [oldDisplay, newDisplay, original] of [
    [96, 160, {x: 1200, y: 200}],
    [160, 96, {x: 950, y: 200}],
]) {
    const before = getSpriteBounds(oldDisplay);
    const after = getSpriteBounds(newDisplay);
    const layout = new MonitorLayoutState([logicalLeft, logicalRight]);
    const displaced = layout.reconcile(original, before, [logicalLeft]);
    // Resizing keeps the Shell actor origin. Convert its stable sprite origin
    // to the new size before reconciling the fallback.
    const resized = {x: displaced.x + after.x - before.x, y: displaced.y + after.y - before.y};
    const resizedFallback = layout.reconcile(resized, after, [logicalLeft]);
    assert(layout.hasReturnPosition && !layout.hasPendingMovement,
        'a resize of the forced fallback preserves the original preference without marking movement');
    // The size handler only saves if there is no pending monitor return.
    if (!layout.hasReturnPosition)
        layout.markSaved();
    const reconnected = layout.reconcile(resizedFallback, after, [logicalLeft, logicalRight]);
    assert(reconnected.x === original.x && reconnected.y === original.y && !layout.hasReturnPosition,
        'reconnection after resize restores the original monitor and position');
}

print('PASS: position persistence preserves cross-monitor coordinates and detects invalid centers');
