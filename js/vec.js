// Kleine Rechenhilfen für Vektoren und Zahlenreihen.
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a) => Math.sqrt(dot(a, a));
export const scale = (a, f) => [a[0] * f, a[1] * f, a[2] * f];
export const unit = (a) => scale(a, 1 / (norm(a) || 1));
export const angleDeg = (a, b) =>
  (Math.acos(Math.min(1, Math.max(-1, dot(a, b) / (norm(a) * norm(b) || 1)))) * 180) / Math.PI;

export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Wert, unter dem der Anteil q der Reihe liegt. */
export function quantile(values, q) {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
}

/** Zieht Mittelwert und gleichmäßige Drift ab. */
export function detrend(values) {
  const n = values.length;
  const mid = (n - 1) / 2;
  let mean = 0;
  for (const v of values) mean += v / n;
  let num = 0;
  let den = 0;
  values.forEach((v, i) => { num += (i - mid) * (v - mean); den += (i - mid) ** 2; });
  const slope = den ? num / den : 0;
  return values.map((v, i) => v - mean - slope * (i - mid));
}

export function correlation(a, b) {
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { ab += a[i] * b[i]; aa += a[i] ** 2; bb += b[i] ** 2; }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

/** Richtung der stärksten Schwankung und ihr Anteil an der gesamten Schwankung (0..1). */
export function mainDirection(vectors) {
  const axes = [0, 1, 2].map((k) => detrend(vectors.map((v) => v[k])));
  const cov = axes.map((p) => axes.map((q) => p.reduce((s, v, i) => s + v * q[i], 0)));
  const total = cov[0][0] + cov[1][1] + cov[2][2];
  if (!total) return { axis: [0, 0, 1], share: 0 };
  let axis = unit(cov[[0, 1, 2].reduce((b, k) => (cov[k][k] > cov[b][b] ? k : b), 0)]);
  for (let i = 0; i < 60; i++) axis = unit(cov.map((row) => dot(row, axis)));
  return { axis, share: dot(cov.map((row) => dot(row, axis)), axis) / total };
}
