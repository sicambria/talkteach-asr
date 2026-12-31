<script>
  // Top three engines by ELO: silver, gold, bronze, with gold tallest in the middle.
  // Engines that tie share a step (the server decides the medals).
  export let board = [];

  const EMOJI = { gold: '🥇', silver: '🥈', bronze: '🥉' };

  $: steps = ['silver', 'gold', 'bronze']
    .map((medal) => ({ medal, rows: board.filter((r) => r.medal === medal) }))
    .filter((s) => s.rows.length);
</script>

<!-- The leaderboard right below holds the same facts as a table. -->
<div class="podium" aria-hidden="true">
  {#each steps as { medal, rows } (medal)}
    <div class="step">
      <div class="medal">{EMOJI[medal]}</div>
      {#each rows as r (r.engine)}<div class="engine">{r.engine}</div>{/each}
      <div class="elo">{rows[0].elo} ELO</div>
      <div class="block {medal}"></div>
    </div>
  {/each}
</div>

<style>
  .podium {
    display: flex;
    align-items: flex-end;
    justify-content: center;
    gap: 14px;
    margin: 10px 0 24px;
  }

  .step {
    flex: 0 1 150px;
    min-width: 0;
    text-align: center;
  }

  .medal {
    font-size: 2.4rem;
    line-height: 1;
  }

  .engine {
    font-weight: 800;
    overflow-wrap: anywhere;
  }

  .elo {
    color: var(--tt-ink-soft);
    font-size: 0.95rem;
    margin-bottom: 8px;
  }

  .block {
    border-radius: var(--tt-radius) var(--tt-radius) 0 0;
    background: var(--tt-line);
  }

  .silver {
    height: 80px;
  }

  .gold {
    height: 120px;
    background: var(--tt-sun);
  }

  .bronze {
    height: 56px;
    background: var(--tt-primary-edge);
  }
</style>
