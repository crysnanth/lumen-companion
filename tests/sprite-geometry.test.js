import GdkPixbuf from 'gi://GdkPixbuf';

import {ANIMATION_MANIFEST} from '../gnome-extension/lib/animation-manifest.js';
import {
    containsSpritePoint,
    getActorPosition,
    getSpriteBounds,
    getSpriteHitboxes,
    getSpritePosition,
    shouldShowSprite,
    SPRITE_Y,
} from '../gnome-extension/lib/sprite-geometry.js';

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
    for (const file of new Set(animation.files)) {
        const pixbuf = GdkPixbuf.Pixbuf.new_from_file(`gnome-extension/assets/sprites/${file}`);
        const pixels = pixbuf.get_pixels();
        const stride = pixbuf.rowstride;
        const channels = pixbuf.n_channels;
        for (const size of [96, 128, 160]) {
            const rectangles = getSpriteHitboxes(animation.id, size);
            for (let y = 0; y < pixbuf.height; y++) {
                for (let x = 0; x < pixbuf.width; x++) {
                    if (pixels[y * stride + x * channels + 3] < 64)
                        continue;
                    const px = size / 2 + (x + 0.5) * size / 64;
                    const py = SPRITE_Y + (y + 0.5) * size / 64;
                    assert(rectangles.some(rect => px >= rect.x && px < rect.x + rect.width &&
                        py >= rect.y && py < rect.y + rect.height),
                    `${animation.id}/${file} pixel ${x},${y} is outside input bands at size ${size}`);
                }
            }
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
