import {getBubbleBounds, getBubblePlacement} from '../gnome-extension/lib/bubble-position.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

const left = {index: 0, x: -1000, y: 0, width: 1000, height: 800};
const right = {index: 1, x: 0, y: 0, width: 1200, height: 900};
const workAreas = new Map([
    [0, {x: -1000, y: 32, width: 1000, height: 738}],
    [1, {x: 0, y: 32, width: 1160, height: 868}],
]);
const getWorkArea = monitor => workAreas.get(monitor.index);
const context = {monitors: [left, right], primaryMonitor: right, getWorkArea};
function inside(placement) {
    const {area, x, y, width, height} = placement;
    return x >= area.x && y >= area.y && x + width <= area.x + area.width &&
        y + height <= area.y + area.height;
}

for (const size of [96, 128, 160]) {
    for (const monitor of [left, right]) {
        const area = getWorkArea(monitor);
        const corners = [
            {x: area.x, y: area.y},
            {x: area.x + area.width - size, y: area.y},
            {x: area.x, y: area.y + area.height - size},
            {x: area.x + area.width - size, y: area.y + area.height - size},
        ];
        for (const petPosition of corners) {
            const placement = getBubblePlacement({...context, petPosition, petSize: {width: size, height: size},
                bubbleSize: {width: 340, height: 260}});
            assert(placement.monitor === monitor && inside(placement),
                `${size}px at every corner stays inside the selected monitor work area`);
            assert(placement.y >= area.y && placement.x + placement.width <= area.x + area.width,
                'panels and docks remain outside the bubble');
        }
    }
}

const petSize = {width: 128, height: 128};
const above = getBubblePlacement({...context, petPosition: {x: 400, y: 400}, petSize,
    bubbleSize: {width: 340, height: 160}});
assert(above.side === 'above' && above.y + above.height < 400, 'prefer above when space permits');
const below = getBubblePlacement({...context, petPosition: {x: 400, y: 36}, petSize,
    bubbleSize: {width: 340, height: 160}});
assert(below.side === 'below' && below.y > 36 + petSize.height, 'use below at the top edge');
const side = getBubblePlacement({...context, petPosition: {x: 400, y: 360}, petSize,
    bubbleSize: {width: 340, height: 600}});
assert(side.side === 'right' && inside(side), 'use the side when vertical space is insufficient');

const moved = getBubblePlacement({...context, petPosition: {x: -600, y: 400}, petSize,
    bubbleSize: {width: 340, height: 160}});
assert(moved.monitor === left && inside(moved), 'negative monitor coordinates are supported');
const afterHotplug = getBubblePlacement({monitors: [right], primaryMonitor: right, getWorkArea,
    petPosition: {x: 400, y: 400}, petSize, bubbleSize: {width: 340, height: 160}});
assert(afterHotplug.monitor === right && inside(afterHotplug), 'a removed monitor is not reused');

const tiny = {index: 2, x: 1200, y: -200, width: 240, height: 180};
const small = getBubblePlacement({monitors: [tiny], primaryMonitor: tiny,
    petPosition: {x: 1200, y: -200}, petSize, bubbleSize: {width: 500, height: 2000}});
assert(inside(small) && small.width <= 240 && small.height <= 180,
    'oversized text and controls are constrained to a small work area');
const invalidWork = getBubbleBounds({...context, petPosition: {x: 400, y: 400}, petSize,
    getWorkArea: () => { throw new Error('monitor removed'); }});
assert(invalidWork.monitor === right && invalidWork.area.width === right.width - 16,
    'a transient work area failure falls back to the monitor');
assert(getBubblePlacement({monitors: [], petPosition: {x: 0, y: 0}, petSize,
    bubbleSize: {width: 340, height: 100}}) === null, 'no monitor produces no placement');

print('PASS: responsive bubble placement, work areas, corners, sizes, topology and small monitors');
