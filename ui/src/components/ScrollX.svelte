<script>
  // Lets a wide table scroll sideways inside itself, by touch, mouse or arrow keys.
  export let label;
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div role="region" tabindex="0" aria-label={label}><slot /></div>

<style>
  div {
    overflow-x: auto;
  }
</style>
