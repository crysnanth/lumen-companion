/** Own the Shell grab from press through drag, including cancellation. */
export class ShellDragGesture {
    constructor() {
        this._draggable = null;
        this._started = false;
    }

    press(draggable) {
        this._draggable = draggable;
        this._started = false;
    }

    begin(draggable) {
        this._draggable = draggable;
        this._started = true;
    }

    release(draggable) {
        if (this._draggable === draggable && !this._started)
            this._clear();
    }

    finish(draggable) {
        // A canceled drag may deliver drag-end after another press.
        if (this._draggable !== draggable || !this._started)
            return false;
        this._clear();
        return true;
    }

    cancel(time) {
        const draggable = this._draggable;
        const started = this._started;
        this._clear();
        if (!draggable)
            return;
        if (!started) {
            draggable.fakeRelease();
            return;
        }
        // GNOME 48 has no public cancel for an active DND operation. Its
        // Escape path uses these methods. Dismiss the modal grab immediately,
        // while Shell finishes its snap-back animation on the clone.
        try {
            draggable._cancelDrag(time);
        } finally {
            draggable._ungrabEvents();
        }
    }

    _clear() {
        this._draggable = null;
        this._started = false;
    }
}
