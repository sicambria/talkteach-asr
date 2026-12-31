/**
 * SVG polyline points (viewBox 0 0 100 30) for one metric of a training curve, scaled
 * to its own range. The trainer logs loss and WER in separate rows, so rows without
 * this metric are skipped but still take up their place in time.
 */
export function sparkPoints(curve, key) {
  const rows = curve.map((p, i) => [i, p[key]]).filter(([, v]) => Number.isFinite(v));
  if (rows.length < 2) return '';
  const values = rows.map(([, v]) => v);
  const lo = Math.min(...values);
  const span = Math.max(...values) - lo || 1;
  return rows
    .map(([i, v]) => {
      const x = (i / (curve.length - 1)) * 100;
      const y = 29 - ((v - lo) / span) * 28;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}
