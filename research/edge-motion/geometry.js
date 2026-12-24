// Local research model. All coordinates are synthetic logical pixels.
// No compositor, window, input or filesystem APIs are used here.
export const MAX_STEP_SECONDS = 0.05;
const CLIMB_SPEED = 110;
const JUMP_SPEED = 155;
const JUMP_VELOCITY = -190;
const GRAVITY = 560;
const HANG_SECONDS = 0.7;

function finite(value) {
    return Number.isFinite(value);
}

function boundsFor(area, size) {
    if (!area || !size || ![area.x, area.y, area.width, area.height, size.width, size.height].every(finite) ||
        size.width <= 0 || size.height <= 0 || area.width < size.width || area.height < size.height)
        return null;
    return {left: area.x, top: area.y, right: area.x + area.width - size.width,
        bottom: area.y + area.height - size.height};
}

function clamp(value, low, high) {
    return Math.min(high, Math.max(low, value));
}

function edgeX(bounds, side) {
    return side === 'left' ? bounds.left : bounds.right;
}

function validPlatform(platform, bounds, size) {
    return platform && typeof platform.id === 'string' && platform.id.length > 0 &&
        [platform.x, platform.y, platform.width].every(finite) && platform.width > 0 &&
        platform.y >= bounds.top + size.height && platform.y < bounds.bottom + size.height;
}

function overlaps(x, width, platform) {
    return x < platform.x + platform.width && x + width > platform.x;
}

// Check the swept downward path so a thin platform cannot be skipped between
// frames. Platforms are one-way and supplied only as synthetic geometry.
function landingOnPath(x, y, deltaX, nextY, size, bounds, platforms) {
    if (nextY <= y)
        return null;
    const oldFoot = y + size.height;
    const newFoot = nextY + size.height;
    let hit = null;
    for (const platform of platforms) {
        if (!validPlatform(platform, bounds, size) || oldFoot > platform.y || newFoot < platform.y)
            continue;
        const fraction = (platform.y - oldFoot) / (newFoot - oldFoot);
        const xAtHit = clamp(x + deltaX * fraction, bounds.left, bounds.right);
        if (overlaps(xAtHit, size.width, platform) && (!hit || fraction < hit.fraction))
            hit = {fraction, x: xAtHit, y: platform.y - size.height, id: platform.id};
    }
    return hit;
}

export function createEdgeMotion(area, size, side = 'left') {
    const bounds = boundsFor(area, size);
    if (!bounds || !['left', 'right'].includes(side))
        return null;
    return {x: edgeX(bounds, side), y: bounds.bottom, side, mode: 'climb',
        vx: 0, vy: 0, held: 0, supportId: null};
}

export function stepEdgeMotion(state, seconds, area, size, platforms = []) {
    const bounds = boundsFor(area, size);
    if (!bounds || !state || !finite(seconds) || seconds < 0 ||
        ![state.x, state.y, state.vx, state.vy, state.held].every(finite) ||
        !['left', 'right'].includes(state.side) ||
        !['climb', 'hang', 'jump', 'fall', 'landed'].includes(state.mode) || !Array.isArray(platforms))
        return null;

    const dt = Math.min(seconds, MAX_STEP_SECONDS);
    const next = {...state, x: clamp(state.x, bounds.left, bounds.right),
        y: clamp(state.y, bounds.top, bounds.bottom)};
    if (dt === 0)
        return next;

    if (next.mode === 'climb' || next.mode === 'hang') {
        next.x = edgeX(bounds, next.side);
        const hangY = bounds.top + Math.min(120, (bounds.bottom - bounds.top) * 0.35);
        if (next.mode === 'climb') {
            next.y = Math.max(hangY, next.y - CLIMB_SPEED * dt);
            if (next.y === hangY)
                next.mode = 'hang';
        } else {
            next.held += dt;
            if (next.held >= HANG_SECONDS) {
                next.mode = 'jump';
                next.vx = next.side === 'left' ? JUMP_SPEED : -JUMP_SPEED;
                next.vy = JUMP_VELOCITY;
            }
        }
        return next;
    }

    if (next.mode === 'landed') {
        if (next.supportId === null && next.y === bounds.bottom)
            return next;
        const support = platforms.find(platform => validPlatform(platform, bounds, size) &&
            platform.id === next.supportId && platform.y === next.y + size.height &&
            overlaps(next.x, size.width, platform));
        if (support)
            return next;
        // A removed or moved synthetic platform releases the pet. Do not
        // follow the platform or snap to its new location.
        next.mode = 'fall';
        next.supportId = null;
        next.vx = 0;
        next.vy = 0;
    }

    const deltaX = next.vx * dt;
    const nextX = clamp(next.x + deltaX, bounds.left, bounds.right);
    if (nextX === bounds.left || nextX === bounds.right)
        next.vx = 0;
    let nextY = next.y + next.vy * dt + GRAVITY * dt * dt / 2;
    next.vy += GRAVITY * dt;
    if (nextY < bounds.top) {
        nextY = bounds.top;
        next.vy = Math.max(0, next.vy);
    }
    const hit = landingOnPath(next.x, next.y, deltaX, nextY, size, bounds, platforms);
    if (hit) {
        return {...next, x: hit.x, y: hit.y, vx: 0, vy: 0, mode: 'landed', supportId: hit.id};
    }
    if (nextY >= bounds.bottom && next.vy >= 0)
        return {...next, x: nextX, y: bounds.bottom, vx: 0, vy: 0, mode: 'landed', supportId: null};
    return {...next, x: nextX, y: nextY, mode: next.vy < 0 ? 'jump' : 'fall'};
}
