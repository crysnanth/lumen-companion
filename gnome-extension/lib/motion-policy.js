/** Local preferences can further restrict the desktop's animation setting. */
export function getMotionPolicy({animations = true, systemAnimations = true, reduced = false,
    quiet = false, paused = false, roaming = false} = {}) {
    return {
        animated: Boolean(animations && systemAnimations && !reduced && !quiet && !paused),
        walking: Boolean(roaming && systemAnimations && !reduced && !quiet && !paused),
        paused: Boolean(paused),
    };
}
