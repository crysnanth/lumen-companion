// Agent state and the currently presented state differ during a completion
// animation. Autonomous frames never change either state.
export class PresentationState {
    constructor() {
        this.agent = 'idle';
        this.presented = 'idle';
    }

    setBaseState(state, resumeState = 'idle') {
        this.agent = state === 'completed' ? resumeState : state;
        this.presented = state;
    }

    complete(state) {
        if (state === 'completed' && this.presented === state)
            this.presented = this.agent;
    }

    get allowsQuickActions() {
        return this.presented === 'idle';
    }
}
