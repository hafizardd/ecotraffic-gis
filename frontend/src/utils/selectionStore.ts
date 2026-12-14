export interface SelectionState {
    segmentId: string | null;
    cameraId: string | null;
    isPanelOpen: boolean;
}

type SelectionListener = (state: SelectionState) => void;

const EMPTY: SelectionState = { segmentId: null, cameraId: null, isPanelOpen: false };

let selection: SelectionState = { ...EMPTY };
const listeners = new Set<SelectionListener>();

export function setSelection(next: Partial<SelectionState>) {
    const merged = { ...selection, ...next };
    merged.isPanelOpen = next.isPanelOpen ?? Boolean(merged.segmentId || merged.cameraId);
    selection = merged;
    listeners.forEach((listener) => listener(selection));
}

export function getSelection(): SelectionState {
    return selection;
}

export function subscribeSelection(listener: SelectionListener) {
    listeners.add(listener);
    listener(selection);
    return () => {
        listeners.delete(listener);
    };
}

// Chat promotion bus: a panel can hand a question to the open Bang Jo widget.
const questionListeners = new Set<(question: string) => void>();

export function askBangJo(question: string) {
    questionListeners.forEach((listener) => listener(question));
}

export function subscribeBangJoQuestion(listener: (question: string) => void) {
    questionListeners.add(listener);
    return () => {
        questionListeners.delete(listener);
    };
}

// Open request bus: the header button asks the Bang Jo panel to open.
const bangJoOpenListeners = new Set<() => void>();

export function requestBangJoOpen() {
    bangJoOpenListeners.forEach((listener) => listener());
}

export function subscribeBangJoOpen(listener: () => void) {
    bangJoOpenListeners.add(listener);
    return () => {
        bangJoOpenListeners.delete(listener);
    };
}
