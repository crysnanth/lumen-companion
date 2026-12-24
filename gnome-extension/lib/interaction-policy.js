// Pointer gestures share the same hit targets. Suppress synthetic clicks
// through the release that ends a drag, and ignore double-click repeats.
export class InteractionPolicy {
    constructor() {
        this.enabled = true;
        this.visible = true;
        this.dragging = false;
        this.dragClickGuard = false;
        this.menuOpen = false;
        this.lastPointerClick = null;
    }

    canClick(count = 1, {keyboard = false} = {}) {
        return (this.enabled || keyboard) && this.visible && !this.dragging &&
            !this.dragClickGuard && !this.menuOpen && count === 1;
    }

    acceptPointerClick({x, y, time, interval, distance}) {
        if (!this.canClick())
            return false;
        const last = this.lastPointerClick;
        this.lastPointerClick = {x, y, time};
        if (!last)
            return true;
        // Clutter event times are unsigned 32-bit milliseconds.
        const elapsed = (time - last.time) >>> 0;
        return elapsed > interval || Math.hypot(x - last.x, y - last.y) > distance;
    }

    canOpenMenu({keyboard = false} = {}) {
        return (this.enabled || keyboard) && this.visible && !this.dragging && !this.menuOpen;
    }

    beginDrag() {
        if (!this.enabled || !this.visible || this.menuOpen)
            return false;
        this.dragging = true;
        this.dragClickGuard = true;
        this.lastPointerClick = null;
        return true;
    }

    endDrag() {
        this.dragging = false;
    }

    releaseClickGuard() {
        if (!this.dragging)
            this.dragClickGuard = false;
    }
}

export function getGazeDirection(pointerX, spriteLeft, spriteSize) {
    if (![pointerX, spriteLeft, spriteSize].every(Number.isFinite) || spriteSize <= 0)
        return 'center';
    const relativeX = (pointerX - spriteLeft) / spriteSize;
    if (relativeX < 0.4)
        return 'left';
    if (relativeX > 0.6)
        return 'right';
    return 'center';
}
