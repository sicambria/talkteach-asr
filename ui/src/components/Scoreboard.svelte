<script>
  import { t } from '../lib/i18n.js';
  import ScrollX from './ScrollX.svelte';

  // The full ELO leaderboard table. WER/CER are the ground truth; ELO is the
  // headline. Δ vs base shows how much fine-tuning improved on the raw model.
  export let board = [];

  const EMOJI = { gold: '🥇', silver: '🥈', bronze: '🥉' };
  const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
  const f3 = (x) => (x == null ? '—' : x.toFixed(3));
  const f1 = (x) => (x == null ? '—' : x.toFixed(1));
  const signed = (x) => (x == null ? '—' : `${x >= 0 ? '+' : ''}${x.toFixed(3)}`);
</script>

<ScrollX label={$t('arena.leaderboard')}>
  <table class="board">
    <thead>
      <tr>
        <th scope="col">#</th>
        <th scope="col"><span class="sr-only">Medal</span></th>
        <th scope="col">Engine</th>
        <th scope="col">ELO</th>
        <th scope="col">W-L-T</th>
        <th scope="col">Win%</th>
        <th scope="col">WER</th>
        <th scope="col">CER</th>
        <th scope="col">Δ vs base</th>
        <th scope="col">Train(s)</th>
        <th scope="col">Conds</th>
      </tr>
    </thead>
    <tbody>
      {#each board as r, i (r.engine)}
        <tr class:top={r.medal === 'gold'}>
          <td>{i + 1}</td>
          <td class="medal">
            {#if r.medal}<span role="img" aria-label={r.medal}>{EMOJI[r.medal]}</span>{/if}
          </td>
          <th scope="row" class="engine">{r.engine}</th>
          <td class="elo">{r.elo}</td>
          <td>{r.wins}-{r.losses}-{r.ties}</td>
          <td>{pct(r.win_rate)}</td>
          <td>{f3(r.mean_wer)}</td>
          <td>{f3(r.mean_cer)}</td>
          <td class:good={r.mean_delta_wer > 0}>{signed(r.mean_delta_wer)}</td>
          <td>{f1(r.mean_train_seconds)}</td>
          <td>{r.cells}</td>
        </tr>
      {/each}
      {#if !board.length}
        <tr><td colspan="11" class="empty">{$t('arena.no_rows')}</td></tr>
      {/if}
    </tbody>
  </table>
</ScrollX>

<style>
  .board {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.95rem;
  }

  th,
  td {
    padding: 8px 10px;
    text-align: right;
    white-space: nowrap;
  }

  th:nth-child(3),
  th.engine {
    text-align: left;
  }

  thead th {
    color: var(--tt-ink-soft);
    font-weight: 700;
    border-bottom: 2px solid var(--tt-line-soft);
  }

  tbody tr {
    border-bottom: 1px solid var(--tt-line-soft);
  }

  tr.top {
    background: var(--tt-tint-warn);
  }

  .engine {
    font-weight: 800;
    color: var(--tt-ink);
  }

  .elo {
    font-weight: 800;
    color: var(--tt-text-primary);
  }

  .medal {
    font-size: 1.2rem;
    text-align: center;
  }

  td.good {
    color: var(--tt-text-good);
    font-weight: 700;
  }

  .empty {
    text-align: center;
    color: var(--tt-ink-soft);
    padding: 18px;
  }
</style>
