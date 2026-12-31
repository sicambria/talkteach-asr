// A small pretend server for the browser tests. It keeps just enough state for the
// whole journey: record → check → teach → try.
const API = 'http://127.0.0.1:8756';

const cell = (engine) => ({
  engine,
  language: 'en',
  voice: 'en',
  tts: 'espeak',
  wer: 0.12,
  cer: 0.05,
  delta_wer: 0.2,
  train_seconds: 3,
});
const board = [
  {
    engine: 'whisper',
    medal: 'gold',
    rank: 1,
    elo: 1540,
    wins: 4,
    losses: 1,
    ties: 0,
    mean_wer: 0.12,
    mean_cer: 0.05,
    mean_delta: 0.2,
  },
  {
    engine: 'wav2vec2',
    medal: 'silver',
    rank: 2,
    elo: 1460,
    wins: 1,
    losses: 4,
    ties: 0,
    mean_wer: 0.31,
    mean_cer: 0.1,
    mean_delta: 0.1,
  },
];

export async function fakeApi(page) {
  const state = { clips: [], run: null, uploads: [], unknown: [], tried: null };
  const sufficiency = () => ({
    status: state.clips.length ? 'ready' : 'blocked',
    good_minutes: state.clips.length ? 30 : 0,
    target_minutes: 30,
    fraction: state.clips.length ? 1 : 0,
    messages: [state.clips.length ? 'Looks great.' : 'Add about 30 more minutes.'],
    practice_clips: 0,
    needs_words: 0,
  });
  const plan = {
    engine: 'whisper_lora',
    base_checkpoint: 'tiny',
    precision: 'fp32',
    epochs: 3,
    rationale: ['Small data'],
  };
  const routes = {
    'GET /api/health': () => ({ ok: true }),
    'GET /api/project': () => ({
      project_id: 1,
      name: 'My project',
      language_code: null,
      clip_count: 0,
    }),
    'POST /api/project': () => ({ project_id: 1 }),
    'GET /api/languages': () => ({
      languages: [
        { code: 'en', name: 'English' },
        { code: 'pl', name: 'Polish' },
      ],
    }),
    'GET /api/preflight': () => ({
      ok: false,
      summary: 'One thing to know.',
      results: [
        { name: 'Microphone', status: 'ok', detail: 'Found one.', remedy: '' },
        {
          name: 'Graphics card',
          status: 'warn',
          detail: 'None found.',
          remedy: 'Teaching will be slower.',
        },
        { name: 'Disk space', status: 'fail', detail: '1 GB free.', remedy: 'Free some space.' },
      ],
    }),
    'GET /api/prompts': () => ({
      prompts: ['The big red bus goes fast.', 'My dog likes to jump.'],
    }),
    'GET /api/sufficiency': sufficiency,
    'POST /api/clips/analyze': (request) => {
      state.uploads.push(request.postDataBuffer());
      state.clips.push({
        id: 1,
        transcript: '',
        is_good: true,
        issues: [],
        practice: false,
        duration_s: 2,
      });
      return { clip_id: 1, ok: true, checked: true, issues: [] };
    },
    'GET /api/clips': () => ({ clips: state.clips }),
    'POST /api/clips/1/transcript': (request) => {
      state.clips[0].transcript = request.postDataJSON().text;
      return {};
    },
    'GET /api/plan': () => ({
      plan,
      hardware: { compute: 'cpu', gpu_name: null, vram_gib: 0, ram_gib: 16 },
    }),
    'GET /api/runs': () => ({ runs: state.run ? [{ id: 1, status: 'done' }] : [] }),
    'POST /api/train': () => {
      state.run = { polls: 0 };
      return { run_id: 1, plan };
    },
    'GET /api/train/1': () => {
      const done = state.run.polls++ > 0;
      return {
        run_id: 1,
        status: done ? 'done' : 'running',
        active: !done,
        done,
        failed: false,
        fraction: done ? 1 : 0.5,
        smartness: done ? 0.9 : null,
        message: 'Learning…',
        simulated: false,
        resumable: false,
      };
    },
    'GET /api/metrics/1': () => ({
      curve: [{ loss: 2 }, { wer: 0.3 }, { loss: 1 }, { wer: 0.1 }],
      best_val_wer: 0.1,
    }),
    'GET /api/export/formats': () => ({
      formats: [{ fmt: 'ctranslate2', label: 'CTranslate2', real: true }],
      default: 'ctranslate2',
    }),
    'POST /api/transcribe': (request) => {
      state.tried = request.postDataBuffer().toString('latin1');
      return {
        available: true,
        text: 'the big red bus',
        srt: '1\n',
        vtt: 'WEBVTT',
        segments: [],
        model: { kind: 'trained', run_id: 1 },
      };
    },
    'POST /api/export': () => ({
      real: true,
      path: '/home/me/.talkteach/a-rather-long-folder-name/exports/run-1-ctranslate2',
      notes: '',
    }),
    'GET /api/benchmark/options': () => ({
      tts: [
        { provider: 'espeak', available: true, voice: 'en', detail: '' },
        { provider: 'piper', available: false, detail: 'not installed' },
      ],
      engines: [
        { name: 'whisper', label: 'Whisper', category: 'small', plan: {}, available: true },
        { name: 'wav2vec2', label: 'wav2vec2', category: 'small', plan: {}, available: true },
      ],
      languages: [{ code: 'en', name: 'English' }],
      default_language: 'en',
      defaults: { train_clips: 6, eval_clips: 6 },
    }),
    'POST /api/benchmark': () => ({ benchmark_id: 'b' }),
    'GET /api/benchmark/b': () => ({
      status: 'done',
      done: true,
      message: 'Finished.',
      report: {
        scoreboard: board,
        head_to_head: { whisper: { wav2vec2: 4 }, wav2vec2: { whisper: 1 } },
        clip_extremes: {
          whisper: {
            best: { prompt: 'Hello.', wer: 0, language: 'en' },
            worst: { prompt: 'Six sleek swans.', wer: 0.7, language: 'en' },
          },
        },
        per_voice: { whisper: [cell('whisper')], wav2vec2: [cell('wav2vec2')] },
        matrix: [cell('whisper'), cell('wav2vec2')],
      },
    }),
  };
  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': '*',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const key = `${request.method()} ${new URL(request.url()).pathname}`;
    if (!routes[key]) {
      state.unknown.push(key);
      return route.fulfill({ status: 404, headers, json: { detail: key } });
    }
    return route.fulfill({ headers, json: routes[key](request) });
  });
  return state;
}
