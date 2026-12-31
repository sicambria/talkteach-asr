# Accessibility (#37)

Everyone should be able to teach a computer their voice, including people who use a screen reader, do
not use a mouse, are sensitive to motion, or need clear contrast. This page says what is in place, how
it is checked, and what is still open.

## In place

- **Keyboard:** every action is a real button, link or field. Each new screen moves focus to its
  heading. Sound files can be added with a button as well as by dropping them. Wide tables scroll with
  the arrow keys.
- **Screen readers:** progress bars have names and values, results are announced as they arrive, and
  problems are announced at once. Fast-moving visuals, such as the loudness bar, are hidden and
  described in words instead.
- **Colour:** light and dark themes follow the system or the person's choice. Text meets WCAG AA
  (4.5:1) and control edges meet 3:1. No meaning depends on colour alone.
- **Motion:** animation stops when the system asks for reduced motion.
- **Small windows:** every screen works at 375 px without sideways scrolling, and buttons are at least
  44 px high.
- **Words:** labels come from the text catalogue (`I18N.md`), so translations include them.

## How it is checked

| Check | What it covers | Where |
|---|---|---|
| Contrast test | every text and background pair, both themes | `ui/tests/contrast.test.js` |
| axe in a real browser | WCAG 2.2 A/AA and best practices on ten screens, light and dark, phone and desktop | `ui/e2e/journey.spec.js` |
| Keyboard journey | the first steps with the keyboard only | `ui/e2e/journey.spec.js` |
| Svelte and ESLint | missing labels, unreachable handlers | `make ui-check`, `npm run lint` |

All of them run in CI. Automated tools find only part of the problems people meet.

## Still open

- **Testing by people who use assistive technology** (NVDA, VoiceOver, Orca). This matters most, and
  help is very welcome.
- A choice of dyslexia-friendly font and text size. Browser and system zoom already work.
- Support for `prefers-contrast` and right-to-left layouts.
