<script>
  // A labelled progress bar that screen readers can read too.
  export let label;
  export let value = 0; // 0..100
  export let smart = false; // the warm "how smart" colours
</script>

<div
  class="meter"
  class:smart
  role="progressbar"
  aria-label={label}
  aria-valuemin="0"
  aria-valuemax="100"
  aria-valuenow={value}
>
  <div class="fill" style="width:{value}%"></div>
</div>

<style>
  .meter {
    width: 100%;
    max-width: 560px;
    height: 24px;
    background: var(--tt-surface-2);
    border: 2px solid var(--tt-line);
    border-radius: 999px;
    overflow: hidden;
    margin: 12px auto;
  }

  .fill {
    height: 100%;
    background: linear-gradient(90deg, var(--tt-accent), var(--tt-happy));
    border-radius: 999px;
    transition: width 0.4s ease;
  }

  .smart .fill {
    background: linear-gradient(90deg, var(--tt-sun), var(--tt-primary));
  }
</style>
