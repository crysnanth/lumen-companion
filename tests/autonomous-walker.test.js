import {AutonomousWalker} from '../gnome-extension/lib/autonomous-walker.js';
import {BehaviorController} from '../gnome-extension/lib/behavior-controller.js';
import {getWorkArea} from '../gnome-extension/lib/monitor-geometry.js';
import {getPositionPersistence, isPositionCoveredByMonitors} from '../gnome-extension/lib/position-store.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

class FakeClock {
    constructor() {
        this.now = 0;
        this.nextId = 1;
        this.timers = new Map();
    }
    schedule = (callback, delay) => {
        const id = this.nextId++;
        this.timers.set(id, {callback, at: this.now + delay});
        return id;
    };
    cancel = id => this.timers.delete(id);
    advance(milliseconds) {
        const end = this.now + milliseconds;
        while (true) {
            const next = [...this.timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
            if (!next || next[1].at > end)
                break;
            this.now = next[1].at;
            this.timers.delete(next[0]);
            next[1].callback();
        }
        this.now = end;
    }
}

const clock = new FakeClock();
const monitor = {index: 0, x: -1280, y: 0, width: 1280, height: 800};
let position = {x: -800, y: 180};
let stops = 0;
const walker = new AutonomousWalker({
    getPosition: () => position,
    setPosition: (x, y) => position = {x, y},
    getSize: () => ({width: 160, height: 160}),
    getMonitors: () => [monitor],
    getWorkAreaForMonitor: () => ({x: monitor.x, y: monitor.y + 36, width: monitor.width, height: monitor.height - 36}),
    onStopped: () => stops++,
    schedule: clock.schedule,
    cancel: clock.cancel,
    now: () => clock.now,
    random: () => 0.9,
});

assert(walker.start({durationMs: 1500, speed: 200, direction: 'right'}), 'walking starts when a monitor is available');
clock.advance(1500);
assert(position.x <= monitor.x + monitor.width - 12 - 160,
    'pet remains inside the active monitor work area');
assert(stops === 1 && clock.timers.size === 0, 'walk completion releases its timer and signals completion');
walker.start({durationMs: 3000, direction: 'left'});
walker.stop();
assert(stops === 2 && clock.timers.size === 0, 'manual cancellation releases timer and persists final position');
walker.destroy();

let edgePosition = {x: -800, y: -40};
const edgeWalker = new AutonomousWalker({
    getPosition: () => edgePosition,
    setPosition: (x, y) => edgePosition = {x, y},
    getSize: () => ({width: 160, height: 160}),
    getMonitors: () => [monitor],
    schedule: clock.schedule,
    cancel: clock.cancel,
    now: () => clock.now,
});
edgeWalker.start({durationMs: 300, direction: 'right'});
assert(edgePosition.y === -40 && edgePosition.x === -800,
    'starting a walk never jumps from a manually placed position');
clock.advance(60);
assert(edgePosition.y > -40 && edgePosition.y < 12 && edgePosition.x === -800,
    'a manually placed sprite returns to the work area gradually');
edgeWalker.destroy();

// GNOME work areas exclude reserved panels and docks. Exercise both ends of
// the walking range at several resolutions, including negative coordinates.
for (const example of [
    {monitor: {index: 0, x: -1920, y: -1080, width: 1920, height: 1080},
        work: {x: -1860, y: -1044, width: 1860, height: 996}, size: {width: 147.5, height: 160}},
    {monitor: {index: 1, x: 0, y: 0, width: 800, height: 600},
        work: {x: 0, y: 32, width: 760, height: 540}, size: {width: 88.5, height: 96}},
    {monitor: {index: 2, x: 0, y: 0, width: 2560, height: 1440},
        work: {x: 0, y: 48, width: 2560, height: 1392}, size: {width: 118, height: 128}},
]) {
    const testClock = new FakeClock();
    const area = getWorkArea(example.monitor, example.work);
    let point = {x: area.x, y: area.y};
    let turns = 0;
    let saves = 0;
    const boundedWalker = new AutonomousWalker({
        getPosition: () => point,
        setPosition: (x, y) => {
            assert(Math.hypot(x - point.x, y - point.y) <= 13.2 + 0.00001,
                'walking steps respect the configured speed');
            point = {x, y};
            assert(x >= area.x && y >= area.y && x + example.size.width <= area.right + 0.00001 &&
                y + example.size.height <= area.bottom + 0.00001,
            'walking remains within the inset work area, clear of reserved edges');
        },
        getSize: () => example.size,
        getMonitors: () => [example.monitor],
        getWorkAreaForMonitor: () => example.work,
        onDirectionChanged: () => turns++,
        onStopped: () => saves++,
        schedule: testClock.schedule,
        cancel: testClock.cancel,
        now: () => testClock.now,
    });
    assert(boundedWalker.start({durationMs: 30000, speed: 220, roamAll: false, direction: 'right'}),
        'walking starts when the work area can contain the sprite');
    testClock.advance(30000);
    assert(turns >= 2 && saves === 1 && testClock.timers.size === 0,
        'walking reverses at a boundary and persists only once at completion');
    boundedWalker.destroy();
}

const changedClock = new FakeClock();
let changedPoint = {x: 300, y: 80};
let changedWork = {x: 0, y: 32, width: 800, height: 568};
let changedSaves = 0;
const changedMonitor = {index: 0, x: 0, y: 0, width: 800, height: 600};
const changingWalker = new AutonomousWalker({
    getPosition: () => changedPoint,
    setPosition: (x, y) => changedPoint = {x, y},
    getSize: () => ({width: 160, height: 160}),
    getMonitors: () => [changedMonitor],
    getWorkAreaForMonitor: () => changedWork,
    onStopped: () => changedSaves++,
    schedule: changedClock.schedule,
    cancel: changedClock.cancel,
    now: () => changedClock.now,
});
assert(changingWalker.start({durationMs: 3000, roamAll: false, direction: 'right'}), 'walk starts');
changedWork = {x: 0, y: 160, width: 800, height: 440};
changedClock.advance(60);
assert(changedPoint.y > 80 && changedPoint.y < 172 && changedSaves === 0,
    'a newly reserved panel causes gradual recovery without saving each frame');
changedWork = {x: 0, y: 160, width: 100, height: 100};
changedClock.advance(60);
assert(changedSaves === 1 && changedClock.timers.size === 0 &&
    !changingWalker.start({roamAll: false}), 'an unusably small work area stops and does not restart walking');
changedWork = {x: 0, y: 0, width: 184, height: 600};
assert(!changingWalker.start({roamAll: false, direction: 'right'}) && changedClock.timers.size === 0,
    'a work area with no horizontal travel does not schedule a direction flip on every step');
changingWalker.destroy();

// Exercise the same arbitration used by the extension. Each interruption
// stops immediately and persists once, without saving on intermediate steps.
for (const interruption of ['drag', 'panel', 'agent', 'roaming-disabled']) {
    const interactionClock = new FakeClock();
    let point = {x: -700, y: 180};
    const saved = [];
    const interactionWalker = new AutonomousWalker({
        getPosition: () => point,
        setPosition: (x, y) => point = {x, y},
        getSize: () => ({width: 160, height: 160}),
        getMonitors: () => [monitor],
        onStopped: () => saved.push(getPositionPersistence(point, {width: 160, height: 160}, [monitor])),
        schedule: interactionClock.schedule,
        cancel: interactionClock.cancel,
        now: () => interactionClock.now,
    });
    const behavior = new BehaviorController(action => {
        if (action?.id === 'walk')
            interactionWalker.start({durationMs: action.durationMs, direction: 'right', roamAll: false});
        else if (!action)
            interactionWalker.stop();
    }, {
        actions: [{id: 'walk', durationMs: 7000, weight: 1, cooldownMs: 30000}],
        schedule: interactionClock.schedule,
        cancel: interactionClock.cancel,
        now: () => interactionClock.now,
        minIdleMs: 100000,
        maxIdleMs: 100000,
    });
    assert(behavior.requestAction('walk'), 'a requested walk begins');
    interactionClock.advance(600);
    assert(point.x > -700 && saved.length === 0, 'walking never persists individual frames');
    const stoppedAt = {...point};
    if (interruption === 'agent')
        behavior.setAgentState('approval_required');
    else if (interruption === 'roaming-disabled')
        behavior.setActionEnabled('walk', false);
    else
        behavior.pause(interruption);
    assert(saved.length === 1 && saved[0].x === Math.round(stoppedAt.x - monitor.x) &&
        saved[0].y === Math.round(stoppedAt.y - monitor.y),
    `${interruption} persists the position once at interruption`);
    interactionClock.advance(5000);
    assert(point.x === stoppedAt.x && point.y === stoppedAt.y && saved.length === 1,
        `${interruption} stops movement without a jump or additional saves`);
    behavior.destroy();
    interactionWalker.destroy();
    assert(interactionClock.timers.size === 0 && saved.length === 1,
        `${interruption} releases timers and does not persist twice`);
}

const shutdownClock = new FakeClock();
let shutdownPosition = {x: -800, y: 180};
let shutdownWalker;
shutdownWalker = new AutonomousWalker({
    getPosition: () => shutdownPosition,
    setPosition: (x, y) => {
        shutdownPosition = {x, y};
        shutdownWalker.destroy();
    },
    getSize: () => ({width: 160, height: 160}),
    getMonitors: () => [monitor],
    schedule: shutdownClock.schedule,
    cancel: shutdownClock.cancel,
    now: () => shutdownClock.now,
});
shutdownWalker.start({durationMs: 1000, direction: 'right'});
const dispatchedStep = [...shutdownClock.timers.values()][0].callback;
shutdownClock.advance(60);
dispatchedStep();
shutdownWalker.destroy();
assert(shutdownClock.timers.size === 0 && !shutdownWalker.start(),
    'destroying during a walking step prevents rescheduling and stale callbacks');

const upper = {index: 1, x: -800, y: -800, width: 800, height: 800};
let upperPosition = {x: -500, y: 120};
const verticalWalker = new AutonomousWalker({
    getPosition: () => upperPosition,
    setPosition: (x, y) => upperPosition = {x, y},
    getSize: () => ({width: 120, height: 120}),
    getMonitors: () => [monitor, upper],
    getWorkAreaForMonitor: () => null,
    schedule: clock.schedule,
    cancel: clock.cancel,
    now: () => clock.now,
    random: () => 0,
});
assert(verticalWalker.start({durationMs: 1400, speed: 180, direction: 'up'}),
    'walking starts in vertical monitor layouts');
clock.advance(1460);
assert(upperPosition.y < -80, 'pet traverses an upper monitor without being teleported off-screen');
assert(clock.timers.size === 0, 'vertical traversal also releases its timer');
verticalWalker.destroy();

const neighbor = {index: 2, x: 0, y: 120, width: 900, height: 700};
let crossPosition = {x: -180, y: 210};
let largestStep = 0;
const crossingWalker = new AutonomousWalker({
    getPosition: () => crossPosition,
    setPosition: (x, y) => {
        largestStep = Math.max(largestStep, Math.hypot(x - crossPosition.x, y - crossPosition.y));
        crossPosition = {x, y};
    },
    getSize: () => ({width: 160, height: 160}),
    getMonitors: () => [monitor, neighbor],
    getWorkAreaForMonitor: () => null,
    schedule: clock.schedule,
    cancel: clock.cancel,
    now: () => clock.now,
    random: () => 0,
});
assert(crossingWalker.start({durationMs: 2200, speed: 200, direction: 'right'}),
    'walking starts toward a side-by-side monitor');
clock.advance(2260);
assert(crossPosition.x > 0, 'pet crosses into an adjacent monitor continuously');
assert(largestStep <= 25, 'monitor transition does not teleport the pet');
crossingWalker.destroy();

const west = {index: 3, x: 0, y: 0, width: 1000, height: 800};
const offsetEast = {index: 4, x: 1000, y: 500, width: 1000, height: 800};
let offsetPosition = {x: 824, y: 100};
let offsetLargestStep = 0;
const offsetWalker = new AutonomousWalker({
    getPosition: () => offsetPosition,
    setPosition: (x, y) => {
        offsetLargestStep = Math.max(offsetLargestStep, Math.hypot(x - offsetPosition.x, y - offsetPosition.y));
        offsetPosition = {x, y};
    },
    getSize: () => ({width: 160, height: 160}),
    getMonitors: () => [west, offsetEast],
    schedule: clock.schedule,
    cancel: clock.cancel,
    now: () => clock.now,
    random: () => 0,
});
offsetWalker.start({durationMs: 6000, speed: 200, direction: 'right'});
clock.advance(5000);
assert(offsetPosition.x > offsetEast.x && offsetPosition.y >= offsetEast.y + 12,
    'pet gradually aligns with the usable shared band before crossing an offset monitor');
assert(offsetLargestStep <= 12.00001, 'offset monitor layouts never teleport the pet across the shared band');
offsetWalker.destroy();

const tallWest = {index: 7, x: 0, y: 0, width: 1000, height: 1000};
const broadUpper = {index: 8, x: 1000, y: 0, width: 1000, height: 600};
const narrowLower = {index: 9, x: 1000, y: 600, width: 1000, height: 400};
let multiNeighborPosition = {x: 828, y: 700};
const multiNeighborWalker = new AutonomousWalker({
    getPosition: () => multiNeighborPosition,
    setPosition: (x, y) => multiNeighborPosition = {x, y},
    getSize: () => ({width: 160, height: 160}),
    getMonitors: () => [tallWest, broadUpper, narrowLower],
    schedule: clock.schedule,
    cancel: clock.cancel,
    now: () => clock.now,
    random: () => 0,
});
multiNeighborWalker.start({durationMs: 1500, speed: 200, direction: 'right'});
clock.advance(1200);
assert(multiNeighborPosition.x > narrowLower.x && multiNeighborPosition.y === 700,
    'walker filters unusable neighbors and crosses into a lower monitor with a valid shared span');
multiNeighborWalker.destroy();

const stopLeft = {index: 10, x: 0, y: 0, width: 1000, height: 800};
const stopRight = {index: 11, x: 1000, y: 0, width: 1000, height: 800};
const stopMonitors = [stopLeft, stopRight];
let stopPosition = {x: 732, y: 200};
let savedStopPosition = null;
const stopDuringCrossingWalker = new AutonomousWalker({
    getPosition: () => stopPosition,
    setPosition: (x, y) => stopPosition = {x, y},
    getSize: () => ({width: 256, height: 160}),
    getMonitors: () => stopMonitors,
    onStopped: () => {
        savedStopPosition = getPositionPersistence(stopPosition, {width: 256, height: 160}, stopMonitors);
    },
    schedule: clock.schedule,
    cancel: clock.cancel,
    now: () => clock.now,
    random: () => 0,
});
stopDuringCrossingWalker.start({durationMs: 3000, speed: 200, direction: 'right'});
clock.advance(660);
assert(stopPosition.x === 864, 'the pet can occupy the shared seam during a monitor transition');
stopDuringCrossingWalker.stop();
assert(stopPosition.x === 864 && savedStopPosition.monitor === stopLeft && savedStopPosition.x === 864,
    'canceling during a transition persists the current coordinates without clamping or moving the pet');
stopDuringCrossingWalker.destroy();

let fullscreenPosition = {x: 824, y: 100};
let checkedFullscreenMonitor = false;
const fullscreenEast = {index: 12, x: 1000, y: 0, width: 1000, height: 800};
const fullscreenGuardWalker = new AutonomousWalker({
    getPosition: () => fullscreenPosition,
    setPosition: (x, y) => fullscreenPosition = {x, y},
    getSize: () => ({width: 160, height: 160}),
    getMonitors: () => [west, fullscreenEast],
    canEnterMonitor: candidate => {
        if (candidate === fullscreenEast)
            checkedFullscreenMonitor = true;
        return candidate !== fullscreenEast;
    },
    schedule: clock.schedule,
    cancel: clock.cancel,
    now: () => clock.now,
    random: () => 0,
});
fullscreenGuardWalker.start({durationMs: 300, speed: 200, direction: 'right'});
clock.advance(120);
assert(checkedFullscreenMonitor && fullscreenPosition.x < fullscreenEast.x,
    'walker reflects instead of entering an adjacent monitor already marked fullscreen');
fullscreenGuardWalker.destroy();

const removableWest = {index: 13, x: 0, y: 0, width: 1000, height: 800};
const removableEast = {index: 14, x: 1000, y: 0, width: 1000, height: 800};
let hotplugMonitors = [removableWest, removableEast];
let hotplugPosition = {x: 1100, y: 200};
const hotplugWalker = new AutonomousWalker({
    getPosition: () => hotplugPosition,
    setPosition: (x, y) => hotplugPosition = {x, y},
    getSize: () => ({width: 160, height: 160}),
    getMonitors: () => hotplugMonitors,
    schedule: clock.schedule,
    cancel: clock.cancel,
    now: () => clock.now,
    random: () => 0,
});
hotplugWalker.start({durationMs: 1000, speed: 200, direction: 'right'});
hotplugMonitors = [removableWest];
clock.advance(60);
assert(Number.isFinite(hotplugPosition.x) && hotplugPosition.x <= removableWest.x + removableWest.width - 172,
    'removing the active monitor moves a roaming pet into the remaining monitor bounds');
hotplugWalker.destroy();

const shortWest = {index: 5, x: 0, y: 0, width: 1000, height: 400};
const shortEast = {index: 6, x: 1000, y: 350, width: 1000, height: 400};
let shortPosition = {x: 824, y: 100};
const shortWalker = new AutonomousWalker({
    getPosition: () => shortPosition,
    setPosition: (x, y) => shortPosition = {x, y},
    getSize: () => ({width: 160, height: 160}),
    getMonitors: () => [shortWest, shortEast],
    schedule: clock.schedule,
    cancel: clock.cancel,
    now: () => clock.now,
    random: () => 0,
});
shortWalker.start({durationMs: 300, speed: 200, direction: 'right'});
clock.advance(360);
assert(shortPosition.x < shortEast.x && shortPosition.y === 100,
    'monitors with an overlap shorter than the pet cannot be crossed');
shortWalker.destroy();

// An offset neighbor is reachable through its shared band in every direction.
// Steering and crossing remain within the configured distance on each tick.
for (const direction of ['left', 'right', 'up', 'down']) {
    for (const speed of [50, 220]) {
        const horizontal = direction === 'left' || direction === 'right';
        const negative = direction === 'left' || direction === 'up';
        const current = {index: 0, x: 0, y: 0, width: 1000, height: 800};
        const next = horizontal
            ? {index: 1, x: negative ? -800 : 1000, y: 400, width: 800, height: 600}
            : {index: 1, x: 500, y: negative ? -600 : 800, width: 800, height: 600};
        const monitors = [current, next];
        const size = {width: 160, height: 160};
        const offsetClock = new FakeClock();
        let point = {x: horizontal ? (negative ? 12 : 828) : 100,
            y: horizontal ? 100 : (negative ? 12 : 628)};
        const destination = getWorkArea(next);
        let arrived = false;
        const walker = new AutonomousWalker({
            getPosition: () => point,
            setPosition: (x, y) => {
                assert(Math.hypot(x - point.x, y - point.y) <= speed * 0.06 + 0.00001,
                    'offset steering respects the speed limit');
                point = {x, y};
                assert(isPositionCoveredByMonitors(point, size, monitors),
                    'offset steering and crossing keep the sprite on active monitors');
                arrived = x >= destination.x && y >= destination.y &&
                    x + size.width <= destination.right + 0.00001 &&
                    y + size.height <= destination.bottom + 0.00001;
            },
            getSize: () => size,
            getMonitors: () => monitors,
            schedule: offsetClock.schedule,
            cancel: offsetClock.cancel,
            now: () => offsetClock.now,
        });
        assert(walker.start({durationMs: 30000, speed, direction}), 'offset walk starts');
        for (let i = 0; i < 490 && !arrived; i++)
            offsetClock.advance(60);
        assert(arrived, `${direction} offset monitor is reachable at ${speed}px/s`);
        walker.destroy();
    }
}

// Crossing a seam must use at most one normal walking step, including when
// the destination's inset is recovered. Check each tick in all directions.
for (const direction of ['left', 'right', 'up', 'down']) {
    for (const speed of [50, 115, 200, 220]) {
        const horizontal = direction === 'left' || direction === 'right';
        const negative = direction === 'left' || direction === 'up';
        const current = {index: 0, x: 0, y: 0, width: 1000, height: 800};
        const next = {index: 1, x: horizontal ? (negative ? -1000 : 1000) : 0,
            y: horizontal ? 0 : (negative ? -800 : 800), width: 1000, height: 800};
        const stepClock = new FakeClock();
        let point = {x: horizontal ? (negative ? 12 : 828) : 300,
            y: horizontal ? 200 : (negative ? 12 : 628)};
        let updates = 0;
        const stepWalker = new AutonomousWalker({
            getPosition: () => point,
            setPosition: (x, y) => {
                updates++;
                point = {x, y};
            },
            getSize: () => ({width: 160, height: 160}),
            getMonitors: () => [current, next],
            schedule: stepClock.schedule,
            cancel: stepClock.cancel,
            now: () => stepClock.now,
        });
        const step = speed * 0.06;
        assert(stepWalker.start({durationMs: 10000, speed, direction}), 'seam walk starts');
        const ticks = Math.ceil(184 / step) + 3;
        for (let i = 0; i < ticks; i++) {
            const previous = {...point};
            const previousUpdates = updates;
            stepClock.advance(60);
            assert(updates - previousUpdates <= 1 &&
                Math.hypot(point.x - previous.x, point.y - previous.y) <= step + 0.00001,
            `${direction} crossing at ${speed}px/s never exceeds one walking step`);
        }
        const destination = getWorkArea(next);
        assert(point.x >= destination.x && point.y >= destination.y &&
            point.x + 160 <= destination.right + 0.00001 &&
            point.y + 160 <= destination.bottom + 0.00001,
        `${direction} crossing at ${speed}px/s reaches the destination's inset`);
        stepWalker.destroy();
    }
}

// Reserved edges at a monitor seam must behave like a wall, even when roaming
// across monitors is enabled. Test a reservation on either side of the seam.
for (const direction of ['left', 'right', 'up', 'down']) {
    const horizontal = direction === 'left' || direction === 'right';
    const negative = direction === 'left' || direction === 'up';
    const current = {index: 0, x: 0, y: 0, width: 1000, height: 800};
    const next = {index: 1, x: horizontal ? (negative ? -1000 : 1000) : 0,
        y: horizontal ? 0 : (negative ? -800 : 800), width: 1000, height: 800};
    for (const reserved of [current, next]) {
        const seamClock = new FakeClock();
        const work = {...reserved};
        if (horizontal) {
            work.width -= 40;
            if ((reserved === current) === negative)
                work.x += 40;
        } else {
            work.height -= 40;
            if ((reserved === current) === negative)
                work.y += 40;
        }
        const area = getWorkArea(current, reserved === current ? work : null);
        let point = {
            x: horizontal ? (negative ? area.x + 4 : area.right - 160 - 4) : 300,
            y: horizontal ? 200 : (negative ? area.y + 4 : area.bottom - 160 - 4),
        };
        let turns = 0;
        const seamWalker = new AutonomousWalker({
            getPosition: () => point,
            setPosition: (x, y) => point = {x, y},
            getSize: () => ({width: 160, height: 160}),
            getMonitors: () => [current, next],
            getWorkAreaForMonitor: index => index === reserved.index ? work : null,
            onDirectionChanged: () => turns++,
            schedule: seamClock.schedule,
            cancel: seamClock.cancel,
            now: () => seamClock.now,
        });
        assert(seamWalker.start({durationMs: 1000, speed: 220, direction}), 'seam test starts');
        seamClock.advance(180);
        assert(turns === 2 && point.x >= area.x && point.y >= area.y &&
            point.x + 160 <= area.right && point.y + 160 <= area.bottom,
        `a reserved ${direction} seam causes a turn before the dock or panel`);
        seamWalker.destroy();
    }
}
print('PASS: bounded autonomous movement and cleanup');
