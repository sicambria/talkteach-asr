export default {
  compilerOptions: {
    // The screens still use Svelte 4 syntax, which Svelte 5 supports but announces as
    // deprecated on every line. Hide only that, so real warnings stand out (D-021).
    warningFilter: (warning) => !warning.code.endsWith('_deprecated'),
  },
};
