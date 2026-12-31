// Client for the local TalkTeach server. Every call returns parsed JSON, or throws an
// Error whose message is plain language and safe to show.
import { API_BASE } from './constants.js';
import { online } from './store.js';

/** The local server didn't answer at all (it may still be starting). */
export class OfflineError extends Error {}

const url = (path) => `${API_BASE}${path}`;
const id = encodeURIComponent;
const POST = { method: 'POST' };
const json = (body) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/**
 * @param {string} path
 * @param {string} friendly - what to say if it failed, without a final full stop
 * @param {RequestInit} [init]
 */
async function request(path, friendly, init) {
  let res;
  try {
    res = await fetch(url(path), init);
  } catch {
    online.set(false); // the app shows one shared banner and keeps looking
    throw new OfflineError("I can't reach the helper program. I'll keep trying.");
  }
  online.set(true);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    // `detail` is prose only for our own errors; validation errors send a list.
    const detail = typeof body?.detail === 'string' ? `: ${body.detail}` : '.';
    throw new Error(`${friendly}${detail}`);
  }
  return res.json();
}

/** The server recognises audio by its file extension, so name blobs by their real type. */
function audioForm(audio) {
  const ext = ['wav', 'mp4', 'ogg'].find((e) => audio.type.includes(e)) ?? 'webm';
  const form = new FormData();
  form.append('audio', audio, audio.name || `recording.${ext}`);
  return form;
}

export const health = () => request('/api/health', "I can't reach the helper program");

// --- Project ------------------------------------------------------------------

/** What is already saved: { project_id, name, language_code, clip_count, run_count }. */
export const currentProject = () =>
  request('/api/project', "I couldn't look for your earlier project");

/** @param {string|null} languageCode - null means "let it figure out" */
export const createProject = (name, languageCode = null) =>
  request(
    '/api/project',
    "I couldn't start your project",
    json({ name, language_code: languageCode })
  );

/** Every speech language the model can learn: { languages: [{code, name}] }. */
export const getLanguages = () =>
  request('/api/languages', "I couldn't load the list of languages");

/** { results: [{name, status, detail, remedy}], ok, can_train, summary } */
export const preflight = () => request('/api/preflight', "I couldn't check if everything is ready");

/** Import a picked folder; relative paths are kept so the server can rebuild it. */
export function importData(files) {
  const form = new FormData();
  for (const f of files) form.append('files', f, f.webkitRelativePath || f.name);
  return request('/api/import', "I couldn't import that folder", { method: 'POST', body: form });
}

// --- Recordings ---------------------------------------------------------------

/** Store one recording and check it: { clip_id, ok, checked, issues, duration_s }. */
export const analyzeClip = (audio) =>
  request('/api/clips/analyze', "I couldn't listen to that recording", {
    method: 'POST',
    body: audioForm(audio),
  });

/** { clips: [{id, duration_s, is_good, issues, transcript, practice}] } */
export const listClips = () => request('/api/clips', "I couldn't find your recordings");

export const deleteClip = (clipId) =>
  request(`/api/clips/${id(clipId)}`, "I couldn't remove that recording", { method: 'DELETE' });

/** Where an <audio> element can play a recording from. */
export const clipAudioUrl = (clipId) => url(`/api/clips/${id(clipId)}/audio`);

export const saveCorrection = (clipId, text) =>
  request(`/api/clips/${id(clipId)}/transcript`, "I couldn't save your fix", json({ text }));

/** Suggest words for a clip: { text, available, saved, message? }. Never overwrites. */
export const transcribeDraft = (clipId) =>
  request(
    '/api/transcribe/draft',
    "I couldn't write down the words for that clip",
    json({ clip_id: clipId })
  );

/** Sentences to read aloud: { prompts: string[] }. */
export function getPrompts(lang = null, n = 8) {
  const query = new URLSearchParams({ n: String(n) });
  if (lang) query.set('lang', lang);
  return request(`/api/prompts?${query}`, "I couldn't find any sentences to read");
}

