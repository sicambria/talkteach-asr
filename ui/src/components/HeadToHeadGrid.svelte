<script>
  import { t } from '../lib/i18n.js';
  import ScrollX from './ScrollX.svelte';

  // Head-to-head: how many shared clips the row engine transcribed better than
  // the column engine. The diagonal is a dash (an engine doesn't play itself).
  export let grid = {};

  $: engines = Object.keys(grid).sort();
  // Shade a cell by how dominant the win count is, relative to the grid's max.
  $: max = Math.max(
    1,
    ...engines.flatMap((a) => engines.filter((b) => b !== a).map((b) => grid[a]?.[b] ?? 0))
  );
</script>

{#if engines.length >= 2}
  <ScrollX label={$t('arena.head_to_head')}>
    <table class="grid">
      <thead>
        <tr>
          <td></td>
          {#each engines as b (b)}<th scope="col">{b}</th>{/each}
        </tr>
      </thead>
      <tbody>
        {#each engines as a (a)}
          <tr>
            <th scope="row" class="row-label">{a}</th>
            {#each engines as b (b)}
              {#if a === b}
                <td class="self">·</td>
              {:else}
                <td style="--win: {Math.round(((grid[a]?.[b] ?? 0) / max) * 45)}%">
                  {grid[a]?.[b] ?? 0}
                </td>
              {/if}
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
  </ScrollX>
  <p class="hint">{$t('arena.h2h_hint')}</p>
{:else}
  <p class="hint">{$t('arena.h2h_need')}</p>
{/if}

<style>
  .grid {
    border-collapse: collapse;
    font-size: 0.95rem;
  }

  th,
  td {
    padding: 8px 12px;
    text-align: center;
    border: 1px solid var(--tt-line-soft);
    min-width: 56px;
  }

  thead th,
  .row-label {
    color: var(--tt-ink-soft);
    font-weight: 700;
    background: var(--tt-surface-2);
  }

  .row-label {
    text-align: right;
  }

  td {
    font-weight: 700;
    color: var(--tt-ink);
    background: color-mix(in srgb, var(--tt-accent-edge) var(--win, 0%), var(--tt-surface));
  }

  .self {
    color: var(--tt-ink-soft);
    background: var(--tt-surface-2);
  }
</style>
