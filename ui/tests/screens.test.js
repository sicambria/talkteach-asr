import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App.svelte';
import NewProject from '../src/screens/Screen0_NewProject.svelte';
import Record from '../src/screens/Screen1_Record.svelte';
import Check from '../src/screens/Screen2_Check.svelte';
import Teach from '../src/screens/Screen3_Teach.svelte';
import Try from '../src/screens/Screen4_Try.svelte';
import Arena from '../src/screens/Screen5_Benchmark.svelte';
import Preflight from '../src/screens/ScreenPreflight.svelte';
import * as recorder from '../src/lib/recorder.js';
import { advancedMode, benchmark, currentRun, project, theme } from '../src/lib/store.js';
import { EMPTY, OPTIONS, PLAN, READY, fail, offline, run, serve } from './server.js';

const user = userEvent.setup();
const button = (name) => screen.getByRole('button', { name });
const press = async (name) => user.click(await screen.findByRole('button', { name }));
const on = (...names) => Object.fromEntries(names.map((n) => [n, vi.fn()]));
const bodyOf = (calls, key) => calls.filter((c) => c.key === key).map((c) => c.body);

beforeEach(() => {
  vi.spyOn(recorder, 'startRecording').mockImplementation(async (onLevel) => {
    onLevel(0.5);
    return { stop: async () => new Blob(['wav'], { type: 'audio/wav' }), cancel: vi.fn() };
  });
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

const speak = async () => {
  await press('Start recording');
  await press('Stop recording');
};

describe('App', () => {
  it('waits for the server, then opens on the Arena', async () => {
    let up = false;
    serve({ 'GET /api/health': () => (up ? { ok: true } : offline()) });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(App);
    expect(screen.getByRole('heading', { name: /Getting everything ready/ })).toBeVisible();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(screen.getByText(/longer than usual/)).toBeVisible();
    up = true;
    await vi.advanceTimersByTimeAsync(2000);
    vi.useRealTimers();
    expect(await screen.findByRole('checkbox', { name: 'English' })).toBeVisible();
  });

  it('walks from a new project to recording, and keeps later steps locked', async () => {
    serve({
      'POST /api/project': { project_id: 1 },
      'GET /api/preflight': { ok: true, summary: 'All good.', results: [] },
    });
    render(App);
    await press(/Teach your own/);
    await user.type(await screen.findByLabelText('Project name'), 'Robot');
    await press(/Let's go/);
    await press(/Let's record/);
    const title = await screen.findByRole('heading', { name: "Let's record!" });
    await waitFor(() => expect(title).toHaveFocus());
    expect(button('Record')).toHaveAttribute('aria-current', 'step');
    expect(button('Teach')).toBeDisabled();
  });

  it('unlocks every step for a project that already has recordings', async () => {
    serve({
      'GET /api/project': { project_id: 1, name: 'Robot', language_code: 'hu', clip_count: 4 },
    });
    render(App);
    await press(/Teach your own/);
    await press(/Continue “Robot”/);
    await press('Try');
    expect(await screen.findByText(/see what the computer understands/)).toBeVisible();
    expect(get(project)).toEqual({ project_id: 1, name: 'Robot', language_code: 'hu' });
    advancedMode.set(true);
    expect(await screen.findByText(/"language_code":"hu"/)).toBeVisible();
  });

  it('says so when the server drops out, and recovers', async () => {
    const { routes } = serve();
    render(App);
    await screen.findByRole('checkbox', { name: 'English' });
    routes['GET /api/health'] = offline;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { health } = await import('../src/lib/api.js');
    await health().catch(() => {});
    expect(await screen.findByText(/Your work is safe/)).toBeVisible();
    routes['GET /api/health'] = { ok: true };
    await vi.advanceTimersByTimeAsync(2000);
    vi.useRealTimers();
    await waitFor(() => expect(screen.queryByText(/Your work is safe/)).toBeNull());
  });

  it('offers help, colours, technical details and credits', async () => {
    const { routes } = serve({ 'GET /api/help-bundle': () => new Response('zip') });
    render(App);
    await press('Help and settings');
    await user.selectOptions(screen.getByLabelText('Colours'), 'dark');
    expect(get(theme)).toBe('dark');
    await user.click(screen.getByLabelText(/technical details/));
    expect(get(advancedMode)).toBe(true);
    await press('Save a help file');
    expect(await screen.findByText('Help file saved.')).toBeInTheDocument();
    routes['GET /api/help-bundle'] = offline;
    await press('Save a help file');
    await waitFor(() => expect(document.querySelector('dialog .error')).not.toBeEmptyDOMElement());
    expect(screen.getByText(/Nunito/)).toBeInTheDocument();
    await press('Close');
    expect(document.querySelector('dialog').open).toBe(false);
  });
});

describe('New project', () => {
  it('starts in the language that was picked', async () => {
    const { calls } = serve({ 'POST /api/project': { project_id: 1 } });
    const events = on('done');
    render(NewProject, { events });
    expect(button(/Let's go/)).toBeDisabled();
    await user.type(screen.getByLabelText('Project name'), ' Robot ');
    await press('Magyar');
    expect(button('Magyar')).toHaveAttribute('aria-pressed', 'true');
    await press(/Let's go/);
    expect(bodyOf(calls, 'POST /api/project')[0]).toMatchObject({
      name: 'Robot',
      language_code: 'hu',
    });
    expect(events.done).toHaveBeenCalled();
  });

  it('finds any language by name, and says when it cannot', async () => {
    serve();
    render(NewProject);
    const search = await screen.findByLabelText(/search every language/);
    await user.type(search, 'polish');
    expect(screen.getByText('Polish')).toBeVisible();
    await user.clear(search);
    await user.type(search, 'Klingon');
    await user.tab();
    expect(screen.getByRole('alert')).toHaveTextContent(/don't know that language/);
  });

  it('can leave the language open, and stays put when starting fails', async () => {
    const { calls } = serve({ 'POST /api/project': () => fail(500, 'disk full') });
    const events = on('done');
    render(NewProject, { events });
    await user.type(screen.getByLabelText('Project name'), 'Robot');
    await user.click(screen.getByLabelText(/figure out the language/));
    await press(/Let's go/);
    expect(await screen.findByRole('alert')).toHaveTextContent('disk full');
    expect(bodyOf(calls, 'POST /api/project')[0].language_code).toBeNull();
    expect(events.done).not.toHaveBeenCalled();
  });

  it('imports a folder, and lists what was left out', async () => {
    const { routes } = serve({
      'POST /api/project': { project_id: 1 },
      'POST /api/import': { imported: 2, issues: ['c.wav: too large'] },
    });
    const events = on('done');
    render(NewProject, { events });
    const pick = () =>
      fireEvent.change(screen.getByTestId('folder'), {
        target: { files: [new File(['x'], 'a.wav')] },
      });
    await pick();
    expect(await screen.findByText('c.wav: too large')).toBeVisible();
    expect(events.done).not.toHaveBeenCalled();
    routes['POST /api/import'] = { imported: 2, issues: [] };
    await pick();
    await waitFor(() => expect(events.done).toHaveBeenCalled());
  });

  it('explains a failed import', async () => {
    serve({ 'POST /api/project': offline });
    render(NewProject);
    await fireEvent.change(screen.getByTestId('folder'), {
      target: { files: [new File(['x'], 'a.wav')] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(/can't reach/);
  });
});

describe('Preflight', () => {
  it('never blocks, whatever it finds', async () => {
    const { routes } = serve({
      'GET /api/preflight': {
        ok: false,
        summary: 'One thing.',
        results: [
          { name: 'Disk space', status: 'fail', detail: '1 GB free', remedy: 'Free some space.' },
        ],
      },
    });
    const events = on('ready', 'back');
    advancedMode.set(true);
    render(Preflight, { events });
    expect(await screen.findByText('Free some space.')).toBeVisible();
    routes['GET /api/preflight'] = offline;
    await press(/Check again/);
    expect(await screen.findByRole('alert')).toHaveTextContent('You can still carry on.');
    await press(/Continue anyway/);
    await press(/Back/);
    expect(events.ready).toHaveBeenCalled();
    expect(events.back).toHaveBeenCalled();
  });
});

describe('Record', () => {
  const good = { clip_id: 3, ok: true, checked: true, issues: [] };

  it('saves the sentence that was read, then moves to the next one', async () => {
    const { calls } = serve({
      'POST /api/clips/analyze': good,
      'POST /api/clips/3/transcript': {},
    });
    render(Record);
    await screen.findByText('First sentence.');
    await speak();
    expect(await screen.findByText('Great recording!')).toBeVisible();
    expect(bodyOf(calls, 'POST /api/clips/3/transcript')[0]).toEqual({ text: 'First sentence.' });
    expect(screen.getByText('Second sentence.')).toBeVisible();
    expect(button(/Next: Check/)).toBeEnabled();
  });

  it('keeps the same sentence when the sound needs another go', async () => {
    serve({
      'POST /api/clips/analyze': { ...good, ok: false, issues: ['Too quiet.'] },
      'POST /api/clips/3/transcript': {},
    });
    render(Record);
    await screen.findByText('First sentence.');
    await speak();
    expect(await screen.findByText('Too quiet.')).toBeVisible();
    expect(screen.getByText('First sentence.')).toBeVisible();
    await press(/Another sentence/);
    expect(screen.getByText('Second sentence.')).toBeVisible();
  });

  it('is honest when a clip could not be checked or sent', async () => {
    const { routes } = serve({
      'POST /api/clips/analyze': { ...good, checked: false },
      'POST /api/clips/3/transcript': {},
    });
    render(Record);
    await speak();
    expect(await screen.findByText(/not checked yet/)).toBeVisible();
    routes['POST /api/clips/analyze'] = offline;
    await speak();
    expect(await screen.findByRole('alert')).toHaveTextContent(/can't reach/);
  });

  it('adds sound files, by picking or dropping, naming each problem', async () => {
    let n = 0;
    serve({
      'POST /api/clips/analyze': () =>
        n++ ? { ...good, ok: false, issues: ['Too quiet.'] } : good,
    });
    render(Record);
    const files = [new File(['a'], 'a.wav'), new File(['b'], 'b.wav')];
    await fireEvent.change(screen.getByTestId('files'), { target: { files } });
    expect(await screen.findByText('1 of 2 files added.')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('b.wav: Too quiet.');
    const drop = button(/Add sound files/);
    await fireEvent.dragOver(drop);
    expect(drop).toHaveClass('over');
    await fireEvent.dragLeave(drop);
    expect(drop).not.toHaveClass('over');
    await fireEvent.drop(drop, { dataTransfer: { files: [files[0]] } });
    expect(await screen.findByText('0 of 1 files added.')).toBeVisible();
  });

  it('offers practice sounds, then unlocks the next step', async () => {
    const { routes } = serve();
    const events = on('next');
    advancedMode.set(true);
    render(Record, { events });
    expect(button(/Next: Check/)).toBeDisabled();
    routes['POST /api/selftest'] = () => {
      routes['GET /api/sufficiency'] = { ...EMPTY, practice_clips: 8 };
      return { message: 'Practice sounds added.' };
    };
    await press(/practice sounds/);
    await press(/Next: Check/);
    expect(events.next).toHaveBeenCalled();
  });

  it('a double press on Stop does not start a second recording', async () => {
    let finish;
    const stop = vi.fn(() => new Promise((resolve) => (finish = resolve)));
    recorder.startRecording.mockResolvedValue({ stop, cancel: vi.fn() });
    const { calls } = serve({
      'POST /api/clips/analyze': good,
      'POST /api/clips/3/transcript': {},
    });
    render(Record);
    await screen.findByText('First sentence.');
    await press('Start recording');
    await user.dblClick(await screen.findByRole('button', { name: 'Stop recording' }));
    finish(new Blob(['x']));
    expect(await screen.findByText('Great recording!')).toBeVisible();
    expect(recorder.startRecording).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    expect(bodyOf(calls, 'POST /api/clips/3/transcript')).toEqual([{ text: 'First sentence.' }]);
  });

  it('explains a blocked microphone', async () => {
    recorder.startRecording.mockRejectedValue({ name: 'NotAllowedError' });
    serve();
    render(Record);
    await press('Start recording');
    expect(await screen.findByRole('alert')).toHaveTextContent(/microphone is blocked/);
  });

  it('stops by itself at 30 seconds, and throws away a take when the person leaves', async () => {
    const stop = vi.fn(async () => new Blob(['x']));
    const cancel = vi.fn();
    recorder.startRecording.mockResolvedValue({ stop, cancel });
    serve({ 'POST /api/clips/analyze': good, 'POST /api/clips/3/transcript': {} });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { unmount } = render(Record);
    await fireEvent.click(button('Start recording'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(stop).toHaveBeenCalledOnce();
    await fireEvent.click(await screen.findByRole('button', { name: 'Start recording' }));
    await vi.advanceTimersByTimeAsync(1000);
    unmount();
    vi.useRealTimers();
    expect(cancel).toHaveBeenCalledOnce();
  });
});

describe('Check', () => {
  const clip = (over) => ({
    id: 1,
    transcript: 'hello',
    is_good: true,
    issues: [],
    practice: false,
    duration_s: 2,
    ...over,
  });

  it('suggests missing words one clip at a time and saves edits on its own', async () => {
    const { calls } = serve({
      'GET /api/clips': {
        clips: [clip(), clip({ id: 2, transcript: '' }), clip({ id: 3, transcript: '' })],
      },
      'POST /api/transcribe/draft': ({ body }) => ({
        available: true,
        text: `words ${body.clip_id}`,
        saved: true,
      }),
      'POST /api/clips/1/transcript': {},
    });
    const events = on('next', 'back');
    advancedMode.set(true);
    render(Check, { events });
    await waitFor(() =>
      expect(screen.getByLabelText('Words for recording 3')).toHaveValue('words 3')
    );
    const words = screen.getByLabelText('Words for recording 1');
    await user.clear(words);
    await user.type(words, 'goodbye');
    await user.tab();
    await waitFor(() =>
      expect(bodyOf(calls, 'POST /api/clips/1/transcript')).toEqual([{ text: 'goodbye' }])
    );
    await press(/^Next/);
    await waitFor(() => expect(events.next).toHaveBeenCalled());
    expect(bodyOf(calls, 'POST /api/clips/1/transcript')).toHaveLength(1); // nothing left to save
  });

  it('stops asking when suggestions do not work here, and can filter to what is missing', async () => {
    const { calls } = serve({
      'GET /api/clips': {
        clips: [clip(), clip({ id: 2, transcript: '' }), clip({ id: 3, transcript: '' })],
      },
      'POST /api/transcribe/draft': { available: false, message: 'Not installed.' },
    });
    render(Check);
    expect(await screen.findByRole('alert')).toHaveTextContent('Not installed.');
    expect(calls.filter((c) => c.key.includes('draft'))).toHaveLength(1);
    await user.click(screen.getByRole('checkbox'));
    expect(screen.queryByLabelText('Words for recording 1')).toBeNull();
    expect(screen.getByLabelText('Words for recording 2')).toBeVisible();
  });

  it('asks before removing a recording', async () => {
    const { calls } = serve({ 'GET /api/clips': { clips: [clip()] }, 'DELETE /api/clips/1': {} });
    render(Check);
    await press('Remove');
    await press(/Keep/);
    expect(calls.some((c) => c.key.startsWith('DELETE'))).toBe(false);
    await press('Remove');
    await user.click(screen.getByText(/^(Yes|Remove it)/));
    await waitFor(() => expect(screen.queryByLabelText('Words for recording 1')).toBeNull());
  });

  it('stays on the screen when saving fails, so no words are lost', async () => {
    serve({
      'GET /api/clips': { clips: [clip()] },
      'POST /api/clips/1/transcript': offline,
      'DELETE /api/clips/1': offline,
    });
    const events = on('next');
    render(Check, { events });
    await user.type(await screen.findByLabelText('Words for recording 1'), '!');
    await press(/^Next/);
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(events.next).not.toHaveBeenCalled();
  });

  it('handles an empty list and a failed one', async () => {
    serve();
    const { unmount } = render(Check);
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(screen.queryByRole('button', { name: /^Next/ })).toBeNull();
    unmount();
    serve({ 'GET /api/clips': offline });
    render(Check);
    expect(await screen.findByRole('alert')).toBeVisible();
  });
});

describe('Teach', () => {
  const fast = () => vi.useFakeTimers({ shouldAdvanceTime: true });
  afterEach(() => vi.useRealTimers());

  it('follows a run to the end, survives an outage, and shows a measured score', async () => {
    const replies = [
      run(),
      offline,
      run({ status: 'done', active: false, done: true, fraction: 1, smartness: 0.83 }),
    ];
    serve({
      'GET /api/sufficiency': READY,
      'POST /api/train': { run_id: 7, plan: PLAN.plan },
      'GET /api/train/7': () => {
        const r = replies.length > 1 ? replies.shift() : replies[0];
        return typeof r === 'function' ? r() : r;
      },
      'GET /api/metrics/7': {
        curve: [{ loss: 2 }, { loss: 1 }, { wer: 0.4 }, { wer: 0.17 }],
        best_val_wer: 0.17,
      },
    });
    fast();
    const events = on('next');
    advancedMode.set(true);
    render(Teach, { events });
    await fireEvent.click(await screen.findByRole('button', { name: /^Teach/ }));
    expect(await screen.findByRole('progressbar', { name: /far/i })).toHaveAttribute(
      'aria-valuenow',
      '40'
    );
    await vi.advanceTimersByTimeAsync(4000);
    expect(await screen.findByRole('progressbar', { name: /smart/i })).toHaveAttribute(
      'aria-valuenow',
      '83'
    );
    expect(await screen.findByRole('img')).toBeVisible();
    await fireEvent.click(button(/^Next/));
    expect(events.next).toHaveBeenCalled();
  });

  it('never shows a practice run as a real score', async () => {
    serve({
      'GET /api/sufficiency': { ...EMPTY, practice_clips: 8 },
      'POST /api/train': { run_id: 7, plan: PLAN.plan },
      'GET /api/train/7': run({
        status: 'done',
        active: false,
        done: true,
        simulated: true,
        smartness: 0.92,
      }),
      'GET /api/metrics/7': { curve: [], best_val_wer: null },
    });
    const { container } = render(Teach);
    await press(/practice/i);
    await screen.findByRole('button', { name: /^Next/ });
    expect(container).not.toHaveTextContent('92');
    expect(container).not.toHaveTextContent('[SIMULATION]');
  });

  it('can stop a run and carry on with it later', async () => {
    let status = run();
    serve({
      'GET /api/sufficiency': READY,
      'GET /api/runs': { runs: [{ id: 7 }] },
      'GET /api/train/7': () => status,
      'POST /api/train/7/cancel': () => {
        status = run({ status: 'cancelled', active: false, resumable: true });
        return {};
      },
      'POST /api/train/7/resume': () => {
        status = run();
        return { run_id: 7, plan: PLAN.plan };
      },
    });
    fast();
    render(Teach);
    await fireEvent.click(await screen.findByRole('button', { name: '⏹ Stop' }));
    await vi.advanceTimersByTimeAsync(2000);
    await fireEvent.click(await screen.findByRole('button', { name: /carry on|continue|resume/i }));
    expect(await screen.findByRole('button', { name: '⏹ Stop' })).toBeEnabled();
  });

  it('points to what is missing: more sound, or words', async () => {
    const { routes } = serve();
    const events = on('record', 'check');
    const { unmount } = render(Teach, { events });
    await press(/record/i);
    expect(events.record).toHaveBeenCalled();
    unmount();
    routes['GET /api/sufficiency'] = { ...READY, needs_words: 2 };
    render(Teach, { events });
    await press(/words/i);
    expect(events.check).toHaveBeenCalled();
  });

  it('explains a refused start and a failed stop', async () => {
    const { routes } = serve({
      'GET /api/sufficiency': READY,
      'POST /api/train': () => fail(409, 'Already teaching.'),
    });
    render(Teach);
    await press(/^Teach/);
    expect(await screen.findByRole('alert')).toHaveTextContent('Already teaching.');
    routes['POST /api/train'] = { run_id: 7, plan: PLAN.plan };
    routes['GET /api/train/7'] = run();
    routes['POST /api/train/7/cancel'] = () => fail(500, 'No.');
    await press(/^Teach/);
    await press('⏹ Stop');
    expect(await screen.findByRole('alert')).toHaveTextContent('No.');
    expect(button('⏹ Stop')).toBeEnabled();
  });

  it('reports where a real model struggles', async () => {
    const { routes } = serve({
      'GET /api/runs': { runs: [{ id: 7 }] },
      'GET /api/train/7': run({
        status: 'done',
        active: false,
        done: true,
        smartness: 0.8,
      }),
      'GET /api/metrics/7': { curve: [], best_val_wer: 0.2 },
      'GET /api/eval/7': {
        available: true,
        simulated: false,
        best_val_wer: 0.2,
        issues: ['x'],
        hardest: [{ reference: 'red bus', hypothesis: 'bread bus', wer: 0.5 }],
        report: { top_substitutions: [{ ref: 'red', hyp: 'bread', count: 2 }] },
      },
    });
    advancedMode.set(true);
    render(Teach);
    await press(/struggle/i);
    expect(await screen.findByText(/red→bread \(2\)/)).toBeVisible();
    routes['GET /api/eval/7'] = offline;
    await press(/struggle/i);
    expect(await screen.findByText(/can't reach/)).toBeVisible();
  });
});

describe('Try', () => {
  const heard = {
    available: true,
    text: 'the red bus',
    srt: '1\n',
    vtt: 'WEBVTT',
    model: { kind: 'trained', run_id: 7 },
  };

  it('asks the model that was just taught, and says so', async () => {
    const { calls } = serve({ 'POST /api/transcribe': heard });
    currentRun.set(run({ done: true, active: false, status: 'done' }));
    render(Try);
    await speak();
    expect(await screen.findByText('the red bus')).toBeVisible();
    expect(calls.find((c) => c.key === 'POST /api/transcribe').body.get('run_id')).toBe('7');
    const { t } = await import('../src/lib/i18n.js');
    expect(screen.getByText(get(t)('try.with_yours'))).toBeVisible();
    await press(/copy/i);
    expect(await screen.findByRole('button', { name: /copied/i })).toBeVisible();
    await press(/captions/i);
    expect(URL.createObjectURL).toHaveBeenCalled();
  });

  it('finds the newest finished run, and never claims a dry export is real', async () => {
    const { calls, routes } = serve({
      'GET /api/runs': {
        runs: [
          { id: 4, status: 'done' },
          { id: 5, status: 'cancelled' },
        ],
      },
      'GET /api/export/formats': {
        formats: [{ fmt: 'gguf', label: 'GGUF', real: false, scaffold: true }],
      },
      'POST /api/export': { real: false, path: '/x', notes: 'dry run' },
      'POST /api/transcribe': { ...heard, model: { kind: 'base' } },
    });
    const { t } = await import('../src/lib/i18n.js');
    advancedMode.set(true);
    const events = on('again');
    render(Try, { events });
    await user.type(await screen.findByLabelText(/words/i), 'bus');
    await speak();
    expect(await screen.findByText(get(t)('try.with_base'))).toBeVisible();
    expect(calls.find((c) => c.key === 'POST /api/transcribe').body.get('hotwords')).toBe('bus');
    await user.click(screen.getByText(get(t)('try.use')));
    expect(await screen.findByText(get(t)('try.export_dry'))).toBeVisible();
    expect(screen.queryByText('/x')).toBeNull();
    routes['POST /api/export'] = { real: true, path: '/models/x', notes: '' };
    await user.click(screen.getByText(get(t)('try.use')));
    expect(await screen.findByText('/models/x')).toBeVisible();
    routes['POST /api/export'] = offline;
    await user.click(screen.getByText(get(t)('try.use')));
    expect(await screen.findByRole('alert')).toBeVisible();
    await user.click(screen.getByText(get(t)('try.make_better')));
    expect(events.again).toHaveBeenCalled();
  });

  it('explains silence and a missing model', async () => {
    const { routes } = serve({ 'POST /api/transcribe': { ...heard, text: '' } });
    const { t } = await import('../src/lib/i18n.js');
    render(Try);
    expect(await screen.findByText(get(t)('try.teach_first'))).toBeVisible();
    await speak();
    expect(await screen.findByText(get(t)('try.heard_nothing'))).toBeVisible();
    routes['POST /api/transcribe'] = { available: false, message: 'No speech model here.' };
    await speak();
    expect(await screen.findByRole('alert')).toHaveTextContent('No speech model here.');
    routes['POST /api/transcribe'] = offline;
    await speak();
    expect(await screen.findByRole('alert')).toHaveTextContent(/can't reach/);
  });
});

describe('Arena', () => {
  const row = (engine, medal, rank) => ({
    engine,
    medal,
    rank,
    elo: 1500,
    wins: 1,
    losses: 0,
    ties: 0,
    mean_wer: 0.1,
    mean_cer: 0.05,
    mean_delta: 0.2,
  });
  const cell = {
    language: 'en',
    voice: 'en',
    tts: 'espeak',
    wer: 0.1,
    cer: 0.05,
    delta_wer: 0.2,
    train_seconds: 3,
  };
  const board = [row('whisper', 'gold', 1), row('w2v', 'silver', 2), row('extra', 'silver', 2)];
  const report = {
    scoreboard: board,
    brackets: [
      { category: 'small', board },
      { category: 'large', board: [row('big', 'gold', 1)] },
    ],
    head_to_head: { whisper: { w2v: 3 }, w2v: { whisper: 1 } },
    clip_extremes: {
      whisper: {
        best: { prompt: 'easy one', wer: 0, tts: 'espeak' },
        worst: { prompt: 'hard one', wer: 1, language: 'hu' },
      },
    },
    per_voice: { whisper: [cell, { ...cell, delta_wer: -0.1, train_seconds: null }] },
    matrix: [1, 2],
  };

  it('offers only what can run, in the default language', async () => {
    serve();
    const events = on('teach');
    render(Arena, { events });
    expect(await screen.findByRole('checkbox', { name: 'Hungarian' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /piper/ })).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'Hungarian' }));
    expect(screen.getByRole('button', { name: /run/i })).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'Hungarian' }));
    const [clips] = screen.getAllByRole('spinbutton');
    await user.clear(clips);
    expect(screen.getByRole('button', { name: /run/i })).toBeDisabled();
    await user.click(screen.getAllByRole('button')[0]);
    expect(events.teach).toHaveBeenCalled();
  });

  it('runs, survives an outage, and shows every tied medal', async () => {
    const replies = [
      { status: 'running', message: 'Cell 1', report: { matrix: [1] }, done: false },
      offline,
      { status: 'done', message: 'Done', report, done: true },
    ];
    const { calls } = serve({
      'POST /api/benchmark': { benchmark_id: 'b1' },
      'GET /api/benchmark/b1': () => {
        const r = replies.shift();
        return typeof r === 'function' ? r() : r;
      },
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { container } = render(Arena);
    await fireEvent.click(await screen.findByRole('button', { name: /run/i }));
    await waitFor(() =>
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
    );
    await vi.advanceTimersByTimeAsync(5000);
    vi.useRealTimers();
    expect((await screen.findAllByRole('table')).length).toBe(4);
    expect(within(container.querySelector('.podium')).getByText('extra')).toBeInTheDocument();
    expect(screen.getByText(/hard one/)).toBeVisible();
    expect(bodyOf(calls, 'POST /api/benchmark')[0]).toMatchObject({
      languages: ['hu'],
      tts: [{ provider: 'espeak', voice: 'en' }],
      train_clips: 6,
    });
  });

  it('picks a running benchmark up again, and can stop it', async () => {
    const { calls, routes } = serve({
      'GET /api/benchmark/b1': { status: 'running', message: 'Cell 1', report: null, done: false },
      'POST /api/benchmark/b1/cancel': () => fail(500, 'No.'),
    });
    benchmark.set({ benchmark_id: 'b1', status: 'running', report: null, total: 2 });
    const { unmount } = render(Arena);
    await press(/stop/i);
    expect(await screen.findByRole('alert')).toHaveTextContent('No.');
    routes['POST /api/benchmark/b1/cancel'] = {};
    await press(/stop/i);
    unmount();
    expect(calls.filter((c) => c.key.endsWith('cancel'))).toHaveLength(2);
  });

  it('can be retried when it does not load, start, or finish', async () => {
    const { routes } = serve({ 'GET /api/benchmark/options': offline });
    render(Arena);
    expect(await screen.findByRole('alert')).toBeVisible();
    routes['GET /api/benchmark/options'] = OPTIONS;
    await press(/again/i);
    routes['POST /api/benchmark'] = () => fail(409, 'Busy.');
    await press(/run/i);
    expect(await screen.findByRole('alert')).toHaveTextContent('Busy.');
    routes['POST /api/benchmark'] = { benchmark_id: 'b1' };
    routes['GET /api/benchmark/b1'] = () => fail(404, 'Gone.');
    await press(/run/i);
    expect(await screen.findByText(/Gone\./)).toBeVisible();
    routes['GET /api/benchmark/b1'] = {
      status: 'done',
      message: '',
      report: { scoreboard: [] },
      done: true,
    };
    await press(/run/i);
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
  });

  it('says so when nothing can run here', async () => {
    serve({
      'GET /api/benchmark/options': {
        ...OPTIONS,
        engines: OPTIONS.engines.map((e) => ({ ...e, available: false })),
      },
    });
    const { container } = render(Arena);
    await screen.findByRole('checkbox', { name: 'English' });
    expect(container.querySelector('.notice')).toBeVisible();
  });
});
