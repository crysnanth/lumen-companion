import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';
import {AnimationController} from '../gnome-extension/lib/animation-controller.js';
import {
    ANIMATION_MANIFEST,
    getFrameDefinition,
    resolveAnimationFrame,
    SpriteFrameCache,
    SPRITE_FORMAT,
} from '../gnome-extension/lib/animation-manifest.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

assert(SPRITE_FORMAT.width === 64 && SPRITE_FORMAT.height === 64 &&
    SPRITE_FORMAT.ground.x === 32 && SPRITE_FORMAT.ground.y === 64 &&
    SPRITE_FORMAT.transparency === 'alpha' && SPRITE_FORMAT.filter === 'nearest',
    'the catalog declares a common canvas, ground anchor, alpha and nearest filtering');
const ids = new Set(ANIMATION_MANIFEST.map(animation => animation.id));
assert(ids.size === ANIMATION_MANIFEST.length, 'animation ids are unique');
for (const animation of ANIMATION_MANIFEST) {
    assert(animation.files.length === animation.delays.length &&
        animation.delays.every(delay => Number.isFinite(delay) && delay > 0) &&
        (!animation.mirrorX.length || animation.mirrorX.length === animation.files.length) &&
        ids.has(animation.fallback), `${animation.id} has valid timing, mirroring and fallback metadata`);
    const files = new Set([...animation.files, ...animation.fallbackFiles]);
    const groundRows = [];
    const pixelHashes = new Set();
    for (const file of files) {
        const image = GdkPixbuf.Pixbuf.new_from_file(`gnome-extension/assets/sprites/${file}`);
        assert(image.width === SPRITE_FORMAT.width && image.height === SPRITE_FORMAT.height && image.has_alpha,
            `${file} has the catalog's dimensions and alpha`);
        const pixels = image.get_pixels();
        pixelHashes.add(GLib.compute_checksum_for_data(GLib.ChecksumType.SHA256, pixels));
        let ground = -1;
        for (let y = 0; y < image.height; y++) {
            for (let x = 0; x < image.width; x++) {
                if (pixels[y * image.rowstride + x * image.n_channels + 3] >= 64)
                    ground = y;
            }
        }
        assert(ground >= 0 && ground < SPRITE_FORMAT.ground.y, `${file} has visible pixels above the ground`);
        groundRows.push(ground);
    }
    if (['walk-left', 'walk-right', 'looking', 'sitting', 'stretching', 'waving', 'patted', 'sleeping-cozy']
        .includes(animation.id)) {
        assert(pixelHashes.size >= 3 && Math.max(...groundRows) - Math.min(...groundRows) <= 2,
            `${animation.id} has several poses anchored to the same ground`);
    }
}

// Nearest-neighbor scaling preserves the source palette at each supported size.
// This checks the assets; the Shell's NEAREST setting is exercised in GNOME.
function colors(image) {
    const pixels = image.get_pixels();
    const result = new Set();
    for (let y = 0; y < image.height; y++) {
        for (let x = 0; x < image.width; x++) {
            const offset = y * image.rowstride + x * image.n_channels;
            result.add(pixels.slice(offset, offset + image.n_channels).join(','));
        }
    }
    return result;
}
for (const file of ['walk-right-4.png', 'looking-1.png', 'waving-2.png', 'sleeping-cozy-2.png']) {
    const image = GdkPixbuf.Pixbuf.new_from_file(`gnome-extension/assets/sprites/${file}`);
    const palette = colors(image);
    for (const size of [96, 128, 160]) {
        const scaled = image.scale_simple(size, size, GdkPixbuf.InterpType.NEAREST);
        assert(scaled.width === size && scaled.height === size && [...colors(scaled)].every(color => palette.has(color)),
            `${file} at ${size}px preserves its source palette`);
    }
}

