// One place for shared constants. Change the backend address here only.
// (src-tauri/tauri.conf.json must allow the same address in its CSP.)
export const API_BASE = 'http://127.0.0.1:8756';

// How often the Teach screen asks "how's training going?" (milliseconds).
export const TRAIN_POLL_MS = 1500;

// How often the Arena polls a benchmark run for fresh cells (ms).
export const BENCH_POLL_MS = 2000;

// While the local server isn't answering, how often to look for it again (ms).
export const HEALTH_POLL_MS = 1500;

// Whisper hears at most 30 seconds at a time, so longer recordings would lose their end.
export const MAX_RECORDING_S = 30;

// The four wizard steps, in order. Screen 0 ("New project") comes before these.
export const STEPS = ['step.record', 'step.check', 'step.teach', 'step.try'];
