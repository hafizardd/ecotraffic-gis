export interface SelectionState {
  segmentId: string | null;
  cameraId: string | null;
  isPanelOpen: boolean;
}

const EMPTY: SelectionState = {
  segmentId: null,
  cameraId: null,
  isPanelOpen: false,
};

export function getSelection(): SelectionState {
  return EMPTY;
}

// Chat promotion bus: a panel can hand a question to the open Bang Jo widget.
const questionListeners = new Set<(question: string) => void>();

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
