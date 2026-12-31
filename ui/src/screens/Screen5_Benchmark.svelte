<script>
  // The Arena: pick languages, voices and engines, run every combination on the same
  // sentences, and see them ranked.
  import { createEventDispatcher, onDestroy, onMount } from 'svelte';
  import {
    OfflineError,
    benchmarkStatus,
    cancelBenchmark,
    getBenchmarkOptions,
    startBenchmark,
  } from '../lib/api.js';
  import { benchmark } from '../lib/store.js';
  import { BENCH_POLL_MS } from '../lib/constants.js';
  import { t } from '../lib/i18n.js';
  import ScrollX from '../components/ScrollX.svelte';
  import Podium from '../components/Podium.svelte';
  import Scoreboard from '../components/Scoreboard.svelte';
  import HeadToHeadGrid from '../components/HeadToHeadGrid.svelte';
  import Meter from '../components/Meter.svelte';

  const dispatch = createEventDispatcher();
  const f3 = (x) => (x == null ? '—' : x.toFixed(3));

  let options = null; // { tts, engines, languages, default_language, defaults }
  let langPick = [];
  let ttsPick = [];
  let enginePick = [];
  let trainClips = 6;
  let evalClips = 6;

  let benchId = null;
  let status = ''; // '' | running | done | cancelled | failed
  let message = '';
  let report = null;
  let total = 0; // combinations in the run on screen
  let errorMsg = '';
  let timer;
  let gone = false;

  async function load() {
    errorMsg = '';
    try {
      const o = await getBenchmarkOptions();
      // Everything that can run is ticked, in one language, so a first try is one press.
      const codes = o.languages.map((l) => l.code);
      langPick = [codes.includes(o.default_language) ? o.default_language : codes[0]];
      ttsPick = o.tts.filter((v) => v.available).map((v) => v.provider);
      enginePick = o.engines.filter((e) => e.available).map((e) => e.name);
      trainClips = o.defaults.train_clips;
      evalClips = o.defaults.eval_clips;
      options = o;
    } catch (e) {
      errorMsg = e.message;
    }
  }

  onMount(async () => {
    await load();
    // Pick up a run that kept going while another screen was open.
    if ($benchmark && !gone) {
      ({ benchmark_id: benchId, status, report, total } = $benchmark);
      if (status === 'running') tick();
    }
  });

  onDestroy(() => {
    gone = true;
    clearTimeout(timer);
  });

  async function tick() {
    try {
      const r = await benchmarkStatus(benchId);
      if (gone) return;
      ({ status, message, report } = r);
      benchmark.set({ benchmark_id: benchId, status, report, total });
      if (r.done) return;
    } catch (e) {
      if (gone) return;
      if (!(e instanceof OfflineError)) {
        status = 'failed';
        errorMsg = e.message;
        return;
      }
    }
    timer = setTimeout(tick, BENCH_POLL_MS);
  }

  async function run() {
    errorMsg = '';
    report = null;
    status = 'running';
    message = $t('arena.starting');
    total = comboCount;
    try {
      const res = await startBenchmark({
        languages: langPick,
        tts: options.tts
          .filter((v) => ttsPick.includes(v.provider))
          .map(({ provider, voice }) => ({ provider, voice })),
        engines: options.engines
          .filter((e) => enginePick.includes(e.name))
          .map(({ name, category, plan }) => ({ name, category, plan })),
        train_clips: trainClips,
        eval_clips: evalClips,
      });
      benchId = res.benchmark_id;
      await tick();
    } catch (e) {
      status = 'failed';
      errorMsg = e.message;
    }
  }

  async function stop() {
    try {
      await cancelBenchmark(benchId);
      message = $t('arena.stopping');
    } catch (e) {
      errorMsg = e.message;
    }
  }

  $: running = status === 'running';
  $: comboCount = langPick.length * ttsPick.length * enginePick.length;
  $: clipsOk = [trainClips, evalClips].every((n) => Number.isInteger(n) && n >= 1 && n <= 50);
  $: nothingAvailable =
    options && (!options.tts.some((v) => v.available) || !options.engines.some((e) => e.available));
  $: board = report?.scoreboard ?? [];
  $: cellsDone = report?.matrix?.length ?? 0;
  // Fairness groups: a small CPU model is never ranked against a large GPU one.
  $: brackets = report?.brackets ?? [{ category: 'default', board }];
  $: extremes = Object.entries(report?.clip_extremes ?? {});
  $: perVoice = Object.entries(report?.per_voice ?? {});
</script>

