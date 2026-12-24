import GLib from 'gi://GLib';
import {createEdgeMotion, stepEdgeMotion} from '../research/edge-motion/geometry.js';

// Optional Linux microbenchmark. It runs only when explicitly invoked.
const ticksPerSecond = Number(ARGV[0]);
const iterations = Number(ARGV[1] ?? 1000000);
if (!Number.isSafeInteger(ticksPerSecond) || ticksPerSecond <= 0 ||
    !Number.isSafeInteger(iterations) || iterations < 1000 || iterations > 100000000)
    throw new Error('Usage: benchmark-edge-motion.js CLK_TCK [iterations, 1000..100000000]');

function readText(path) {
    const [ok, bytes] = GLib.file_get_contents(path);
    if (!ok)
        throw new Error(`Cannot read ${path}`);
    return new TextDecoder().decode(bytes);
}

function processSample() {
    const stat = readText('/proc/self/stat');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/);
    const status = readText('/proc/self/status');
    const kib = key => Number(status.match(new RegExp(`^${key}:\\s+(\\d+)\\s+kB$`, 'm'))?.[1] ?? NaN);
    return {ticks: Number(fields[11]) + Number(fields[12]), rss: kib('VmRSS'), peakRss: kib('VmHWM')};
}

const area = {x: 0, y: 0, width: 820, height: 440};
const size = {width: 26, height: 30};
const platform = [{id: 'fixture', x: 110, y: 273, width: 600}];
const alternateArea = {x: -160, y: 20, width: 720, height: 400};
const alternatePlatform = [{id: 'fixture', x: -60, y: 250, width: 500}];
const results = [];

function run(steps, platforms, changeLayout = false) {
    let currentArea = area;
    let currentPlatforms = platforms;
    let state = createEdgeMotion(currentArea, size);
    let checksum = 0;
    for (let i = 0; i < steps; i++) {
        if (changeLayout && i % 6 === 0) {
            const alternate = (i / 6) % 2 !== 0;
            currentArea = alternate ? alternateArea : area;
            currentPlatforms = alternate ? alternatePlatform : platforms;
        }
        state = state.mode === 'landed' ? createEdgeMotion(currentArea, size, i % 2 ? 'left' : 'right') :
            stepEdgeMotion(state, 1 / 60, currentArea, size, currentPlatforms);
        checksum += state.x + state.y;
    }
    return checksum;
}

run(10000, platform); // warm up the code before sampling
for (const [scenario, platforms, changeLayout] of [
    ['edge-and-floor', []], ['synthetic-platform', platform], ['layout-change-10hz', platform, true],
]) {
    for (let round = 1; round <= 5; round++) {
        const before = processSample();
        const start = GLib.get_monotonic_time();
        const checksum = run(iterations, platforms, changeLayout);
        const elapsedUs = GLib.get_monotonic_time() - start;
        const after = processSample();
        const cpuUs = (after.ticks - before.ticks) * 1000000 / ticksPerSecond;
        const cpuPerStepUs = cpuUs / iterations;
        results.push({scenario, round, iterations, wall_ms: Math.round(elapsedUs / 1000),
            cpu_ms: Math.round(cpuUs / 1000), cpu_us_per_step: Number(cpuPerStepUs.toFixed(3)),
            estimated_one_core_percent_at_60_steps_s: Number((cpuPerStepUs * 60 / 10000).toFixed(4)),
            rss_before_kib: before.rss, rss_after_kib: after.rss, peak_rss_kib: after.peakRss, checksum});
    }
}
print(JSON.stringify({ticks_per_second: ticksPerSecond, results}, null, 2));
