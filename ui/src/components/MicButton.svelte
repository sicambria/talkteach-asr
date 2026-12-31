<script>
  // The big microphone button. Emits `start`, then `clip` with a WAV Blob.
  import { createEventDispatcher, onDestroy } from 'svelte';
  import { MAX_RECORDING_S } from '../lib/constants.js';
  import { micErrorKey, startRecording } from '../lib/recorder.js';
  import { t } from '../lib/i18n.js';

  export let disabled = false;
  export let recording = false; // bind to react to it

  const dispatch = createEventDispatcher();

  let session = null;
  let starting = false;
  let gone = false;
  let errorKey = '';
  let level = 0; // 0..1, smoothed so the bar doesn't flicker
  let heard = false;
  let seconds = 0;
  let clock;

  function onLevel(loudness) {
    level = Math.min(1, Math.max(level * 0.8, loudness * 2.5));
    if (loudness > 0.05) heard = true;
  }

  async function start() {
    errorKey = '';
    level = 0;
    heard = false;
    seconds = 0;
    starting = true;
    try {
      const s = await startRecording(onLevel);
      if (gone) return s.cancel(); // the person left while the permission prompt was open
      session = s;
    } catch (e) {
      errorKey = micErrorKey(e);
      return;
    } finally {
      starting = false;
    }
    recording = true;
    dispatch('start');
    clock = setInterval(() => {
      seconds += 1;
      if (seconds >= MAX_RECORDING_S) stop();
    }, 1000);
  }

  async function stop() {
    if (!session) return;
    const ending = session;
    session = null;
    clearInterval(clock);
    // Still "recording" until the clip is ready: a double press on Stop would otherwise
    // start a second take, which could be saved with the wrong sentence.
    const blob = await ending.stop();
    recording = false;
    dispatch('clip', blob);
  }

  onDestroy(() => {
    gone = true;
    clearInterval(clock);
    session?.cancel(); // never upload something the person walked away from
  });
</script>

<div class="stack">
  <button
    class="mic"
    class:recording
    disabled={(disabled && !recording) || starting}
    on:click={() => (recording ? stop() : start())}
    aria-label={recording ? $t('mic.stop') : $t('mic.start')}
  >
    <span aria-hidden="true">{recording ? '⏹' : '🎤'}</span>
  </button>
  <span aria-live="polite">
    {recording ? (heard ? $t('mic.hearing') : $t('mic.listening')) : $t('mic.press')}
  </span>

  {#if recording}
    <!-- Fast-moving, so hidden from screen readers; the status above says the same. -->
    <div class="level" aria-hidden="true"><div style="width:{Math.round(level * 100)}%"></div></div>
    <span class="hint">{$t('mic.time', { s: seconds, max: MAX_RECORDING_S })}</span>
  {/if}
  {#if errorKey}
    <p class="error" role="alert">{$t(errorKey)}</p>
  {/if}
</div>

<style>
  .level {
    width: 220px;
    max-width: 80%;
    height: 12px;
    background: var(--tt-surface-2);
    border-radius: 999px;
    overflow: hidden;
  }

  .level div {
    height: 100%;
    background: linear-gradient(90deg, var(--tt-happy), var(--tt-sun), var(--tt-oops));
  }
</style>
