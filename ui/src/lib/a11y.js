/**
 * Svelte action: move keyboard focus here when the element appears.
 *
 * Used on each screen's `<h1 tabindex="-1">`, so that when the wizard swaps screens,
 * keyboard and screen-reader users start at the top of the new one instead of losing
 * their place. It happens at once: waiting a frame could take focus from someone who has
 * already started typing.
 */
export function focusOnMount(node) {
  node.focus();
}
