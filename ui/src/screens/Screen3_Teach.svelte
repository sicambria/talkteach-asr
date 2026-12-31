<script>
  // Screen 3: teach the computer from the recordings, and watch how it goes.
  // The run belongs to the server: leaving this screen doesn't stop it, and coming back
  // picks it up again.
  import { createEventDispatcher, onDestroy, onMount } from 'svelte';
  import {
    OfflineError,
    evalReport,
    getPlan,
    listRuns,
    metrics,
    resumeTraining,
    startTraining,
    stopTraining,
    sufficiency as fetchSufficiency,
    trainProgress,
  } from '../lib/api.js';
  import { advancedMode, currentRun, sufficiency } from '../lib/store.js';
  import { TRAIN_POLL_MS } from '../lib/constants.js';
  import { sparkPoints } from '../lib/spark.js';
  import { t } from '../lib/i18n.js';
  import { focusOnMount } from '../lib/a11y.js';
  import Mascot from '../components/Mascot.svelte';
  import Meter from '../components/Meter.svelte';

  const dispatch = createEventDispatcher();

  let run = null; // latest status of the run on screen
  let starting = false;
  let stopping = false;
  let errorMsg = '';
  let timer;
  let gone = false;

  // Advanced mode
  let plan = null;
  let hardware = null;
  let curveData = null;
  let report = null;
  let reportBusy = false;

  onMount(async () => {
    fetchSufficiency().then(
      (r) => sufficiency.set(r),
      () => {}
    );
    getPlan().then(
      (r) => ({ plan, hardware } = r),
      () => {}
    );
    try {
      // Runs are listed oldest first; the last one is the one that matters here.
      const latest = $currentRun?.run_id ?? (await listRuns()).runs.at(-1)?.id;
      if (latest != null && !run && !starting) await watch(latest);
    } catch {
      /* nothing to pick up; a fresh start still works */
    }
  });

  onDestroy(() => {
    gone = true;
    clearTimeout(timer);
  });

  /** Read the run once, then keep reading while it is active. */
  async function watch(runId) {
    clearTimeout(timer);
    try {
      const status = await trainProgress(runId);
      if (gone) return;
      run = status;
      errorMsg = '';
      currentRun.set(status);
    } catch (e) {
      if (gone) return;
      if (!(e instanceof OfflineError)) {
        errorMsg = e.message;
        return;
      }
      // A brief outage: the app shows its banner, and we simply look again.
      timer = setTimeout(watch, TRAIN_POLL_MS, runId);
      return;
    }
    if (run.active) {
      timer = setTimeout(watch, TRAIN_POLL_MS, runId);
    } else {
      stopping = false;
      if (run.done)
        metrics(runId).then(
          (r) => (curveData = r),
          () => {}
        );
    }
  }

  async function begin(startIt) {
    errorMsg = '';
    starting = true;
    curveData = report = null;
    try {
      const r = await startIt();
      plan = r.plan;
      await watch(r.run_id);
    } catch (e) {
      errorMsg = e.message;
    } finally {
      starting = false;
    }
  }

  async function stop() {
    stopping = true;
    try {
      await stopTraining(run.run_id);
    } catch (e) {
      stopping = false;
      errorMsg = e.message;
    }
  }

  async function loadReport() {
    reportBusy = true;
    try {
      report = await evalReport(run.run_id);
    } catch (e) {
      report = { available: false, message: e.message };
    } finally {
      reportBusy = false;
    }
  }

  $: s = $sufficiency;
  $: ready = s?.status === 'ready';
  $: active = run?.active === true;
  $: done = run?.done === true;
  $: pct = Math.round((run?.fraction ?? 0) * 100);
  $: measured = run?.smartness != null && !run.simulated;
  $: smart = Math.round((run?.smartness ?? 0) * 100);
  $: status = !run
    ? ''
    : active
      ? stopping
        ? $t('teach.stopping')
        : run.message || $t('teach.warming')
      : $t(`teach.${run.status}`);
  $: lossPts = sparkPoints(curveData?.curve ?? [], 'loss');
  $: werPts = sparkPoints(curveData?.curve ?? [], 'wer');
</script>

