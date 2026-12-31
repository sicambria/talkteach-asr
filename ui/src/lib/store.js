// Shared app state for the TalkTeach wizard.
import { writable } from 'svelte/store';

/** A store that survives a restart. Falls back to memory if storage is unavailable. */
export function persisted(key, initial) {
  let start = initial;
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) start = JSON.parse(raw);
  } catch {
    /* private mode or a damaged value: start fresh */
  }
  const store = writable(start);
  store.subscribe((value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* not saved, still works for this visit */
    }
  });
  return store;
}

// The project the person is working on: { project_id, name, language_code }.
export const project = writable(null);

// Latest "minutes of good audio" report from GET /api/sufficiency.
export const sufficiency = writable(null);

// The training run in progress (or just finished): { run_id, ...status }.
export const currentRun = writable(null);

// Advanced mode reveals technical detail. Off by default; remembered.
export const advancedMode = persisted('tt.advanced', false);

// 'auto' follows the system; 'light' and 'dark' are the person's own choice.
export const theme = persisted('tt.theme', 'auto');

// The Arena benchmark running (or just finished): { benchmark_id, status, report }.
export const benchmark = writable(null);

// Is the local server answering? null = not known yet.
export const online = writable(null);
