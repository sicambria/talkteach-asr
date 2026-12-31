<script>
  // Help and settings, in a native <dialog> (focus trap and Escape come for free).
  import { helpBundle } from '../lib/api.js';
  import { download } from '../lib/download.js';
  import { advancedMode, theme } from '../lib/store.js';
  import { t, locale, availableLocales, localeName } from '../lib/i18n.js';
  import Credits from './Credits.svelte';

  let dialog;
  let note = '';
  let failed = false;
  const locales = availableLocales();

  export function open() {
    note = '';
    dialog.showModal();
  }

  async function saveBundle() {
    try {
      download(await helpBundle(), 'talkteach-help.zip');
      failed = false;
      note = $t('help.saved');
    } catch (e) {
      failed = true;
      note = e.message;
    }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="help-title">
  <h2 id="help-title">{$t('help.title')}</h2>

  <label class="field">
    {$t('help.look')}
    <select bind:value={$theme}>
      <option value="auto">{$t('help.auto')}</option>
      <option value="light">{$t('help.light')}</option>
      <option value="dark">{$t('help.dark')}</option>
    </select>
  </label>

  {#if locales.length > 1}
    <label class="field">
      {$t('app.language')}
      <select bind:value={$locale}>
        {#each locales as code (code)}<option value={code}>{localeName(code)}</option>{/each}
      </select>
    </label>
  {/if}

  <label class="check">
    <input type="checkbox" bind:checked={$advancedMode} />
    {$t('help.advanced')}
  </label>

  <h3>{$t('help.stuck')}</h3>
  <p>{$t('help.stuck_text')}</p>
  <button class="ghost small" on:click={saveBundle}>{$t('help.save')}</button>
  <p role="status" class:error={failed}>{note}</p>

  <details>
    <summary>{$t('help.thanks')}</summary>
    <Credits />
  </details>

  <button class="small close" on:click={() => dialog.close()}>{$t('help.close')}</button>
</dialog>

<style>
  dialog {
    width: min(560px, calc(100vw - 32px));
    max-height: calc(100vh - 32px);
    overflow-y: auto;
    border: 0;
    border-radius: var(--tt-radius);
    padding: 24px;
    background: var(--tt-surface);
    color: var(--tt-ink);
  }

  dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }

  .field,
  .check {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 12px 0;
  }

  .field {
    justify-content: space-between;
  }

  .field select {
    max-width: 260px;
  }

  summary {
    cursor: pointer;
    font-weight: 700;
    padding: 8px 0;
  }

  .close {
    margin-top: 16px;
  }
</style>
