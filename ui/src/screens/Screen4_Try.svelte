<script>
  // Screen 4: say something, see what the taught model hears, and take it with you.
  import { createEventDispatcher, onMount } from 'svelte';
  import { exportFormats, exportModel, listRuns, transcribe } from '../lib/api.js';
  import { advancedMode, currentRun } from '../lib/store.js';
  import { download } from '../lib/download.js';
  import { t } from '../lib/i18n.js';
  import { focusOnMount } from '../lib/a11y.js';
  import Mascot from '../components/Mascot.svelte';
  import MicButton from '../components/MicButton.svelte';

  const dispatch = createEventDispatcher();
  const MIME = { srt: 'application/x-subrip', vtt: 'text/vtt', txt: 'text/plain' };

  let runId = null; // the newest finished run
  let result = null; // the last transcription
  let thinking = false;
  let errorMsg = '';
  let copied = false;

  let exporting = false;
  let exported = null;
  let exportError = '';

  // Advanced
  let formats = [];
  let exportFmt = 'ctranslate2'; // the offline default (D-006)
  let capFmt = 'srt';
  let beam = 5;
  let hotwords = '';
  let temperature = null;

  onMount(async () => {
    exportFormats().then(
      (r) => (formats = r.formats),
      () => {}
    );
    if ($currentRun?.done) {
      runId = $currentRun.run_id;
      return;
    }
    await listRuns().then(
      ({ runs }) => (runId = runs.filter((r) => r.status === 'done').at(-1)?.id ?? null),
      () => {}
    );
  });

  async function onClip({ detail: blob }) {
    errorMsg = '';
    thinking = true;
    try {
      const options = { run_id: runId };
      if ($advancedMode) Object.assign(options, { beam_size: beam, hotwords, temperature });
      const r = await transcribe(blob, options);
      if (r.available) result = r;
      else errorMsg = r.message;
    } catch (e) {
      errorMsg = e.message;
    } finally {
      thinking = false;
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(result.text);
      copied = true;
    } catch {
      /* no clipboard permission: the text on screen can still be selected */
    }
  }

  function saveCaptions() {
    const fmt = $advancedMode ? capFmt : 'srt';
    const body = fmt === 'txt' ? result.text : result[fmt];
    download(new Blob([body], { type: `${MIME[fmt]};charset=utf-8` }), `captions.${fmt}`);
  }

  async function useOnMyComputer() {
    exported = null;
    exportError = '';
    exporting = true;
    try {
      exported = await exportModel(runId, $advancedMode ? exportFmt : 'ctranslate2');
    } catch (e) {
      exportError = e.message;
    } finally {
      exporting = false;
    }
  }

  const formatNote = (f) =>
    f.scaffold ? ` ${$t('adv.scaffold')}` : f.real ? '' : ` ${$t('adv.not_here')}`;
</script>

<section class="screen">
  <Mascot mood={thinking ? 'think' : 'cheer'} />
  <h1 tabindex="-1" use:focusOnMount>{$t('try.title')}</h1>
  <p>{$t('try.subtitle')}</p>

  <MicButton
    disabled={thinking}
    on:start={() => {
      result = null;
      errorMsg = '';
      copied = false;
    }}
    on:clip={onClip}
  />

  <div role="status">
    {#if thinking}
      <p>{$t('try.thinking')}</p>
    {:else if result}
      <div class="card">
        {#if result.text}
          <h2>{$t('try.heard')}</h2>
          <p class="heard">{result.text}</p>
        {:else}
          <p>{$t('try.heard_nothing')}</p>
        {/if}
        <p class="hint">
          {result.model.kind === 'trained' ? $t('try.with_yours') : $t('try.with_base')}
        </p>
      </div>
    {/if}
  </div>
  {#if result?.text}
    <div class="row">
      <button class="ghost small" on:click={copy}>
        {copied ? $t('try.copied') : $t('try.copy')}
      </button>
      <button class="ghost small" on:click={saveCaptions}>{$t('try.save_captions')}</button>
    </div>
  {/if}
  {#if errorMsg}<p class="error" role="alert">{errorMsg}</p>{/if}

  <div class="row actions">
    <button disabled={exporting || runId === null} on:click={useOnMyComputer}>
      {exporting ? $t('try.preparing') : $t('try.use')}
    </button>
    <button class="ghost" on:click={() => dispatch('again')}>{$t('try.make_better')}</button>
  </div>
  {#if runId === null}
    <p class="hint">{$t('try.teach_first')}</p>
  {/if}

  <div role="status">
    {#if exported}
      <div class="notice" class:good={exported.real}>
        <p>{exported.real ? $t('try.exported') : $t('try.export_dry')}</p>
        {#if exported.real}<code>{exported.path}</code>{/if}
      </div>
    {/if}
  </div>
  {#if exportError}<p class="error" role="alert">{exportError}</p>{/if}

  {#if $advancedMode}
    <div class="advanced">
      <h3>{$t('app.advanced')}</h3>
      <label>
        {$t('adv.export_format')}
        <select bind:value={exportFmt}>
          {#each formats as f (f.fmt)}<option value={f.fmt}>{f.label}{formatNote(f)}</option>{/each}
        </select>
      </label>
      <label>
        {$t('adv.caption_format')}
        <select bind:value={capFmt}>
          <option value="srt">SubRip (.srt)</option>
          <option value="vtt">WebVTT (.vtt)</option>
          <option value="txt">Text (.txt)</option>
        </select>
      </label>

      <h3>{$t('adv.decode')}</h3>
      <label>
        {$t('adv.beam')}
        <input type="number" min="1" max="10" bind:value={beam} />
      </label>
      <label>
        {$t('adv.hotwords')}
        <input type="text" placeholder={$t('adv.hotwords_hint')} bind:value={hotwords} />
      </label>
      <p>{$t('adv.hotwords_note')}</p>
      <label>
        {$t('adv.temperature')}
        <input
          type="number"
          min="0"
          max="1"
          step="0.1"
          placeholder={$t('adv.auto')}
          bind:value={temperature}
        />
      </label>
      {#if exported}<p>{exported.notes}</p>{/if}
      <p>run: {runId ?? '—'}</p>
    </div>
  {/if}
</section>

<style>
  .heard {
    font-size: 1.6rem;
    font-weight: 800;
    color: var(--tt-ink);
    overflow-wrap: anywhere;
  }

  .actions {
    margin-top: 28px;
  }

  .notice.good {
    background: var(--tt-tint-good);
  }

  code {
    overflow-wrap: anywhere;
  }

  .advanced label {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 12px;
    margin: 8px 0;
  }

  .advanced select,
  .advanced input {
    max-width: 320px;
  }
</style>
