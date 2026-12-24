// Run from any directory with: ./scripts/generate-ux-sprites.sh
// Derive small, pixel-aligned poses and input regions from the existing artwork.
import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';

import {ANIMATION_MANIFEST} from '../gnome-extension/lib/animation-manifest.js';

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

// Shear each leg gradually below the hips, keeping the upper body and antenna
// anchored. The two feet alternate their lift in the contact poses.
for (const direction of ['right', 'left']) {
    const source = readSprite(`walk-${direction}-0.png`);
    const split = direction === 'right' ? 30 : 35;
    const mirror = direction === 'right' ? 1 : -1;
    for (const [frame, stride, liftSide] of [[1, 3, 0], [2, 1, -1], [3, -3, 1]]) {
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

// Four-source-pixel bands approximate the visible alpha silhouette. Merge
// neighboring runs separated by at most two source pixels. Union the frames
// of a state so moving between frames does not make the pointer flicker.
function getRegions(files) {
    const sources = [...new Set(files)].map(readSprite);
    const regions = [];
    for (let y = 0; y < SIZE; y += 4) {
        const occupied = Array(SIZE).fill(false);
        for (const source of sources) {
            for (let row = y; row < Math.min(y + 4, SIZE); row++) {
                for (let x = 0; x < SIZE; x++) {
                    const alpha = source.pixels[row * source.stride + x * source.channels + 3];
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
function getVisibleBounds(files) {
    const sources = [...new Set(files)].map(readSprite);
    let left = SIZE;
    let top = SIZE;
    let right = 0;
    let bottom = 0;
    for (const source of sources) {
        for (let y = 0; y < SIZE; y++) {
            for (let x = 0; x < SIZE; x++) {
                if (source.pixels[y * source.stride + x * source.channels + 3] < 64)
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
    [animation.id, getRegions(animation.files)]));
const visibleBounds = Object.fromEntries(ANIMATION_MANIFEST.map(animation =>
    [animation.id, getVisibleBounds(animation.files)]));
const lines = Object.entries(regions).map(([id, rectangles]) =>
    `    '${id}': ${JSON.stringify(rectangles)},`);
const boundsLines = Object.entries(visibleBounds).map(([id, bounds]) =>
    `    '${id}': ${JSON.stringify(bounds)},`);
GLib.file_set_contents('gnome-extension/lib/sprite-hitboxes.js',
    '// Generated by scripts/generate-ux-sprites.js. Coordinates use the 64×64 sprite grid.\n' +
    'export const SPRITE_HITBOXES = Object.freeze({\n' + lines.join('\n') + '\n});\n' +
    'export const SPRITE_VISIBLE_BOUNDS = Object.freeze({\n' + boundsLines.join('\n') + '\n});\n');
