// Optional microbenchmark. This measures walker logic only, without Shell or rendering.
import GLib from 'gi://GLib';
import {AutonomousWalker} from '../gnome-extension/lib/autonomous-walker.js';

const steps = 100000;
const monitor = {index: 0, x: -1920, y: 0, width: 1920, height: 1080};
const monitors = [monitor];
const workArea = {x: -1920, y: 36, width: 1920, height: 1044};
const size = {width: 147.5, height: 160};

for (let run = 1; run <= 5; run++) {
    let position = {x: -1000, y: 200};
    let time = 0;
    let next = null;
    let source = 0;
    const walker = new AutonomousWalker({
        getPosition: () => position,
        setPosition: (x, y) => position = {x, y},
        getSize: () => size,
        getMonitors: () => monitors,
        getWorkAreaForMonitor: () => workArea,
        schedule: callback => {
            next = callback;
            return ++source;
        },
        cancel: () => next = null,
        now: () => time,
    });
    walker.start({durationMs: (steps + 1) * 60, speed: 115, roamAll: false, direction: 'right'});
    const start = GLib.get_monotonic_time();
    for (let i = 0; i < steps; i++) {
        time += 60;
        const callback = next;
        next = null;
        callback();
    }
    const elapsed = GLib.get_monotonic_time() - start;
    walker.destroy();
    print(`Run ${run}: ${steps} steps in ${(elapsed / 1000).toFixed(2)} ms, ` +
        `${(elapsed / steps).toFixed(2)} µs/step`);
}
