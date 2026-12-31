<script>
  // Third-party credits. The data is generated from docs/architecture/THIRD_PARTY.md by
  // scripts/gen_credits.py, so it always matches the documented licences.
  import credits from '../lib/credits.json';
</script>

<p class="hint">{credits.note}</p>
<ul>
  {#each credits.components as c (c.name)}
    <li><strong>{c.name}</strong>: {c.role} <span class="hint">({c.license})</span></li>
  {/each}
</ul>

<style>
  ul {
    padding-left: 1.2em;
  }

  li {
    margin-bottom: 6px;
  }
</style>
