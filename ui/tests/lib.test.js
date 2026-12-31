import { get } from 'svelte/store';
import { describe, expect, it, vi } from 'vitest';
import * as api from '../src/lib/api.js';
import { KEYS, availableLocales, locale, t } from '../src/lib/i18n.js';
import { encodeWav, micErrorKey, rms, startRecording, toWav } from '../src/lib/recorder.js';
import { sparkPoints } from '../src/lib/spark.js';
import { online, persisted, theme } from '../src/lib/store.js';
import { startTheme } from '../src/lib/theme.js';
import { fail, offline, serve } from './server.js';

describe('api', () => {
  it('explains an unreachable server in plain words and marks it offline', async () => {
    serve({ 'GET /api/clips': offline });
    await expect(api.listClips()).rejects.toThrow(/can't reach the helper/);
    await expect(api.listClips()).rejects.toBeInstanceOf(api.OfflineError);
    expect(get(online)).toBe(false);
  });

  it('is online again after any answer, even an error', async () => {
    online.set(false);
    serve({ 'GET /api/clips': () => fail(500, 'disk full') });
    await expect(api.listClips()).rejects.toThrow("I couldn't find your recordings: disk full");
    expect(get(online)).toBe(true);
  });

  it('never shows a raw validation error', async () => {
    serve({ 'GET /api/clips': () => fail(422, [{ loc: ['x'], msg: 'bad' }]) });
    await expect(api.listClips()).rejects.toThrow(/^I couldn't find your recordings\.$/);
  });

  it('copes with an error page that is not JSON', async () => {
    serve({ 'GET /api/clips': () => new Response('<h1>oops</h1>', { status: 502 }) });
    await expect(api.listClips()).rejects.toThrow(/^I couldn't find your recordings\.$/);
  });

  it.each([
    ['audio/wav', 'recording.wav'],
    ['audio/mp4', 'recording.mp4'],
    ['audio/webm;codecs=opus', 'recording.webm'],
  ])('names a %s recording %s', async (type, name) => {
    const { calls } = serve({ 'POST /api/clips/analyze': {} });
    await api.analyzeClip(new Blob(['x'], { type }));
    expect(calls[0].body.get('audio').name).toBe(name);
  });

  it('sends only the decode options that were set', async () => {
    const { calls } = serve({ 'POST /api/transcribe': {} });
    await api.transcribe(new Blob(['x']), {
      run_id: 3,
      hotwords: '',
      temperature: null,
      beam_size: 2,
    });
    const sent = Object.fromEntries([...calls[0].body].filter(([k]) => k !== 'audio'));
    expect(sent).toEqual({ run_id: '3', beam_size: '2' });
  });

  it('downloads the help file, or says it could not', async () => {
    serve({ 'GET /api/help-bundle': () => new Response('zip') });
    expect((await api.helpBundle()).size).toBe(3);
    serve({ 'GET /api/help-bundle': offline });
    await expect(api.helpBundle()).rejects.toThrow(/help file/);
  });
});

describe('i18n', () => {
  it('fills in placeholders and leaves unknown ones visible', () => {
    expect(get(t)('record.minutes', { good: 1.5, target: 30 })).toBe('1.5 of 30 good minutes');
    expect(get(t)('record.minutes')).toBe('{good} of {target} good minutes');
    expect(get(t)('no.such.key')).toBe('no.such.key');
  });

  it('keeps placeholders working in the QA locale', () => {
    locale.set('qa');
    expect(get(t)('record.minutes', { good: 1, target: 2 })).toMatch(/^⟦1 .* 2 .*⟧$/);
    locale.set('en');
  });

  it('shows the QA locale to developers only', () => {
    expect(availableLocales(false)).toEqual(['en']);
    expect(availableLocales(true)).toContain('qa');
  });

  it('defines every key the screens use, and uses every key it defines', () => {
    const files = import.meta.glob('../src/**/*.{svelte,js}', {
      query: '?raw',
      import: 'default',
      eager: true,
    });
    const source = Object.entries(files)
      .filter(([f]) => !f.endsWith('i18n.js'))
      .map(([, s]) => s)
      .join('\n');
    const literal = new Set([...source.matchAll(/'([a-z0-9]+\.[a-z0-9_]+)'/g)].map((m) => m[1]));
    const prefixes = new Set(KEYS.map((k) => k.split('.')[0]));
    const used = [...literal].filter(
      (k) => prefixes.has(k.split('.')[0]) && !/\.(js|css|srt)$/.test(k)
    );
    expect(used.filter((k) => !KEYS.includes(k))).toEqual([]);
    // Built at run time from a status: $t(`teach.${run.status}`), $t(`preflight.${status}`).
    const dynamic = /^(teach\.(done|failed|cancelled|interrupted)|preflight\.(ok|warn|fail))$/;
    expect(KEYS.filter((k) => !literal.has(k) && !dynamic.test(k))).toEqual([]);
  });
});

describe('recorder', () => {
  it('writes a valid 16 kHz mono WAV', async () => {
    const view = new DataView(await encodeWav(new Float32Array([0, 1, -1, 2])).arrayBuffer());
    const text = (at) => String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(at + i)));
    expect([text(0), text(8), text(36)]).toEqual(['RIFF', 'WAVE', 'data']);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint32(40, true)).toBe(8);
    expect([44, 46, 48, 50].map((at) => view.getInt16(at, true))).toEqual([
      0, 32767, -32767, 32767,
    ]);
  });

  it('measures loudness', () => {
    expect(rms(new Uint8Array([128, 128]))).toBe(0);
    expect(rms(new Uint8Array([0, 0]))).toBe(1);
  });

  it('explains microphone problems', () => {
    expect(micErrorKey({ name: 'NotAllowedError' })).toBe('mic.blocked');
    expect(micErrorKey({ name: 'NotFoundError' })).toBe('mic.missing');
    expect(micErrorKey(new Error())).toBe('mic.failed');
  });

  it('reports a missing microphone where recording is unsupported', async () => {
    await expect(startRecording()).rejects.toMatchObject({ name: 'NotFoundError' });
  });

  it('keeps the original recording when this browser cannot convert it', async () => {
    const blob = new Blob(['x']);
    expect(await toWav(blob)).toBe(blob);
    const close = vi.fn();
    vi.stubGlobal('OfflineAudioContext', class {});
    vi.stubGlobal(
      'AudioContext',
      class {
        close = close;
        decodeAudioData = () => Promise.reject(new Error());
      }
    );
    expect(await toWav(blob)).toBe(blob);
    expect(close).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('records, reports loudness, and lets go of the microphone', async () => {
    const stopTrack = vi.fn();
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: stopTrack }] }) },
    });
    vi.stubGlobal(
      'MediaRecorder',
      class {
        state = 'inactive';
        mimeType = 'audio/webm';
        start() {
          this.state = 'recording';
          this.ondataavailable({ data: new Blob(['abc']) });
        }
        stop() {
          this.state = 'inactive';
          this.onstop?.();
        }
      }
    );
    vi.stubGlobal(
      'AudioContext',
      class {
        createAnalyser = () => ({ getByteTimeDomainData: (b) => b.fill(0) });
        createMediaStreamSource = () => ({ connect: () => {} });
        close = () => {};
      }
    );
    const onLevel = vi.fn();
    const blob = await (await startRecording(onLevel)).stop();
    expect(blob.size).toBe(3);
    expect(onLevel).toHaveBeenCalledWith(1);
    expect(stopTrack).toHaveBeenCalledOnce();
    (await startRecording()).cancel();
    expect(stopTrack).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });
});