const custom = [
    {id: 'idle', files: ['idle.png', 'idle-1.png'], mirrorX: [], fallback: 'idle'},
    {id: 'pose', files: ['pose.png', 'missing.png'], mirrorX: [true, false],
        fallbackFiles: ['legacy.png', 'legacy-1.png'], fallback: 'idle'},
    {id: 'cycle-a', files: ['a.png'], fallback: 'cycle-b'},
    {id: 'cycle-b', files: ['b.png'], fallback: 'cycle-a'},
];
const existing = new Set(['idle.png', 'idle-1.png', 'pose.png', 'legacy.png']);
const resolve = (state, index) => resolveAnimationFrame(state, index, file => existing.has(file), custom);
assert(getFrameDefinition(custom[1], 0).mirrorX && resolve('pose', 0).mirrorX,
    'a mirrored frame retains its orientation');
assert(resolve('pose', 1).state === 'idle' && resolve('pose', 1).file === 'idle-1.png',
    'a missing frame follows its state fallback');
existing.add('legacy-1.png');
assert(resolve('pose', 1).file === 'legacy-1.png' && !resolve('pose', 1).mirrorX,
    'an unmirrored legacy frame is preferred when the main file is missing');
assert(resolve('unknown', 0).state === 'idle' && resolve('cycle-a', 0).state === 'idle',
    'unknown states and fallback cycles resolve to idle');
assert(resolveAnimationFrame('cycle-a', 0, () => false, custom) === null,
    'a catalog with no available assets terminates without a frame');

const checked = [];
const loaded = [];
const cache = new SpriteFrameCache({manifest: custom, capacity: 2,
    fileExists: file => { checked.push(file); return existing.has(file); },
    loadFile: file => { loaded.push(file); return {file}; },
});
const first = cache.get('pose', 0);
assert(first.mirrorX && loaded.length === 1 && loaded[0] === 'pose.png', 'only the requested frame is loaded');
assert(cache.get('pose', 0).asset === first.asset && checked.length === 1,
    'repeated frames reuse the asset and existence check');
cache.get('idle', 0);
cache.get('pose', 0);
cache.get('idle', 1);
assert(cache._assets.size === 2 && loaded.length === 3, 'the cache evicts the least recently used asset');
cache.get('idle', 0);
assert(loaded.length === 4, 'an evicted asset is loaded again on demand');
cache.clear();
assert(cache._assets.size === 0 && cache._existence.size === 0, 'cache cleanup releases retained assets');

const errors = [];
let attempts = 0;
const damaged = new SpriteFrameCache({manifest: custom, fileExists: () => true,
    loadFile: file => {
        if (file === 'pose.png') {
            attempts++;
            throw new Error('invalid PNG');
        }
        return {file};
    },
    onError: file => errors.push(file),
});
assert(damaged.get('pose', 0).file === 'legacy.png' && damaged.get('pose', 0).file === 'legacy.png' &&
    attempts === 1 && errors.length === 1, 'a corrupt frame falls back without retrying or logging every tick');

const frames = [];
const controller = new AnimationController((state, index) => frames.push([state, index]), [
    {id: 'idle', files: ['idle.png'], delays: [100], loop: true},
    {id: 'stride', files: ['one.png', 'two.png'], delays: [180, 180], loop: true, speedScaled: true},
], {schedule: () => 1, cancel: () => {}});
controller.setState('missing', 'also-missing');
assert(frames[0][0] === 'idle', 'unknown state and resume state fall back without throwing');
controller.setState('stride');
controller.setWalkSpeed(50);
const slow = controller._frameDelay({id: 'stride', delays: [180], speedScaled: true}, 0);
controller.setWalkSpeed(220);
assert(controller._frameDelay({id: 'stride', delays: [180], speedScaled: true}, 0) < slow,
    'speed scaling follows metadata rather than a fixed state name');
controller.destroy();

print('PASS: sprite catalog, frame anchors, fallback, mirroring and bounded lazy cache');
