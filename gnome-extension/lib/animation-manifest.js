// All frames use the same transparent canvas and ground anchor. Coordinates
// are source pixels and are independent of the Shell's display scale.
export const SPRITE_FORMAT = Object.freeze({
    width: 64,
    height: 64,
    ground: Object.freeze({x: 32, y: 64}),
    transparency: 'alpha',
    filter: 'nearest',
});

const LEGACY_STATES = [
    ['idle', 'idle', [0, 2, 3], [2000, 120, 180], true],
    ['working', 'working', [0, 1, 2, 3], [125, 125, 125, 125], true],
    ['thinking', 'thinking', [0, 1, 2, 3], [170, 170, 170, 170], true],
    ['approval_required', 'approval-required', [0, 1, 2, 3], [125, 125, 125, 125], true],
    ['input_required', 'input-required', [0, 1, 2, 3], [125, 125, 125, 125], true],
    ['completed', 'completed', [0, 1, 2, 3], [125, 125, 125, 125], false],
    ['failed', 'failed', [0, 1, 2, 3], [160, 160, 160, 160], true],
    ['sleeping', 'sleeping', [0, 1, 2, 3], [500, 500, 500, 500], true],
].map(([id, prefix, indexes, delays, loop]) => ({
    id,
    files: indexes.map(index => `${prefix}-${index}.png`),
    delays,
    loop,
    fallback: 'idle',
}));

const AUTONOMOUS_STATES = [
    ...['walk-right', 'walk-left'].map(id => ({
        id,
        files: [0, 1, 2, 4, 3, 5].map(index => `walk-right-${index}.png`),
        mirrorX: id === 'walk-left' ? [true, true, true, true, true, true] : [],
        fallbackFiles: id === 'walk-left'
            ? [0, 1, 2, 4, 3, 5].map(index => `walk-left-${index}.png`) : [],
        delays: [120, 100, 100, 120, 100, 100],
        speedScaled: true,
        loop: true,
        fallback: 'idle',
    })),
    {id: 'looking', files: ['looking-0.png', 'looking-1.png', 'idle-0.png', 'looking-1.png',
        'looking-0.png', 'looking-1.png', 'idle-0.png', 'looking-1.png'],
    mirrorX: [false, false, false, true, true, true, false, false],
    delays: [420, 120, 220, 120, 420, 120, 220, 120], loop: true, fallback: 'idle'},
    ...['left', 'right'].map(direction => ({
        id: `gaze-${direction}`,
        files: ['looking-0.png', 'looking-1.png', 'looking-0.png'],
        mirrorX: direction === 'left' ? [true, true, true] : [],
        delays: [900, 130, 900], loop: true, fallback: 'looking',
    })),
    {id: 'sitting', files: ['sitting-0.png', 'sitting-1.png', 'sitting-0.png', 'sitting-2.png', 'sitting-3.png'],
        delays: [800, 350, 800, 130, 350], loop: true, fallback: 'idle'},
    {id: 'stretching', files: [1, 0, 2, 3, 2, 0, 1].map(index => `stretching-${index}.png`),
        delays: [250, 300, 350, 650, 350, 300, 250], loop: false, fallback: 'idle'},
    {id: 'waving', files: [0, 1, 0, 2, 0, 1].map(index => `waving-${index}.png`),
        delays: [150, 160, 130, 160, 130, 160], loop: true, fallback: 'idle'},
    {id: 'patted', files: [0, 1, 2, 1, 0].map(index => `patted-${index}.png`),
        delays: [100, 110, 160, 110, 100], loop: false, fallback: 'idle'},
    {id: 'sleeping-cozy', files: [0, 1, 2, 1].map(index => `sleeping-cozy-${index}.png`),
        delays: [1000, 800, 1000, 800], loop: true, fallback: 'idle'},
];

export const ANIMATION_MANIFEST = Object.freeze([...LEGACY_STATES, ...AUTONOMOUS_STATES]
    .map(animation => Object.freeze({
        ...animation,
        files: Object.freeze(animation.files),
        delays: Object.freeze(animation.delays),
        mirrorX: Object.freeze(animation.mirrorX ?? []),
        fallbackFiles: Object.freeze(animation.fallbackFiles ?? []),
    })));

export function getAnimation(id, manifest = ANIMATION_MANIFEST) {
    return manifest.find(animation => animation.id === id) ?? null;
}

export function getFrameDefinition(animation, index) {
    if (!animation?.files?.length)
        return null;
    const step = ((Math.trunc(index) || 0) % animation.files.length + animation.files.length) % animation.files.length;
    return {file: animation.files[step], mirrorX: Boolean(animation.mirrorX?.[step]), state: animation.id};
}

// Resolve one frame at a time. A missing state or file follows the declared
// fallback chain, with cycle protection and a final search of the idle frames.
export function resolveAnimationFrame(state, index, fileExists, manifest = ANIMATION_MANIFEST) {
    const idle = getAnimation('idle', manifest);
    let animation = getAnimation(state, manifest) ?? idle;
    const visited = new Set();
    while (animation && !visited.has(animation.id)) {
        visited.add(animation.id);
        const frame = getFrameDefinition(animation, index);
        if (frame && fileExists(frame.file))
            return frame;
        const fallbackFile = animation.fallbackFiles?.[Math.max(0, Math.trunc(index) || 0) % animation.files.length];
        if (fallbackFile && fileExists(fallbackFile))
            return {file: fallbackFile, mirrorX: false, state: animation.id};
        animation = getAnimation(animation.fallback ?? 'idle', manifest);
    }
    for (let i = 0; i < (idle?.files.length ?? 0); i++) {
        const frame = getFrameDefinition(idle, i);
        if (fileExists(frame.file))
            return frame;
    }
    return null;
}

/** Bounded cache of the assets actually requested by the current animation. */
export class SpriteFrameCache {
    constructor({fileExists, loadFile, onError = null, capacity = 6, manifest = ANIMATION_MANIFEST}) {
        this._fileExists = fileExists;
        this._loadFile = loadFile;
        this._onError = onError;
        this._capacity = Math.max(1, capacity);
        this._manifest = manifest;
        this._existence = new Map();
        this._assets = new Map();
    }

    get(state, index) {
        while (true) {
            const frame = resolveAnimationFrame(state, index, file => {
                if (!this._existence.has(file))
                    this._existence.set(file, this._fileExists(file));
                return this._existence.get(file);
            }, this._manifest);
            if (!frame)
                return null;
            let asset = this._assets.get(frame.file);
            if (asset) {
                this._assets.delete(frame.file);
            } else {
                try {
                    asset = this._loadFile(frame.file);
                    if (!asset)
                        throw new Error('Empty sprite asset');
                } catch (error) {
                    // A corrupt file follows the same fallback path as a
                    // missing file, without retrying it on every frame.
                    this._existence.set(frame.file, false);
                    this._onError?.(frame.file, error);
                    continue;
                }
            }
            this._assets.set(frame.file, asset);
            if (this._assets.size > this._capacity)
                this._assets.delete(this._assets.keys().next().value);
            return {...frame, asset};
        }
    }

    clear() {
        this._assets.clear();
        this._existence.clear();
    }
}
