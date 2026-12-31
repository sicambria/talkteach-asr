<script>
  // The app host: waits for the local server, then shows the Arena (landing view) or the
  // wizard (Record → Check → Teach → Try).
  import { onMount } from 'svelte';
  import { health } from './lib/api.js';
  import { HEALTH_POLL_MS, STEPS } from './lib/constants.js';
  import { advancedMode, online, project } from './lib/store.js';
  import { startTheme } from './lib/theme.js';
  import { t, locale } from './lib/i18n.js';
  import HelpDialog from './components/HelpDialog.svelte';
  import Mascot from './components/Mascot.svelte';

  import Screen0_NewProject from './screens/Screen0_NewProject.svelte';
  import ScreenPreflight from './screens/ScreenPreflight.svelte';
  import Screen1_Record from './screens/Screen1_Record.svelte';
  import Screen2_Check from './screens/Screen2_Check.svelte';
  import Screen3_Teach from './screens/Screen3_Teach.svelte';
  import Screen4_Try from './screens/Screen4_Try.svelte';
  import Screen5_Benchmark from './screens/Screen5_Benchmark.svelte';

  let arena = true;
  let step = 0; // 0 = New project (before the stepper), 1..4 = Record/Check/Teach/Try
  let furthest = 0; // steps already reached stay reachable
  let preflight = false; // the "is everything ready?" gate between New project and Record
  let help;

  // --- Waiting for the local server ---
  // On first launch the window opens before the server is up, so every screen waits for
  // it here instead of each failing on its own. Later outages only show a banner.
  let everOnline = false;
  let slow = false;
  let timer;
  $: if ($online) everOnline = true;
  $: if ($online === false) lookForServer();

  function lookForServer() {
    if (timer) return;
    timer = setInterval(async () => {
      await health().catch(() => {});
      if ($online) {
        clearInterval(timer);
        timer = null;
      }
    }, HEALTH_POLL_MS);
  }

  onMount(() => {
    const stopTheme = startTheme();
    health().catch(() => {}); // sets `online`
    const slowTimer = setTimeout(() => (slow = true), 20_000);
    return () => {
      stopTheme();
      clearInterval(timer);
      clearTimeout(slowTimer);
    };
  });

  $: document.documentElement.lang = $locale === 'qa' ? 'en' : $locale;

  function goTo(n) {
    preflight = false;
    step = n;
    furthest = Math.max(furthest, n);
  }

  function continueProject() {
    furthest = STEPS.length;
    goTo(1);
  }
</script>

<header class="topbar">
  <span class="brand"><Mascot mood="wave" size={32} /> TalkTeach</span>

  <nav class="dest" aria-label={$t('app.sections')}>
    <button
      class="small tab"
      aria-current={arena ? 'page' : undefined}
      on:click={() => (arena = true)}
    >
      {$t('app.arena')}
    </button>
    <button
      class="small tab"
      aria-current={arena ? undefined : 'page'}
      on:click={() => (arena = false)}
    >
      {$t('app.wizard')}
    </button>
  </nav>

  <button
    class="ghost small"
    on:click={() => help.open()}
    aria-label={$t('app.help')}
    title={$t('app.help')}
  >
    <span aria-hidden="true">⚙</span>
  </button>
</header>

{#if !arena && step >= 1}
  <nav aria-label={$t('app.steps')}>
    <ol class="stepper">
      {#each STEPS as key, i (key)}
        {@const n = i + 1}
        <li>
          <button
            class="small step"
            class:done={furthest > n && step !== n}
            disabled={n > furthest}
            on:click={() => goTo(n)}
            aria-current={step === n ? 'step' : undefined}
          >
            <span class="dot" aria-hidden="true">{furthest > n && step !== n ? '✓' : n}</span>
            <span class="label">{$t(key)}</span>
          </button>
        </li>
      {/each}
    </ol>
  </nav>
{/if}

<div role="status">
  {#if everOnline && $online === false}<p class="notice lost">{$t('app.lost')}</p>{/if}
</div>

<main>
  {#if !everOnline}
    <section class="screen" role="status">
      <Mascot mood="think" />
      <h1>{$t('app.connecting')}</h1>
      <p>{slow ? $t('app.still_connecting') : $t('app.connecting_hint')}</p>
    </section>
  {:else if arena}
    <Screen5_Benchmark on:teach={() => (arena = false)} />
  {:else if preflight}
    <ScreenPreflight on:ready={() => goTo(1)} on:back={() => (preflight = false)} />
  {:else if step === 0}
    <Screen0_NewProject on:done={() => (preflight = true)} on:continue={continueProject} />
  {:else if step === 1}
    <Screen1_Record on:next={() => goTo(2)} />
  {:else if step === 2}
    <Screen2_Check on:next={() => goTo(3)} on:back={() => goTo(1)} />
  {:else if step === 3}
    <Screen3_Teach on:next={() => goTo(4)} on:record={() => goTo(1)} on:check={() => goTo(2)} />
  {:else}
    <Screen4_Try on:again={() => goTo(1)} on:teach={() => goTo(3)} />
  {/if}

  {#if $advancedMode && !arena && $project}
    <div class="advanced project">
      <h3>{$t('app.advanced')}</h3>
      {JSON.stringify($project)}
    </div>
  {/if}
</main>

<HelpDialog bind:this={help} />

<style>
  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px 16px;
    padding: 10px 20px;
    background: var(--tt-surface);
    box-shadow: var(--tt-shadow);
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 1.4rem;
    font-weight: 900;
    color: var(--tt-text-primary);
  }

  .dest {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .tab {
    background: var(--tt-surface-2);
    color: var(--tt-ink);
    box-shadow: none;
  }

  .tab[aria-current] {
    background: var(--tt-accent);
    color: var(--tt-on-fill);
  }

  .stepper {
    display: flex;
    justify-content: center;
    gap: 8px;
    list-style: none;
    padding: 0 12px;
    margin: 16px 0 0;
  }

  .step {
    display: flex;
    align-items: center;
    gap: 8px;
    background: var(--tt-surface-2);
    color: var(--tt-ink);
    box-shadow: none;
    border-radius: 999px;
  }

  .step.done {
    background: var(--tt-happy);
    color: var(--tt-on-fill);
  }

  .step[aria-current] {
    background: var(--tt-sun);
    color: var(--tt-on-fill);
  }

  .lost {
    max-width: 720px;
    margin: 16px auto 0;
  }

  .project {
    max-width: 720px;
    margin: 0 auto 40px;
  }

  @media (max-width: 560px) {
    /* Brand and gear share the first row; the two sections get the second. */
    .dest {
      order: 1;
      width: 100%;
    }

    /* Hidden from view only: screen readers still need the name. */
    .step:not([aria-current]) .label {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }
</style>
