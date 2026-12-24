import GdkPixbuf from 'gi://GdkPixbuf';

import {ANIMATION_MANIFEST, getFrameDefinition} from '../gnome-extension/lib/animation-manifest.js';
import {
    containsSpritePoint,
    getActorPosition,
    getSpriteBounds,
    getSpriteHitboxes,
    getSpritePoseBounds,
    getSpritePoseOffset,
    getSpritePosition,
    normalizeSpritePositionForSave,
    shouldShowSprite,
    SPRITE_Y,
} from '../gnome-extension/lib/sprite-geometry.js';
import {getMonitorGeometryKey, restoreStoredPosition} from '../gnome-extension/lib/position-store.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

const left = {index: 2, x: -1200, y: 0, width: 1200, height: 900};
const right = {index: 0, x: 0, y: 0, width: 1600, height: 900};
for (const size of [96, 128, 160]) {
    const bounds = getSpriteBounds(size);
    const original = {x: -321.5, y: 45};
    const sprite = getSpritePosition(original, size);
    const actor = getActorPosition(sprite, size);
    assert(actor.x === original.x && actor.y === original.y, 'actor and visible sprite coordinates round-trip');
    assert(bounds.width < size && bounds.height === size, 'transparent actor padding is excluded from bounds');
    assert(!containsSpritePoint('idle', size, size / 2, SPRITE_Y),
        'transparent upper corner is click-through');
    assert(!containsSpritePoint('idle', size, 1, 1), 'panel space is click-through');
    assert(containsSpritePoint('idle', size, size, SPRITE_Y + size * 0.5),
        'the central body is interactive');

    const inLeft = getActorPosition({x: -700, y: 150}, size);
    const inRight = getActorPosition({x: 500, y: 150}, size);
    const policy = (position, hide, monitors = [left, right]) => shouldShowSprite({
        hideInFullscreen: hide, actorPosition: position, displaySize: size, monitors,
        isFullscreen: index => index === left.index,
    });
    assert(policy(inLeft, false), 'disabled hiding keeps the pet visible in fullscreen');
    assert(!policy(inLeft, true) && policy(inRight, true),
        'fullscreen affects only the monitor containing the visible body');
    assert(policy(inLeft, true, []), 'an unavailable topology does not hide the pet');
}

// Every sufficiently opaque pixel in each shipped frame is covered at every
// display size. The bands deliberately leave the surrounding actor transparent.
for (const animation of ANIMATION_MANIFEST) {
    let visibleLeft = 64;
    let visibleTop = 64;
    let visibleRight = 0;
    let visibleBottom = 0;
    const sources = animation.files.map((_file, index) => getFrameDefinition(animation, index));
    for (const file of animation.fallbackFiles)
        sources.push({file, mirrorX: false});
    const uniqueSources = new Map(sources.map(source => [`${source.file}:${source.mirrorX}`, source]));
    for (const {file, mirrorX} of uniqueSources.values()) {
        const pixbuf = GdkPixbuf.Pixbuf.new_from_file(`gnome-extension/assets/sprites/${file}`);
        const pixels = pixbuf.get_pixels();
        const stride = pixbuf.rowstride;
        const channels = pixbuf.n_channels;
        for (const size of [96, 128, 160]) {
            const rectangles = getSpriteHitboxes(animation.id, size);
            for (let y = 0; y < pixbuf.height; y++) {
                for (let x = 0; x < pixbuf.width; x++) {
                    const sourceX = mirrorX ? pixbuf.width - 1 - x : x;
                    if (pixels[y * stride + sourceX * channels + 3] < 64)
                        continue;
                    visibleLeft = Math.min(visibleLeft, x);
                    visibleTop = Math.min(visibleTop, y);
                    visibleRight = Math.max(visibleRight, x + 1);
                    visibleBottom = Math.max(visibleBottom, y + 1);
                    const px = size / 2 + (x + 0.5) * size / 64;
                    const py = SPRITE_Y + (y + 0.5) * size / 64;
                    assert(rectangles.some(rect => px >= rect.x && px < rect.x + rect.width &&
                        py >= rect.y && py < rect.y + rect.height),
                    `${animation.id}/${file} pixel ${x},${y} is outside input bands at size ${size}`);
                }
            }
        }
    }
    for (const size of [96, 128, 160]) {
        const pose = getSpritePoseBounds(animation.id, size);
        const scale = size / 64;
        assert(pose.x === size / 2 + visibleLeft * scale &&
            pose.y === SPRITE_Y + visibleTop * scale &&
            pose.width === (visibleRight - visibleLeft) * scale &&
            pose.height === (visibleBottom - visibleTop) * scale,
        `${animation.id} bounds match the actual opaque pixels at size ${size}`);
    }
}

// Manual placement can reach the top edge of each pose without using the
// transparent margin reserved for other states. The canonical saved origin
// can consequently be outside a monitor and must still restore correctly.
const monitor = {index: 0, x: 0, y: 0, width: 1920, height: 1080};
for (const size of [96, 128, 160]) {
    for (const [state, top] of [['idle', 8], ['sleeping-cozy', 22]]) {
        const bounds = getSpritePoseBounds(state, size);
        assert(bounds.y === SPRITE_Y + top * size / 64, `${state} uses its visible top edge`);
        const atEdge = {x: 100 - bounds.x, y: -bounds.y};
        const saved = normalizeSpritePositionForSave(atEdge, size, state, [monitor]);
        assert(!saved.wasClamped && saved.actor.y + bounds.y === 0,
            `${state} touches the top edge at size ${size}`);
        const restored = restoreStoredPosition({
            monitorIndex: saved.monitor.index,
            monitorGeometry: getMonitorGeometryKey(saved.monitor),
            x: saved.x,
            y: saved.y,
        }, getSpriteBounds(size), [monitor], monitor, getSpritePoseOffset(state, size));
        assert(!restored.wasClamped && restored.x === saved.position.x && restored.y === saved.position.y,
            `${state} edge placement survives restoration at size ${size}`);
        const beyond = normalizeSpritePositionForSave({...atEdge, y: atEdge.y - 40},
            size, state, [monitor]);
        assert(beyond.wasClamped && beyond.actor.y + bounds.y === 0,
            `${state} clamps only the visible pixels at size ${size}`);
        for (const [x, y] of [
            [0, 100],
            [monitor.width - bounds.width, 100],
            [100, monitor.height - bounds.height],
        ]) {
            const edge = {x: x - bounds.x, y: y - bounds.y};
            const placed = normalizeSpritePositionForSave(edge, size, state, [monitor]);
            assert(!placed.wasClamped && placed.actor.x === edge.x && placed.actor.y === edge.y,
                `${state} reaches the visible edge at ${x},${y} and size ${size}`);
        }
    }
}

for (const id of ['walk-left', 'walk-right', 'sleeping-cozy']) {
    const animation = ANIMATION_MANIFEST.find(item => item.id === id);
    assert(new Set(animation.files).size >= 3, `${id} has distinct poses`);
    const frames = [...new Set(animation.files)].map(file =>
        GdkPixbuf.Pixbuf.new_from_file(`gnome-extension/assets/sprites/${file}`).get_pixels().join(','));
    assert(new Set(frames).size === frames.length, `${id} has distinct pixel data`);
}

print('PASS: visible sprite bounds, input bands, fullscreen policy and shipped animation frames');
