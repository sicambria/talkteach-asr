<script>
  // Screen 0: name the project and pick a language, or carry on with an earlier one.
  import { createEventDispatcher, onMount } from 'svelte';
  import { createProject, currentProject, getLanguages, importData } from '../lib/api.js';
  import { project } from '../lib/store.js';
  import { t } from '../lib/i18n.js';
  import { focusOnMount } from '../lib/a11y.js';
  import Mascot from '../components/Mascot.svelte';

  const dispatch = createEventDispatcher();

  // Common languages, in their own words. No flags: a flag is a country, not a language.
  const QUICK = [
    { code: 'en', label: 'English' },
    { code: 'es', label: 'Español' },
    { code: 'fr', label: 'Français' },
    { code: 'de', label: 'Deutsch' },
    { code: 'hu', label: 'Magyar' },
    { code: 'it', label: 'Italiano' },
    { code: 'ro', label: 'Română' },
  ];

  let name = '';
  let languageCode = 'en';
  let detect = false; // "let it figure out": we send null
  let busy = false;
  let importing = false;
  let errorMsg = '';
  let importNote = '';
  let importIssues = [];
  let earlier = null; // a project that already has recordings
  let fileInput;

  let languages = []; // [{ code, name }]: every supported language
  let query = '';
  let unknown = false;

  onMount(() => {
    // Both are extras: the form works without them.
    getLanguages().then(
      (r) => (languages = r.languages),
      () => {}
    );
    currentProject().then(
      (p) => {
        if (p.clip_count > 0) {
          earlier = p;
          name ||= p.name;
          detect = p.language_code === null;
          languageCode = p.language_code ?? languageCode;
        }
      },
      () => {}
    );
  });

  $: selectedName =
    languages.find((l) => l.code === languageCode)?.name ??
    QUICK.find((l) => l.code === languageCode)?.label ??
    languageCode;

  function applyQuery(final = false) {
    const q = query.trim().toLowerCase();
    const hit = languages.find((l) =>
      [`${l.name} (${l.code})`, l.name, l.code].some((s) => s.toLowerCase() === q)
    );
    if (hit) languageCode = hit.code;
    unknown = final && q !== '' && !hit;
  }

  async function create(title) {
    const language_code = detect ? null : languageCode;
    const { project_id } = await createProject(title, language_code);
    project.set({ project_id, name: title, language_code });
  }

  async function start() {
    errorMsg = '';
    busy = true;
    try {
      await create(name.trim());
      dispatch('done');
    } catch (e) {
      errorMsg = e.message;
    } finally {
      busy = false;
    }
  }

  function carryOn() {
    const { project_id, name: title, language_code } = earlier;
    project.set({ project_id, name: title, language_code });
    dispatch('continue');
  }

  async function importFolder(e) {
    const files = [...e.target.files];
    e.target.value = ''; // the same folder can be picked again
    if (!files.length) return;
    errorMsg = importNote = '';
    importIssues = [];
    importing = true;
    try {
      name = name.trim() || $t('newproject.imported_name');
      await create(name);
      const { imported, issues } = await importData(files);
      importIssues = issues;
      if (imported > 0 && !issues.length) return dispatch('done');
      // Something was left out: stay here so the person can read what and why.
      importNote = $t(issues.length ? 'newproject.imported_some' : 'newproject.imported', {
        n: imported,
        skipped: issues.length,
      });
    } catch (err) {
      errorMsg = err.message;
    } finally {
      importing = false;
    }
  }

  $: canStart = name.trim().length > 0 && !busy && !importing;
</script>

<section class="screen">
  <Mascot mood="wave" />

  {#if earlier}
    <h1 tabindex="-1" use:focusOnMount>{$t('newproject.welcome_back')}</h1>
    <p>{$t('newproject.earlier', { name: earlier.name, n: earlier.clip_count })}</p>
    <button class="big" on:click={carryOn}>
      {$t('newproject.continue', { name: earlier.name })}
    </button>
    <h2 class="again">{$t('newproject.or_new')}</h2>
    <p class="hint">{$t('newproject.keeps', { n: earlier.clip_count })}</p>
  {:else}
    <h1 tabindex="-1" use:focusOnMount>{$t('newproject.title')}</h1>
    <p>{$t('newproject.subtitle')}</p>
  {/if}

  <form class="card stack" on:submit|preventDefault={() => canStart && start()}>
    <label class="field">
      {$t('newproject.name_label')}
      <input
        type="text"
        maxlength="80"
        placeholder={$t('newproject.name_placeholder')}
        bind:value={name}
      />
    </label>

    <label class="check">
      <input type="checkbox" bind:checked={detect} />
      {$t('newproject.figure_out')}
    </label>

    {#if !detect}
      <div class="row" role="group" aria-label={$t('newproject.pick_language')}>
        {#each QUICK as lang (lang.code)}
          <button
            type="button"
            class="ghost small lang"
            lang={lang.code}
            aria-pressed={languageCode === lang.code}
            on:click={() => {
              languageCode = lang.code;
              query = '';
              unknown = false;
            }}
          >
            {lang.label}
          </button>
        {/each}
      </div>

      {#if languages.length}
        <label class="field">
          {$t('newproject.search_more')}
          <input
            type="text"
            list="all-languages"
            bind:value={query}
            on:input={() => applyQuery()}
            on:change={() => applyQuery(true)}
            placeholder={$t('newproject.search_placeholder')}
          />
        </label>
        <datalist id="all-languages">
          {#each languages as l (l.code)}<option value={`${l.name} (${l.code})`}></option>{/each}
        </datalist>
        {#if unknown}<p class="error" role="alert">{$t('newproject.search_none')}</p>{/if}
      {/if}
      <p class="hint" aria-live="polite">
        {$t('newproject.teaching_in')} <strong>{selectedName}</strong>
      </p>
    {/if}

    {#if errorMsg}<p class="error" role="alert">{errorMsg}</p>{/if}

    <button class="big" class:secondary={earlier} disabled={!canStart}>
      {busy ? $t('newproject.starting') : $t('newproject.go')}
    </button>
  </form>

  <input
    bind:this={fileInput}
    type="file"
    webkitdirectory
    multiple
    hidden
    data-testid="folder"
    on:change={importFolder}
  />
  <button class="ghost small" disabled={importing || busy} on:click={() => fileInput.click()}>
    {importing ? $t('newproject.importing') : $t('newproject.import')}
  </button>
  <div role="status">
    {#if importNote}
      <p>{importNote}</p>
      <ul class="issues">
        {#each importIssues as issue, i (i)}<li>{issue}</li>{/each}
      </ul>
    {/if}
  </div>
</section>

<style>
  .again {
    margin-top: 32px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
    max-width: 480px;
    text-align: left;
    font-weight: 700;
  }

  .check {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .lang[aria-pressed='true'] {
    background: var(--tt-sun);
    color: var(--tt-on-fill);
    border-color: var(--tt-on-fill);
  }

  .issues {
    text-align: left;
  }
</style>
