<script>
  // A friendly face that reacts to what's happening. Decorative: whatever it reacts to
  // is always said in words as well, so screen readers skip it.
  export let mood = 'happy'; // happy | wave | think | cheer | oops
  export let size = 72;

  const FACES = { happy: '🤖', wave: '👋', think: '🤔', cheer: '🎉', oops: '😅' };
</script>

<span class="mascot" style="font-size:{size}px" aria-hidden="true">
  {FACES[mood] ?? FACES.happy}
</span>

<style>
  .mascot {
    display: inline-block;
    line-height: 1;
    margin-bottom: 10px;
    animation: bob 2.4s ease-in-out infinite;
  }

  @keyframes bob {
    50% {
      transform: translateY(-5px) rotate(2deg);
    }
  }
</style>