<section class="screen">
  <Mascot mood={active ? 'think' : done ? 'cheer' : run?.status === 'failed' ? 'oops' : 'happy'} />
  <h1 tabindex="-1" use:focusOnMount>{$t('teach.title')}</h1>
  {#if !run}<p>{$t('teach.intro')}</p>{/if}

  {#if run}
    <div class="card">
      <p class="status" role="status">{status}</p>
      {#if active || run.resumable}
        <h2>{$t('teach.how_far')}</h2>
        <Meter label={$t('teach.how_far')} value={pct} />
        <p>{pct}%</p>
      {/if}

      {#if run.simulated && !active}
        <p class="notice">{$t('teach.practice_done')}</p>
      {:else if !run.simulated && (active || measured)}
        <h2>{$t('teach.how_smart')}</h2>
        {#if measured}
          <Meter label={$t('teach.how_smart')} value={smart} smart />
          <p>{$t('teach.smart', { n: smart })}</p>
        {:else}
          <p class="hint">{$t('teach.not_yet')}</p>
        {/if}
      {/if}

      {#if active}
        <button class="ghost" disabled={stopping} on:click={stop}>{$t('teach.stop')}</button>
        <p class="hint">{$t('teach.leave')}</p>
      {/if}
    </div>
  {/if}

  {#if errorMsg}<p class="error" role="alert">{errorMsg}</p>{/if}

  {#if done}
    <button class="big" on:click={() => dispatch('next')}>{$t('teach.next')}</button>
  {/if}

  {#if !active}
    {#if run?.resumable}
      <p>{$t('teach.resume_hint')}</p>
      <button
        class="big"
        disabled={starting}
        on:click={() => begin(() => resumeTraining(run.run_id))}
      >
        {$t('teach.resume')}
      </button>
    {/if}

    {#if ready}
      {#if s.needs_words > 0}
        <div class="notice">
          <p>{$t('teach.needs_words', { n: s.needs_words })}</p>
          <button class="ghost small" on:click={() => dispatch('check')}>
            {$t('teach.add_words')}
          </button>
        </div>
      {/if}
      <div class="again">
        <button
          class:big={!run}
          class:ghost={run}
          disabled={starting}
          on:click={() => begin(startTraining)}
        >
          {run ? $t('teach.teach_again') : $t('teach.teach_btn')}
        </button>
      </div>
    {:else if s}
      <div class="notice">
        <p><strong>{$t('teach.more_needed')}</strong></p>
        {#each s.messages as m (m)}<p>{m}</p>{/each}
        <button class="ghost small" on:click={() => dispatch('record')}>
          {$t('teach.record_more')}
        </button>
      </div>
      {#if s.practice_clips > 0}
        <button
          class="secondary"
          disabled={starting}
          on:click={() => begin(() => startTraining({ practice: true }))}
        >
          {$t('teach.practice')}
        </button>
        <p class="hint">{$t('teach.practice_hint')}</p>
      {/if}
    {/if}
  {/if}

  {#if $advancedMode}
    <div class="advanced">
      <h3>{$t('app.advanced')}</h3>
      {#if plan}
        <dl>
          <dt>{$t('adv.engine')}</dt>
          <dd>{plan.engine}</dd>
          <dt>{$t('adv.model')}</dt>
          <dd>{plan.base_checkpoint}</dd>
          <dt>{$t('adv.precision')}</dt>
          <dd>{plan.precision}</dd>
          <dt>{$t('adv.epochs')}</dt>
          <dd>{plan.epochs}</dd>
          {#if hardware}
            <dt>{$t('adv.hardware')}</dt>
            <dd>
              {[
                hardware.compute,
                hardware.gpu_name,
                hardware.vram_gib && `${hardware.vram_gib} GiB VRAM`,
                hardware.ram_gib && `${hardware.ram_gib} GiB RAM`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </dd>
          {/if}
        </dl>
        {#if plan.rationale.length}
          <p>{$t('adv.why')}</p>
          <ul>
            {#each plan.rationale as reason, i (i)}<li>{reason}</li>{/each}
          </ul>
        {/if}
      {:else}
        <p>{$t('adv.planning')}</p>
      {/if}

      {#if done}
        <h3>{$t('adv.curve')}</h3>
        {#if lossPts || werPts}
          <svg
            viewBox="0 0 100 30"
            preserveAspectRatio="none"
            role="img"
            aria-label={$t('adv.curve_label')}
          >
            {#if lossPts}<polyline class="loss" points={lossPts} />{/if}
            {#if werPts}<polyline class="wer" points={werPts} />{/if}
          </svg>
          <p>
            <span class="loss">— loss</span> <span class="wer">- - WER</span>
            {#if curveData.best_val_wer != null}
              · {$t('adv.best_wer', { n: (curveData.best_val_wer * 100).toFixed(1) })}
            {/if}
          </p>
        {:else}
          <p>{$t('adv.no_curve')}</p>
        {/if}

        {#if !run.simulated}
          <button class="ghost small" on:click={loadReport} disabled={reportBusy}>
            {reportBusy ? $t('adv.checking') : $t('adv.struggles')}
          </button>
        {/if}
        {#if report}
          {#if !report.available}
            <p>{report.message || $t('adv.no_report')}</p>
          {:else}
            {#if report.simulated}
              <p>{$t('adv.simulated')}</p>
            {:else if report.best_val_wer != null}
              <p>
                {$t('adv.held_out', {
                  acc: ((1 - report.best_val_wer) * 100).toFixed(1),
                  wer: (report.best_val_wer * 100).toFixed(1),
                })}
              </p>
            {/if}
            {#if report.issues?.length}<p>{$t('adv.skipped', { n: report.issues.length })}</p>{/if}
            {#if report.hardest?.length}
              <p>{$t('adv.hardest')}</p>
              <ul>
                {#each report.hardest as h, i (i)}
                  <li>
                    {$t('adv.hard_row', {
                      ref: h.reference,
                      hyp: h.hypothesis,
                      n: Math.round(h.wer * 100),
                    })}
                  </li>
                {/each}
              </ul>
            {/if}
            {#if report.report?.top_substitutions?.length}
              <p>
                {$t('adv.confusions')}
                {report.report.top_substitutions
                  .slice(0, 5)
                  .map((x) => `${x.ref}→${x.hyp} (${x.count})`)
                  .join(', ')}
              </p>
            {/if}
          {/if}
        {/if}
      {/if}
      {#if run}<p>run: {JSON.stringify(run)}</p>{/if}
    </div>
  {/if}
</section>

<style>
  .status {
    font-size: 1.2rem;
    font-weight: 800;
    color: var(--tt-text-primary);
  }

  .again {
    margin: 20px 0;
  }

  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 2px 16px;
    margin: 0;
  }

  dt {
    font-weight: 700;
  }

  dd {
    margin: 0;
  }

  svg {
    width: 100%;
    height: 60px;
  }

  polyline {
    fill: none;
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
  }

  polyline.loss {
    stroke: var(--tt-accent);
  }

  polyline.wer {
    stroke: var(--tt-panel-title);
    stroke-dasharray: 4 3; /* told apart by more than colour */
  }

  span.loss {
    color: var(--tt-accent);
  }

  span.wer {
    color: var(--tt-panel-title);
  }
</style>