describe('sparkPoints', () => {
  it('handles loss and WER logged in separate rows', () => {
    const curve = [{ loss: 2 }, { wer: 0.5 }, { loss: 1 }, { wer: 0.3 }];
    expect(sparkPoints(curve, 'loss')).toBe('0.0,1.0 66.7,29.0');
    expect(sparkPoints(curve, 'wer')).not.toMatch(/NaN/);
  });
  it('draws nothing for fewer than two points', () => {
    expect(sparkPoints([{ loss: 1 }], 'loss')).toBe('');
    expect(sparkPoints([], 'loss')).toBe('');
  });
});

describe('preferences', () => {
  it('remembers a choice, and survives damaged storage', () => {
    persisted('k', 1).set(2);
    expect(get(persisted('k', 1))).toBe(2);
    localStorage.setItem('k', '{oops');
    expect(get(persisted('k', 1))).toBe(1);
  });

  it('follows the system until the person chooses', () => {
    const media = { matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.stubGlobal('matchMedia', () => media);
    const root = document.createElement('div');
    const stop = startTheme(root);
    expect(root.dataset.theme).toBe('dark');
    media.matches = false;
    media.addEventListener.mock.calls[0][1]();
    expect(root.dataset.theme).toBe('light');
    theme.set('dark');
    expect(root.dataset.theme).toBe('dark');
    stop();
    expect(media.removeEventListener).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
