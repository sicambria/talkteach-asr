<script>
  // Screen 2: listen to each recording and check its words. Edits save by themselves.
  import { createEventDispatcher, onDestroy, onMount } from 'svelte';
  import {
    clipAudioUrl,
    deleteClip,
    listClips,
    saveCorrection,
    transcribeDraft,
  } from '../lib/api.js';
  import { advancedMode, project } from '../lib/store.js';
  import { t } from '../lib/i18n.js';
  import { focusOnMount } from '../lib/a11y.js';
  import Mascot from '../components/Mascot.svelte';

  const dispatch = createEventDispatcher();

  let clips = []; // { id, n, text, saved (words on the server), state, ... }
  let loading = true;
  let errorMsg = '';
  let onlyMissing = false;
  let asking = null; // the clip whose "Remove for good?" is showing
  let gone = false;

  // clip.state: '' | 'drafting' | 'saving'
  const poke = () => (clips = clips);
  const words = (clip) => clip.text.trim();

  onMount(async () => {
    try {
      clips = (await listClips()).clips.map((c, i) => ({
        ...c,
        n: i + 1,
        text: c.transcript,
        saved: c.transcript,
        state: '',
      }));
    } catch (e) {
      errorMsg = e.message;
    } finally {
      loading = false;
    }
    // One at a time: each draft uses the whole speech model.
    for (const clip of clips) {
      if (gone) return;
      if (clip.is_good && !words(clip) && !(await suggest(clip))) break;
    }
  });

  onDestroy(() => (gone = true));

  /** Fill in suggested words. Returns false if suggestions don't work on this computer. */
  async function suggest(clip) {
    const before = clip.text;
    clip.state = 'drafting';
    poke();
    try {
      const r = await transcribeDraft(clip.id);
      if (!r.available) {
        errorMsg = r.message;
        return false;
      }
      if (clip.text === before) clip.text = r.text; // never overwrite fresh typing
      if (r.saved) clip.saved = r.text;
      return true;
    } catch (e) {
      errorMsg = e.message;
      return false;
    } finally {
      clip.state = '';
      poke();
    }
  }

  async function save(clip) {
    const text = clip.text;
    if (text === clip.saved) return true;
    clip.state = 'saving';
    poke();
    try {
      await saveCorrection(clip.id, text);
      clip.saved = text;
      return true;
    } catch (e) {
      errorMsg = e.message;
      return false;
    } finally {
      clip.state = '';
      poke();
    }
  }

  async function remove(clip) {
    asking = null;
    try {
      await deleteClip(clip.id);
      clips = clips.filter((c) => c !== clip);
    } catch (e) {
      errorMsg = e.message;
    }
  }

  async function next() {
    errorMsg = '';
    const saved = await Promise.all(clips.map(save));
    if (saved.every(Boolean)) dispatch('next'); // otherwise stay, so nothing is lost
  }

  $: missing = clips.filter((c) => c.is_good && !c.saved.trim());
  $: if (!missing.length) onlyMissing = false;
  $: shown = onlyMissing ? missing : clips;
</script>

<section class="screen">
  <Mascot mood="think" />
  <h1 tabindex="-1" use:focusOnMount>{$t('check.title')}</h1>

  {#if loading}
    <p role="status">{$t('check.finding')}</p>
  {:else if !clips.length}
    {#if !errorMsg}<p>{$t('check.none')}</p>{/if}
  {:else}
    <p>{$t('check.subtitle')}</p>
    {#if missing.length}
      <div class="notice">
        <p>{$t('check.missing', { n: missing.length })}</p>
        <label>
          <input type="checkbox" bind:checked={onlyMissing} />
          {$t('check.only_missing')}
        </label>
      </div>
    {/if}
  {/if}

  <ul class="clips">
    {#each shown as clip (clip.id)}
      <li class="card">
        <div class="head">
          <strong>{$t('check.recording', { n: clip.n })}</strong>
          <span class="chips" aria-live="polite">
            {#if clip.practice}<span class="chip todo">{$t('check.practice')}</span>{/if}
            {#if !clip.is_good}<span class="chip todo">{$t('check.quality')}</span>{/if}
            {#if clip.state === 'drafting'}
              <span class="chip todo">{$t('check.writing')}</span>
            {:else if clip.state === 'saving'}
              <span class="chip todo">{$t('check.saving')}</span>
            {:else if clip.text !== clip.saved}
              <span class="chip todo">{$t('check.unsaved')}</span>
            {:else if words(clip)}
              <span class="chip">{$t('common.saved')}</span>
            {:else}
              <span class="chip todo">{$t('check.needs_words')}</span>
            {/if}
          </span>
        </div>

        {#if !clip.is_good && clip.issues.length}<p class="hint">{clip.issues.join(' ')}</p>{/if}

        <audio
          controls
          preload="none"
          src={clipAudioUrl(clip.id)}
          aria-label={$t('check.play', { n: clip.n })}
        ></audio>
        <input
          type="text"
          lang={$project?.language_code ?? undefined}
          bind:value={clip.text}
          on:change={() => save(clip)}
          placeholder={$t('check.no_words')}
          aria-label={$t('check.words_for', { n: clip.n })}
        />

        <div class="row">
          {#if asking === clip}
            <span>{$t('check.remove_sure')}</span>
            <button class="small" on:click={() => remove(clip)}>{$t('check.remove_yes')}</button>
            <button class="ghost small" on:click={() => (asking = null)}>{$t('check.keep')}</button>
          {:else}
            {#if !clip.practice}
              <button
                class="ghost small"
                disabled={clip.state !== ''}
                on:click={() => suggest(clip)}
              >
                {$t('check.suggest')}
              </button>
            {/if}
            <button class="ghost small" on:click={() => (asking = clip)}>
              {$t('check.remove')}
            </button>
          {/if}
        </div>
      </li>
    {/each}
  </ul>

  {#if errorMsg}<p class="error" role="alert">{errorMsg}</p>{/if}

  <div class="row">
    <button class="ghost" on:click={() => dispatch('back')}>{$t('check.back_record')}</button>
    {#if clips.length}<button class="big" on:click={next}>{$t('check.next')}</button>{/if}
  </div>

  {#if $advancedMode}
    <div class="advanced">
      <h3>{$t('app.advanced')}</h3>
      {#each clips as c (c.id)}
        <div>#{c.id} · {c.duration_s.toFixed(1)} s · good={c.is_good}</div>
      {/each}
    </div>
  {/if}
</section>

<style>
  .clips {
    list-style: none;
    padding: 0;
    margin: 0;
  }

  .clips li {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .clips input[type='text'] {
    max-width: none;
  }

  .head {
    display: flex;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .hint {
    margin: 0;
    text-align: left;
  }

  audio {
    width: 100%;
    height: 44px;
  }
</style>