export const selfTest = () => request('/api/selftest', "I couldn't make a practice set", POST);

/** { status, good_minutes, target_minutes, fraction, messages, practice_clips, needs_words } */
export const sufficiency = () =>
  request('/api/sufficiency', "I couldn't check how much we've recorded");

// --- Teaching -----------------------------------------------------------------

/** The plan "Teach" would use, and why: { plan, hardware }. */
export const getPlan = () => request('/api/plan', "I couldn't work out the teaching plan");

/** Teach from the recordings, or rehearse with the practice set. → { run_id, plan } */
export const startTraining = ({ practice = false } = {}) =>
  request(`/api/train?practice=${practice}`, "I couldn't start teaching the computer", POST);

/** Carry on a stopped or interrupted run. */
export const resumeTraining = (runId) =>
  request(`/api/train/${id(runId)}/resume`, "I couldn't carry on", POST);

/** Stop at the next safe point; progress is kept. */
export const stopTraining = (runId) =>
  request(`/api/train/${id(runId)}/cancel`, "I couldn't stop the teaching", POST);

/**
 * Keep polling while `active`: { status, active, done, failed, fraction, smartness,
 * message, simulated, resumable }.
 */
export const trainProgress = (runId) =>
  request(`/api/train/${id(runId)}`, 'I lost track of how the teaching is going');

/** Oldest first: { runs: [{id, status, resumable, simulated}] }. */
export const listRuns = () => request('/api/runs', "I couldn't find your earlier teaching");

/** Local loss/WER curve: { curve, has_curve, best_val_wer }. */
export const metrics = (runId) =>
  request(`/api/metrics/${id(runId)}`, "I couldn't load the training metrics");

/** "Where it still struggles": hardest clips and confusions. A to-do list, not a score. */
export const evalReport = (runId) =>
  request(`/api/eval/${id(runId)}`, "I couldn't check where it still struggles");

// --- Trying and using the model -----------------------------------------------

/**
 * → { text, available, segments, srt, vtt, model: {kind: 'trained'|'base', run_id} }
 * @param {{beam_size?: number, hotwords?: string, temperature?: number, run_id?: number}} [options]
 */
export function transcribe(audio, options = {}) {
  const form = audioForm(audio);
  for (const [key, value] of Object.entries(options)) {
    if (value != null && value !== '') form.append(key, String(value));
  }
  return request('/api/transcribe', "I couldn't understand that recording", {
    method: 'POST',
    body: form,
  });
}

/** { formats: [{fmt, label, real, scaffold}], default } */
export const exportFormats = () =>
  request('/api/export/formats', "I couldn't load the export options");

/** → { format, path, notes, real }. `real: false` means nothing usable was produced. */
export const exportModel = (runId, fmt) =>
  request('/api/export', "I couldn't get it ready for your computer", json({ run_id: runId, fmt }));

// --- Arena --------------------------------------------------------------------

/** Voices, engines and languages on offer, each with an `available` flag. */
export const getBenchmarkOptions = () =>
  request('/api/benchmark/options', "I couldn't load the contest options");

export const startBenchmark = (selection) =>
  request('/api/benchmark', "I couldn't start the contest", json(selection));

/** { status, message, done, failed, report } */
export const benchmarkStatus = (benchmarkId) =>
  request(`/api/benchmark/${id(benchmarkId)}`, 'I lost track of the contest');

export const cancelBenchmark = (benchmarkId) =>
  request(`/api/benchmark/${id(benchmarkId)}/cancel`, "I couldn't stop the contest", POST);

// --- Help ---------------------------------------------------------------------

/** Logs and a system report as a zip. Nothing is sent anywhere. */
export async function helpBundle() {
  const res = await fetch(url('/api/help-bundle')).catch(() => null);
  if (!res?.ok) throw new Error("I couldn't make the help file.");
  return res.blob();
}