<section class="arena">
  <h1>{$t('arena.title')}</h1>
  <p>{$t('arena.sub')}</p>
  <button class="ghost small" on:click={() => dispatch('teach')}>{$t('arena.teach_link')}</button>

  {#if errorMsg}<p class="error" role="alert">{errorMsg}</p>{/if}

  {#if !options}
    {#if errorMsg}
      <button on:click={load}>{$t('arena.retry')}</button>
    {:else}
      <p role="status">{$t('arena.loading')}</p>
    {/if}
  {:else}
    {#if nothingAvailable}<p class="notice">{$t('arena.none_available')}</p>{/if}
    <div class="card picker">
      <fieldset disabled={running}>
        <legend>{$t('arena.languages')}</legend>
        {#each options.languages as l (l.code)}
          <label><input type="checkbox" bind:group={langPick} value={l.code} /> {l.name}</label>
        {/each}
      </fieldset>

      <fieldset disabled={running}>
        <legend>{$t('arena.voices')}</legend>
        {#each options.tts as v (v.provider)}
          <label>
            <input
              type="checkbox"
              bind:group={ttsPick}
              value={v.provider}
              disabled={!v.available}
            />
            <span>
              {v.provider}
              {#if !v.available}<span class="hint" title={v.detail}>
                  ({$t('arena.unavailable')})
                </span>{/if}
            </span>
          </label>
        {/each}
        <p class="hint">{$t('arena.voices_note')}</p>
      </fieldset>

      <fieldset disabled={running}>
        <legend>{$t('arena.engines')}</legend>
        {#each options.engines as e (e.name)}
          <label>
            <input type="checkbox" bind:group={enginePick} value={e.name} disabled={!e.available} />
            <span>
              {e.label}
              {#if !e.available}<span class="hint" title={e.detail}>
                  ({$t('arena.unavailable')})
                </span>{/if}
            </span>
          </label>
        {/each}
      </fieldset>

      <fieldset disabled={running}>
        <legend>{$t('arena.sentences')}</legend>
        <label class="num">
          {$t('arena.for_training')}
          <input type="number" min="1" max="50" bind:value={trainClips} />
        </label>
        <label class="num">
          {$t('arena.for_scoring')}
          <input type="number" min="1" max="50" bind:value={evalClips} />
        </label>
      </fieldset>
    </div>

    {#if running}
      <Meter label={$t('arena.title')} value={total ? Math.round((cellsDone / total) * 100) : 0} />
      <p role="status">{message} {$t('arena.progress', { done: cellsDone, n: total })}</p>
      <button class="ghost" on:click={stop}>{$t('arena.stop')}</button>
    {:else}
      <button class="big" on:click={run} disabled={!comboCount || !clipsOk}>
        {$t('arena.run', { n: comboCount })}
      </button>
      <p role="status">{comboCount ? message : $t('arena.pick')}</p>
    {/if}
  {/if}

  {#if board.length}
    {#if brackets.length > 1}<p>{$t('arena.brackets')}</p>{/if}

    {#each brackets as bk (bk.category)}
      {#if brackets.length > 1}<h2>{$t('arena.bracket', { name: bk.category })}</h2>{/if}
      <Podium board={bk.board} />
      <div class="card">
        <h2>{$t('arena.leaderboard')}</h2>
        <Scoreboard board={bk.board} />
      </div>
    {/each}

    <div class="card">
      <h2>{$t('arena.head_to_head')}</h2>
      <HeadToHeadGrid grid={report.head_to_head} />
    </div>

    {#if extremes.length}
      <div class="card">
        <h2>{$t('arena.extremes')}</h2>
        <div class="extremes">
          {#each extremes as [engine, ex] (engine)}
            <div class="ex">
              <strong>{engine}</strong>
              {#each [['arena.easiest', ex.best], ['arena.hardest', ex.worst]] as [key, clip] (key)}
                <p>
                  <b>{$t(key)}:</b> “{clip.prompt}” · WER {f3(clip.wer)}
                  ({clip.language ?? clip.tts})
                </p>
              {/each}
            </div>
          {/each}
        </div>
      </div>
    {/if}

    {#if perVoice.length}
      <div class="card">
        <h2>{$t('arena.breakdown')}</h2>
        <ScrollX label={$t('arena.breakdown')}>
          <table>
            <thead>
              <tr>
                {#each ['Engine', 'Lang', 'Voice', 'WER', 'CER', 'Δ vs base', 'Train (s)'] as h (h)}
                  <th scope="col">{h}</th>
                {/each}
              </tr>
            </thead>
            <tbody>
              {#each perVoice as [engine, rows] (engine)}
                {#each rows as c, i (i)}
                  <tr>
                    <th scope="row">{engine}</th>
                    <td>{c.language ?? '—'}</td>
                    <td>{c.voice ?? c.tts}</td>
                    <td>{f3(c.wer)}</td>
                    <td>{f3(c.cer)}</td>
                    <td class:good={c.delta_wer > 0}>
                      {c.delta_wer > 0 ? '+' : ''}{f3(c.delta_wer)}
                    </td>
                    <td>{c.train_seconds?.toFixed(1) ?? '—'}</td>
                  </tr>
                {/each}
              {/each}
            </tbody>
          </table>
        </ScrollX>
      </div>
    {/if}

    <p class="hint">{$t('arena.truth')}</p>
  {:else if status === 'done'}
    <p>{$t('arena.nothing')}</p>
  {/if}
</section>

<style>
  .arena {
    max-width: 920px;
    margin: 0 auto;
    padding: 24px 20px 56px;
    text-align: center;
  }

  .picker {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 18px;
    text-align: left;
  }

  fieldset {
    border: 0;
    padding: 0;
    margin: 0;
    min-width: 0;
  }

  legend {
    padding: 0;
    margin-bottom: 4px;
    font-weight: 800;
    color: var(--tt-text-primary);
  }

  label {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
  }

  .num {
    justify-content: space-between;
  }

  .num input {
    width: 84px;
    padding: 6px 10px;
  }

  .extremes {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 12px;
    text-align: left;
  }

  .ex {
    background: var(--tt-surface-2);
    border-radius: 14px;
    padding: 12px;
  }

  .ex p {
    margin: 6px 0 0;
  }

  table {
    width: 100%;
    font-size: 0.95rem;
  }

  th,
  td {
    padding: 7px 9px;
    text-align: left;
    border-bottom: 1px solid var(--tt-line-soft);
  }

  td.good {
    color: var(--tt-text-good);
    font-weight: 700;
  }
</style>
