<script>
  // "Is everything ready?" Runs before recording. Nothing here blocks: a missing
  // microphone, for example, just means adding sound files instead.
  import { createEventDispatcher, onMount } from 'svelte';
  import { preflight } from '../lib/api.js';
  import { advancedMode } from '../lib/store.js';
  import { t } from '../lib/i18n.js';
  import { focusOnMount } from '../lib/a11y.js';
  import Mascot from '../components/Mascot.svelte';

  const dispatch = createEventDispatcher();
  const ICON = { ok: '✅', warn: '⚠️', fail: '⛔' };

  let report = null; // { results: [{name, status, detail, remedy}], ok, summary }
  let loading = true;
  let errorMsg = '';

  async function load() {
    loading = true;
    errorMsg = '';
    try {
      report = await preflight();
    } catch (e) {
      report = null;
      errorMsg = e.message;
    } finally {
      loading = false;
    }
  }

  onMount(load);

  $: allGood = report?.ok === true;
</script>

<section class="screen">
  <Mascot mood={allGood ? 'cheer' : 'think'} />
  <h1 tabindex="-1" use:focusOnMount>{$t('preflight.title')}</h1>
  <p>{$t('preflight.subtitle')}</p>

  <div role="status">
    {#if loading}
      <p>{$t('preflight.checking')}</p>
    {:else if report}
      <div class="card" class:good={allGood}>
        <h2>{allGood ? $t('preflight.ready') : $t('preflight.fix')}</h2>
        <p>{report.summary}</p>
      </div>
    {/if}
  </div>
  {#if errorMsg}
    <div class="card" role="alert">
      <p class="error">{errorMsg}</p>
      <p class="hint">{$t('preflight.error_hint')}</p>
    </div>
  {/if}

  {#if report}
    <ul class="checks">
      {#each report.results as check (check.name)}
        <li class="card {check.status}">
          <span class="icon" aria-hidden="true">{ICON[check.status]}</span>
          <div>
            <strong>{check.name}</strong>
            <span class="sr-only">({$t(`preflight.${check.status}`)})</span>
            <p>{check.detail}</p>
            {#if check.remedy && check.status !== 'ok'}<p class="hint">{check.remedy}</p>{/if}
          </div>
        </li>
      {/each}
    </ul>
  {/if}

  <div class="row">
    <button class="ghost" on:click={() => dispatch('back')}>{$t('common.back')}</button>
    <button class="ghost" disabled={loading} on:click={load}>{$t('preflight.recheck')}</button>
    <button class="big" on:click={() => dispatch('ready')}>
      {allGood ? $t('preflight.go') : $t('preflight.continue')}
    </button>
  </div>

  {#if $advancedMode && report}
    <div class="advanced">
      <h3>{$t('app.advanced')}</h3>
      {JSON.stringify(report)}
    </div>
  {/if}
</section>

<style>
  .good {
    background: var(--tt-tint-good);
  }

  .checks {
    list-style: none;
    padding: 0;
    margin: 0;
  }

  .checks li {
    display: flex;
    gap: 16px;
    text-align: left;
    border-left: 6px solid var(--tt-happy);
  }

  .checks li.warn {
    border-left-color: var(--tt-sun);
  }

  .checks li.fail {
    border-left-color: var(--tt-oops);
  }

  .checks p {
    margin: 4px 0 0;
  }

  .icon {
    font-size: 1.5rem;
  }
</style>
