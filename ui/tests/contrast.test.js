// Every text/background pair the UI uses must meet WCAG AA in both themes. This reads
// the real stylesheet, so changing a colour is checked automatically.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/styles.css', 'utf8');
const tokens = (selector) => {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf('\n}', start));
  return Object.fromEntries(
    [...body.matchAll(/--tt-([\w-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]])
  );
};
const light = tokens(':root');
const themes = { light, dark: { ...light, ...tokens(":root[data-theme='dark']") } };

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const SURFACES = ['bg', 'surface', 'surface-2'];
const TINTS = ['tint-good', 'tint-warn', 'tint-bad'];
const text = [
  ...[...SURFACES, ...TINTS].flatMap((bg) => [
    ['ink', bg],
    ['ink-soft', bg],
  ]),
  ...SURFACES.flatMap((bg) => [
    ['text-primary', bg],
    ['text-bad', bg],
    ['text-good', bg],
  ]),
  ['text-good', 'tint-good'],
  ...['primary', 'accent', 'happy', 'oops', 'sun'].map((bg) => ['on-fill', bg]),
  ['on-disabled', 'disabled'],
  ['panel-ink', 'panel'],
  ['panel-title', 'panel'],
  ['accent', 'panel'],
];
const controls = [...SURFACES, 'panel']
  .map((bg) => ['line', bg])
  .concat(SURFACES.map((bg) => ['focus', bg]));

describe.each(Object.entries(themes))('%s theme', (_name, c) => {
  it.each(text)('text %s on %s is at least 4.5:1', (fg, bg) => {
    expect(ratio(c[fg], c[bg])).toBeGreaterThanOrEqual(4.5);
  });
  it.each(controls)('control edge %s on %s is at least 3:1', (fg, bg) => {
    expect(ratio(c[fg], c[bg])).toBeGreaterThanOrEqual(3);
  });
});

it('components take every colour from a token', () => {
  const files = import.meta.glob('../src/**/*.svelte', {
    query: '?raw',
    import: 'default',
    eager: true,
  });
  const raw = Object.entries(files).filter(([, s]) =>
    /#[0-9a-f]{3,8}\b(?=[;,)\s])/i.test(s.split('<style>')[1] ?? '')
  );
  expect(raw.map(([f]) => f)).toEqual([]);
});
