import {SPRITE_HITBOXES, SPRITE_VISIBLE_BOUNDS} from './sprite-hitboxes.js';
import {findMonitorForPet} from './monitor-geometry.js';
import {normalizePositionForSave} from './position-store.js';

export const SPRITE_Y = 76;
const SPRITE_GRID = 64;
// The union of the visible pixels across the shipped sprites. The transparent
// margins in the larger Shell actor hold space for the panel and speech.
const VISIBLE = {x: 4, y: 0, width: 59, height: 64};

export function getSpriteBounds(displaySize) {
    const scale = displaySize / SPRITE_GRID;
    return {
        x: displaySize / 2 + VISIBLE.x * scale,
        y: SPRITE_Y + VISIBLE.y * scale,
        width: VISIBLE.width * scale,
        height: VISIBLE.height * scale,
    };
}

export function getSpritePosition(actorPosition, displaySize) {
    const bounds = getSpriteBounds(displaySize);
    return {x: actorPosition.x + bounds.x, y: actorPosition.y + bounds.y};
}

export function getActorPosition(spritePosition, displaySize) {
    const bounds = getSpriteBounds(displaySize);
    return {x: spritePosition.x - bounds.x, y: spritePosition.y - bounds.y};
}

// The stable bounds above are used for walking and as the persisted coordinate
// origin. Manual placement uses the visible pixels of the current state.
export function getSpritePoseBounds(state, displaySize) {
    const [x, y, width, height] = SPRITE_VISIBLE_BOUNDS[state] ?? SPRITE_VISIBLE_BOUNDS.idle;
    const scale = displaySize / SPRITE_GRID;
    return {
        x: displaySize / 2 + x * scale,
        y: SPRITE_Y + y * scale,
        width: width * scale,
        height: height * scale,
    };
}

export function getSpritePoseOffset(state, displaySize) {
    const pose = getSpritePoseBounds(state, displaySize);
    const origin = getSpriteBounds(displaySize);
    return {...pose, x: pose.x - origin.x, y: pose.y - origin.y};
}

export function normalizeSpritePositionForSave(actorPosition, displaySize, state, monitors) {
    const bounds = getSpritePoseBounds(state, displaySize);
    const posePosition = {x: actorPosition.x + bounds.x, y: actorPosition.y + bounds.y};
    const saved = normalizePositionForSave(posePosition, bounds, monitors);
    if (!saved)
        return null;

    const actor = {x: saved.position.x - bounds.x, y: saved.position.y - bounds.y};
    const position = getSpritePosition(actor, displaySize);
    return {
        ...saved,
        position,
        actor,
        x: Math.round(position.x - saved.monitor.x),
        y: Math.round(position.y - saved.monitor.y),
    };
}

// Rectangles are relative to the containing Shell actor. Round shared edges
// identically so adjacent bands cannot leave a one-pixel gap at other sizes.
export function getSpriteHitboxes(state, displaySize) {
    const scale = displaySize / SPRITE_GRID;
    const rectangles = SPRITE_HITBOXES[state] ?? SPRITE_HITBOXES.idle;
    return rectangles.map(([x, y, width, height]) => {
        const left = Math.round(x * scale);
        const top = Math.round(y * scale);
        return {
            x: displaySize / 2 + left,
            y: SPRITE_Y + top,
            width: Math.round((x + width) * scale) - left,
            height: Math.round((y + height) * scale) - top,
        };
    }).filter(rect => rect.width > 0 && rect.height > 0);
}

export function containsSpritePoint(state, displaySize, x, y) {
    return getSpriteHitboxes(state, displaySize).some(rect =>
        x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height);
}

export function shouldShowSprite({hideInFullscreen, actorPosition, displaySize, monitors, isFullscreen}) {
    if (!hideInFullscreen || !monitors.length)
        return true;
    const monitor = findMonitorForPet(getSpritePosition(actorPosition, displaySize),
        getSpriteBounds(displaySize), monitors);
    return !isFullscreen(monitor.index);
}
