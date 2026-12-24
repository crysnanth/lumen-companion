import {createEdgeMotion, MAX_STEP_SECONDS, stepEdgeMotion} from '../research/edge-motion/geometry.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

const area = {x: -800, y: -200, width: 800, height: 600};
const size = {width: 30, height: 40};
for (const side of ['left', 'right']) {
    let state = createEdgeMotion(area, size, side);
    const modes = new Set([state.mode]);
    assert(state.x === (side === 'left' ? -800 : -30) && state.y === 360, 'starts at the chosen edge and floor');
    for (let i = 0; i < 500 && state.mode !== 'landed'; i++) {
        state = stepEdgeMotion(state, MAX_STEP_SECONDS, area, size);
        modes.add(state.mode);
        assert(state.x >= -800 && state.x <= -30 && state.y >= -200 && state.y <= 360,
            'the sprite remains inside the synthetic area');
    }
    for (const mode of ['climb', 'hang', 'jump', 'fall', 'landed'])
        assert(modes.has(mode), `${side} reaches ${mode}`);
    assert(state.y === 360 && state.supportId === null, 'the sprite lands on the synthetic floor');
    assert(stepEdgeMotion(state, 0.05, area, size).y === 360, 'floor landing is stable');
}

const initial = createEdgeMotion(area, size);
assert(stepEdgeMotion(initial, 100, area, size).y === stepEdgeMotion(initial, MAX_STEP_SECONDS, area, size).y,
    'long stalls are capped to one step');
assert(stepEdgeMotion(initial, 0, area, size).y === initial.y, 'zero time does not advance');
assert(createEdgeMotion({...area, width: 10}, size) === null &&
    createEdgeMotion(area, size, 'up') === null &&
    stepEdgeMotion(initial, NaN, area, size) === null &&
    stepEdgeMotion(initial, 0.1, {...area, height: 1}, size) === null,
'tiny areas and invalid inputs do not produce a position');

const smallArea = {x: 0, y: 0, width: 500, height: 400};
const smallSize = {width: 20, height: 20};
const falling = {...createEdgeMotion(smallArea, smallSize), x: 10, y: 20, mode: 'fall', vy: 400};
const platforms = [
    {id: 'lower', x: 0, y: 59, width: 100},
    {id: 'upper', x: 0, y: 55, width: 100},
    {id: 'outside', x: 300, y: 53, width: 50},
];
const landed = stepEdgeMotion(falling, 0.05, smallArea, smallSize, platforms);
assert(landed.mode === 'landed' && landed.supportId === 'upper' && landed.y === 35,
    'a fast fall finds the first overlapping one-way platform');
assert(stepEdgeMotion(landed, 0.05, smallArea, smallSize, platforms).mode === 'landed',
    'a stationary platform supports the sprite');
const released = stepEdgeMotion(landed, 0.05, smallArea, smallSize, [{id: 'upper', x: 250, y: 60, width: 100}]);
assert(released.mode === 'fall' && released.x === landed.x && released.y > landed.y,
    'a moved platform releases the sprite without following it');
const resized = stepEdgeMotion(initial, 0.05, {x: 100, y: 100, width: 200, height: 200}, size);
assert(resized.x === 100 && resized.y <= 260 && resized.y >= 100, 'layout changes clamp to the new area');

const demoArea = {x: 40, y: 40, width: 820, height: 440};
const demoSize = {width: 26, height: 30};
const demoPlatforms = [{id: 'fixture', x: 150, y: 313, width: 600}];
for (const side of ['left', 'right']) {
    let state = createEdgeMotion(demoArea, demoSize, side);
    for (let i = 0; i < 500 && state.mode !== 'landed'; i++)
        state = stepEdgeMotion(state, MAX_STEP_SECONDS, demoArea, demoSize, demoPlatforms);
    assert(state.mode === 'landed' && state.supportId === 'fixture', `${side} lands on the demo platform`);
}
print('PASS: isolated edge motion, jump, floor, synthetic platforms, layout and bounds');
