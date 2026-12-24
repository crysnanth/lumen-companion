// Run from any directory with: ./scripts/generate-ux-sprites.sh
// Derive small, pixel-aligned poses and input regions from the existing artwork.
import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';

import {ANIMATION_MANIFEST, getFrameDefinition} from '../gnome-extension/lib/animation-manifest.js';

const directory = 'gnome-extension/assets/sprites';
const SIZE = 64;

function readSprite(name) {
    const pixbuf = GdkPixbuf.Pixbuf.new_from_file(`${directory}/${name}`);
    if (pixbuf.width !== SIZE || pixbuf.height !== SIZE || !pixbuf.has_alpha)
        throw new Error(`Unexpected sprite dimensions or format: ${name}`);
    return {pixels: pixbuf.get_pixels(), stride: pixbuf.rowstride, channels: pixbuf.n_channels};
}

function putPixel(source, output, x, y, toX, toY) {
    if (toX < 0 || toX >= SIZE || toY < 0 || toY >= SIZE)
        return;
    const from = y * source.stride + x * source.channels;
    if (source.pixels[from + 3] === 0)
        return;
    const to = (toY * SIZE + toX) * 4;
    output.set(source.pixels.slice(from, from + 4), to);
}

function saveSprite(name, output) {
    const pixbuf = GdkPixbuf.Pixbuf.new_from_bytes(
        GLib.Bytes.new(output), GdkPixbuf.Colorspace.RGB, true, 8, SIZE, SIZE, SIZE * 4);
    pixbuf.savev(`${directory}/${name}`, 'png', [], []);
}

// Inverse sampling keeps every output pixel on the original 64×64 grid.
// The ground at y=61 stays fixed while the upper body leans or stretches.
function warpSprite(name, source, {lean = 0, spread = 0, lift = 0} = {}) {
    const output = new Uint8Array(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y++) {
        const sourceY = Math.round((y + lift) / (1 + lift / 61));
        const weight = Math.max(0, (61 - sourceY) / 61);
        for (let x = 0; x < SIZE; x++) {
            const sourceX = Math.round(32 + (x - 32 - lean * weight) / (1 + spread * weight));
            if (sourceX >= 0 && sourceX < SIZE && sourceY >= 0 && sourceY < SIZE)
                putPixel(source, output, sourceX, sourceY, x, y);
        }
    }
    saveSprite(name, output);
}

function blinkSprite(name, source) {
    const output = new Uint8Array(SIZE * SIZE * 4);
    const eyeColumns = new Set();
    for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
            const from = y * source.stride + x * source.channels;
            const to = (y * SIZE + x) * 4;
            const [r, g, b, a] = source.pixels.slice(from, from + 4);
            if (x >= 19 && x <= 44 && y >= 29 && y <= 42 && a > 64 && g > 110 && b > 110 && g > r * 1.4) {
                eyeColumns.add(x);
                output.set([7, 17, 25, a], to);
            } else {
                output.set([r, g, b, a], to);
            }
        }
    }
    for (const x of eyeColumns)
        output.set([40, 180, 190, 255], (38 * SIZE + x) * 4);
    saveSprite(name, output);
}

function waveSprite(name, source, swing) {
    const output = new Uint8Array(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y++) {
        const shift = y >= 20 && y < 48 ? Math.round(swing * (48 - y) / 24) : 0;
        for (let x = 0; x < SIZE; x++) {
            const sourceX = x >= 46 + Math.min(0, shift) ? x - shift : x;
            if (sourceX >= 0 && sourceX < SIZE)
                putPixel(source, output, sourceX, y, x, y);
        }
    }
    saveSprite(name, output);
}

// Rebuild the built-in derived art only when requested. Geometry-only mode
// leaves all PNGs untouched for independently authored sprite packages.
if (ARGV.some(argument => argument !== '--geometry-only'))
    throw new Error('Usage: generate-ux-sprites.js [--geometry-only]');
