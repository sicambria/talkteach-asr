<script>
  // Screen 1: read a sentence aloud, or add sound files. Each clip is checked right away.
  import { createEventDispatcher, onMount } from 'svelte';
  import {
    analyzeClip,
    getPrompts,
    saveCorrection,
    selfTest,
    sufficiency as fetchSufficiency,
  } from '../lib/api.js';
  import { advancedMode, project, sufficiency } from '../lib/store.js';
  import { t } from '../lib/i18n.js';
  import { focusOnMount } from '../lib/a11y.js';
  import Mascot from '../components/Mascot.svelte';
  import Meter from '../components/Meter.svelte';
  import MicButton from '../components/MicButton.svelte';

  const dispatch = createEventDispatcher();

  // Shown until the real sentences arrive.
  let prompts = ['The big red bus goes fast.', 'My dog likes to jump and play.'];
  let promptIndex = 0;
  $: prompt = prompts[promptIndex % prompts.length];

  let recording = false;
  let readPrompt = ''; // the sentence on screen when recording began: this clip's words
  let result = null;
  let busyText = '';
  let errorMsg = '';
  let note = '';
  let dragOver = false;
  let fileInput;

  const refresh = () =>
    fetchSufficiency().then(
      (r) => sufficiency.set(r),
      () => {}
    );

  onMount(() => {
    refresh();
    getPrompts($project?.language_code, 40).then(
      (r) => {
        if (r.prompts.length && !recording) prompts = r.prompts;
      },
      () => {}
    );
  });

  async function onClip({ detail: blob }) {
    errorMsg = note = '';
    result = null;
    busyText = $t('record.checking');
    try {
      const checked = await analyzeClip(blob);
      // We know what was read, so the words are filled in even when the sound needs a redo.
      await saveCorrection(checked.clip_id, readPrompt);
      if (checked.ok) promptIndex += 1; // otherwise the same sentence stays for another go
      result = checked;
    } catch (e) {
      errorMsg = e.message;
    } finally {
      busyText = '';
      refresh();
    }
  }

  async function addFiles(fileList) {
    const files = [...(fileList ?? [])];
    if (!files.length || busyText) return;
    errorMsg = note = '';
    result = null;
    let ok = 0;
    const problems = [];
    for (const [i, file] of files.entries()) {
      busyText = $t('record.checking_many', { i: i + 1, n: files.length });
      try {
        const r = await analyzeClip(file);
        if (r.ok) ok += 1;
        else problems.push(`${file.name}: ${r.issues.join(' ')}`);
      } catch (e) {
        problems.push(`${file.name}: ${e.message}`);
      }
    }
    busyText = '';
    note = $t('record.added', { ok, n: files.length });
    errorMsg = problems.join('\n');
    refresh();
  }

  async function addPractice() {
    errorMsg = note = '';
    try {
      note = (await selfTest()).message;
      await refresh();
    } catch (e) {
      errorMsg = e.message;
    }
  }

  $: s = $sufficiency;
  $: pct = Math.round((s?.fraction ?? 0) * 100);
  // Any recording is worth checking; the Teach screen explains if more is needed.
  $: hasClips =
    Boolean(s && (s.good_minutes > 0 || s.practice_clips > 0 || s.needs_words > 0)) || result?.ok;
</script>

<section class="screen">
  <Mascot mood={recording ? 'think' : 'happy'} />
  <h1 tabindex="-1" use:focusOnMount>{$t('record.title')}</h1>
  <p>{$t('record.read_prompt')}</p>

  <div class="card prompt" lang={$project?.language_code ?? undefined}>{prompt}</div>
  <button class="ghost small" disabled={recording} on:click={() => (promptIndex += 1)}>
    {$t('record.another')}
  </button>

  <div class="mic-area">
    <MicButton
      bind:recording
      disabled={Boolean(busyText)}
      on:start={() => {
        readPrompt = prompt;
        result = null;
        errorMsg = note = '';
      }}
      on:clip={onClip}
    />
  </div>

  <div role="status">
    {#if busyText}
      <p>{busyText}</p>
    {:else if result}
      <div class="card result" class:good={result.ok}>
        <strong>
          <span aria-hidden="true">{result.ok ? '👍' : '🔁'}</span>
          {!result.ok
            ? $t('record.try_again')
            : result.checked
              ? $t('record.great')
              : $t('record.unchecked')}
        </strong>
        {#if result.issues.length}
          <ul>
            {#each result.issues as issue, i (i)}<li>{issue}</li>{/each}
          </ul>
        {/if}
      </div>
    {:else if note}
      <p>{note}</p>
    {/if}
  </div>
  {#if errorMsg}<p class="error lines" role="alert">{errorMsg}</p>{/if}

  <!-- A real button, so it works by click, keyboard, touch, and drag and drop. -->
  <button
    class="ghost drop"
    class:over={dragOver}
    disabled={Boolean(busyText) || recording}
    on:click={() => fileInput.click()}
    on:dragover|preventDefault={() => (dragOver = true)}
    on:dragleave={() => (dragOver = false)}
    on:drop|preventDefault={(e) => {
      dragOver = false;
      addFiles(e.dataTransfer?.files);
    }}
  >
    {$t('record.drop')}
  </button>
  <input
    bind:this={fileInput}
    type="file"
    accept="audio/*"
    multiple
    hidden
    data-testid="files"
    on:change={(e) => {
      addFiles(e.target.files);
      e.target.value = '';
    }}
  />

  <div class="card">
    <h2>{$t('record.how_much')}</h2>
    <Meter label={$t('record.how_much')} value={pct} />
    {#if s}
      <p>{$t('record.minutes', { good: s.good_minutes, target: s.target_minutes })}</p>
      {#each s.messages as m (m)}<p class="hint">{m}</p>{/each}
    {:else}
      <p class="hint">{$t('record.start_hint')}</p>
    {/if}
  </div>

  <button class="big" disabled={!hasClips || recording} on:click={() => dispatch('next')}>
    {$t('record.next')}
  </button>
  {#if !hasClips}
    <p class="hint">{$t('record.not_ready')}</p>
    <p class="hint">{$t('record.no_mic')}</p>
    <button class="ghost small" disabled={Boolean(busyText)} on:click={addPractice}>
      {$t('record.practice')}
    </button>
  {/if}

  {#if $advancedMode}
    <div class="advanced">
      <h3>{$t('app.advanced')}</h3>
      <p>sufficiency: {JSON.stringify(s)}</p>
      <p>last clip: {JSON.stringify(result)}</p>
    </div>
  {/if}
</section>

<style>
  .prompt {
    font-size: 1.6rem;
    font-weight: 800;
    color: var(--tt-text-primary);
  }

  .mic-area {
    margin: 24px 0;
  }

  .result {
    background: var(--tt-tint-warn);
  }

  .result.good {
    background: var(--tt-tint-good);
  }

  .result ul {
    text-align: left;
    margin: 8px 0 0;
  }

  .lines {
    white-space: pre-line;
  }

  .drop {
    display: block;
    width: 100%;
    margin: 20px 0;
    border-style: dashed;
  }

  .drop.over {
    background: var(--tt-tint-good);
  }
</style>
