// A pretend local server. Each route is a value, or a function of the parsed request.
import { vi } from 'vitest';

export const READY = {
  status: 'ready',
  good_minutes: 31,
  target_minutes: 30,
  fraction: 1,
  messages: ['Looks great — ready to teach!'],
  practice_clips: 0,
  needs_words: 0,
};
export const EMPTY = {
  status: 'blocked',
  good_minutes: 0,
  target_minutes: 30,
  fraction: 0,
  messages: ['Add about 30 more minutes.'],
  practice_clips: 0,
  needs_words: 0,
};
export const run = (over) => ({
  run_id: 7,
  status: 'running',
  active: true,
  done: false,
  failed: false,
  fraction: 0.4,
  smartness: null,
  message: 'Learning…',
  simulated: false,
  resumable: false,
  ...over,
});
export const PLAN = {
  plan: {
    engine: 'whisper_lora',
    base_checkpoint: 'tiny',
    precision: 'fp32',
    epochs: 3,
    rationale: ['Small data'],
  },
  hardware: { compute: 'cpu', gpu_name: null, vram_gib: 0, ram_gib: 16 },
};
export const OPTIONS = {
  tts: [
    { provider: 'espeak', available: true, voice: 'en', detail: '' },
    { provider: 'piper', available: false, voice: null, detail: 'not installed' },
  ],
  engines: [
    { name: 'whisper', label: 'Whisper', category: 'small', plan: {}, available: true, detail: '' },
    { name: 'w2v', label: 'wav2vec2', category: 'small', plan: {}, available: true, detail: '' },
  ],
  languages: [
    { code: 'en', name: 'English' },
    { code: 'hu', name: 'Hungarian' },
  ],
  default_language: 'hu',
  defaults: { train_clips: 6, eval_clips: 6 },
};

const DEFAULTS = {
  'GET /api/health': { ok: true },
  'GET /api/project': { project_id: 1, name: 'My project', language_code: null, clip_count: 0 },
  'GET /api/languages': {
    languages: [
      { code: 'en', name: 'English' },
      { code: 'pl', name: 'Polish' },
    ],
  },
  'GET /api/prompts': { prompts: ['First sentence.', 'Second sentence.'] },
  'GET /api/sufficiency': EMPTY,
  'GET /api/runs': { runs: [] },
  'GET /api/plan': PLAN,
  'GET /api/clips': { clips: [] },
  'GET /api/export/formats': { formats: [], default: 'ctranslate2' },
  'GET /api/benchmark/options': OPTIONS,
};

/** @returns {{calls: Array<{key: string, body: any, query: URLSearchParams}>, routes: object}} */
export function serve(overrides = {}) {
  const routes = { ...DEFAULTS, ...overrides };
  const calls = [];
  vi.stubGlobal('fetch', async (input, init = {}) => {
    const { pathname, searchParams } = new URL(input);
    const key = `${init.method ?? 'GET'} ${pathname}`;
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    const call = { key, body, query: searchParams };
    calls.push(call);
    if (!(key in routes)) throw new Error(`unexpected request: ${key}`);
    let reply = routes[key];
    if (typeof reply === 'function') reply = await reply(call);
    if (reply instanceof Response) return reply;
    return new Response(JSON.stringify(reply), { status: 200 });
  });
  return { calls, routes };
}

export const fail = (status, detail) => new Response(JSON.stringify({ detail }), { status });
export const offline = () => {
  throw new TypeError('Failed to fetch');
};