if (!ARGV.includes('--geometry-only')) {
    const looking = readSprite('looking-0.png');
    warpSprite('looking-1.png', looking, {lean: -2});
    const sitting = readSprite('sitting-0.png');
    warpSprite('sitting-1.png', sitting, {lean: 2});
    blinkSprite('sitting-2.png', sitting);
    warpSprite('sitting-3.png', sitting, {lean: -2});
    const stretching = readSprite('stretching-0.png');
    warpSprite('stretching-1.png', stretching, {spread: -0.08, lift: -1});
    warpSprite('stretching-2.png', stretching, {spread: 0.10, lift: 2});
    warpSprite('stretching-3.png', stretching, {spread: 0.18, lift: 3});
    const waving = readSprite('waving-0.png');
    waveSprite('waving-1.png', waving, -5);
    waveSprite('waving-2.png', waving, 5);
    const patted = readSprite('patted-0.png');
    warpSprite('patted-1.png', patted, {spread: 0.04, lift: -2});
    warpSprite('patted-2.png', patted, {spread: 0.08, lift: -3});

    // Shear each leg gradually below the hips, keeping the upper body and antenna
    // anchored. The two feet alternate their lift in the contact poses.
    for (const direction of ['right', 'left']) {
        const source = readSprite(`walk-${direction}-0.png`);
        const split = direction === 'right' ? 30 : 35;
        const mirror = direction === 'right' ? 1 : -1;
        for (const [frame, stride, liftSide] of [[1, 3, 0], [2, 1, -1], [3, -3, 1], [4, -1, 0], [5, 2, 1]]) {
            const output = new Uint8Array(SIZE * SIZE * 4);
            for (let y = 0; y < SIZE; y++) {
                for (let x = 0; x < SIZE; x++) {
                    const side = x < split ? 0 : 1;
                    const weight = Math.max(0, (y - 52) / 9);
                    const dx = Math.round(stride * mirror * (side === 0 ? -1 : 1) * weight);
                    const dy = side === liftSide ? -Math.round(2 * weight) : 0;
                    const bob = frame === 2 && y < 52 ? -1 : 0;
                    const armLeft = direction === 'right' ? 21 : 25;
                    const armRight = direction === 'right' ? 41 : 43;
                    const arm = y >= 43 && y <= 51 ? (x < armLeft ? -1 : x > armRight ? 1 : 0) : 0;
                    const armSwing = arm ? Math.round(stride * mirror * arm / 2) : 0;
                    putPixel(source, output, x, y, x + dx, y + dy + bob + armSwing);
                }
            }
            saveSprite(`walk-${direction}-${frame}.png`, output);
        }
    }

    const sleeping = readSprite('sleeping-cozy-0.png');
    for (const depth of [1, 2]) {
        const output = new Uint8Array(SIZE * SIZE * 4);
        for (let y = 0; y < SIZE; y++) {
            for (let x = 0; x < SIZE; x++) {
                // Keep the resting base fixed as the upper body slowly settles.
                const weight = Math.max(0, Math.min(1, (61 - y) / 30));
                putPixel(sleeping, output, x, y, x, y + Math.round(depth * weight));
            }
        }
        saveSprite(`sleeping-cozy-${depth}.png`, output);
    }
}

// Four-source-pixel bands approximate the visible alpha silhouette. Merge
// neighboring runs separated by at most two source pixels. Union the frames
// of a state so moving between frames does not make the pointer flicker.
function getAnimationSources(animation) {
    const frames = animation.files.map((_file, index) => getFrameDefinition(animation, index));
    for (const file of animation.fallbackFiles ?? [])
        frames.push({file, mirrorX: false});
    const unique = new Map(frames.map(frame => [`${frame.file}:${frame.mirrorX}`, frame]));
    return [...unique.values()].map(frame => ({...readSprite(frame.file), mirrorX: frame.mirrorX}));
}

function alphaAt(source, x, y) {
    const sourceX = source.mirrorX ? SIZE - 1 - x : x;
    return source.pixels[y * source.stride + sourceX * source.channels + 3];
}

function getRegions(animation) {
    const sources = getAnimationSources(animation);
    const regions = [];
    for (let y = 0; y < SIZE; y += 4) {
        const occupied = Array(SIZE).fill(false);
        for (const source of sources) {
            for (let row = y; row < Math.min(y + 4, SIZE); row++) {
                for (let x = 0; x < SIZE; x++) {
                    const alpha = alphaAt(source, x, row);
                    if (alpha >= 64)
                        occupied[x] = true;
                }
            }
        }
        const runs = [];
        for (let x = 0; x < SIZE; x++) {
            if (!occupied[x])
                continue;
            const start = x;
            let end = x;
            while (x + 1 < SIZE && (occupied[x + 1] ||
                (!occupied[x + 1] && (occupied[x + 2] || occupied[x + 3])))) {
                x++;
                if (occupied[x])
                    end = x;
            }
            runs.push([start, y, end - start + 1, Math.min(4, SIZE - y)]);
        }
        for (const run of runs) {
            const previous = regions.find(region => region[0] === run[0] &&
                region[2] === run[2] && region[1] + region[3] === y);
            if (previous)
                previous[3] += run[3];
            else
                regions.push(run);
        }
    }
    return regions;
}

// Use the actual alpha bounds of all frames in a state for manual placement.
// These bounds are independent of the coarser input bands above.
function getVisibleBounds(animation) {
    const sources = getAnimationSources(animation);
    let left = SIZE;
    let top = SIZE;
    let right = 0;
    let bottom = 0;
    for (const source of sources) {
        for (let y = 0; y < SIZE; y++) {
            for (let x = 0; x < SIZE; x++) {
                if (alphaAt(source, x, y) < 64)
                    continue;
                left = Math.min(left, x);
                top = Math.min(top, y);
                right = Math.max(right, x + 1);
                bottom = Math.max(bottom, y + 1);
            }
        }
    }
    if (right <= left || bottom <= top)
        throw new Error('A sprite state must contain visible pixels');
    return [left, top, right - left, bottom - top];
}

const regions = Object.fromEntries(ANIMATION_MANIFEST.map(animation =>
    [animation.id, getRegions(animation)]));
const visibleBounds = Object.fromEntries(ANIMATION_MANIFEST.map(animation =>
    [animation.id, getVisibleBounds(animation)]));
const lines = Object.entries(regions).map(([id, rectangles]) =>
    `    '${id}': ${JSON.stringify(rectangles)},`);
const boundsLines = Object.entries(visibleBounds).map(([id, bounds]) =>
    `    '${id}': ${JSON.stringify(bounds)},`);
GLib.file_set_contents('gnome-extension/lib/sprite-hitboxes.js',
    '// Generated by scripts/generate-ux-sprites.js. Coordinates use the 64×64 sprite grid.\n' +
    'export const SPRITE_HITBOXES = Object.freeze({\n' + lines.join('\n') + '\n});\n' +
    'export const SPRITE_VISIBLE_BOUNDS = Object.freeze({\n' + boundsLines.join('\n') + '\n});\n');
