// Live-Anzeige: Atemkurve, erkannte Wendepunkte und Takt.
const PAST = 24;
const FUTURE = 4;
// Nur Rottöne (für nachts); ein und aus unterscheiden sich auch durch Form und Strich, ✓ und ✗ durch das Zeichen.
const COLORS = { in: '#d84010', out: '#8a2500', curve: '#b83000', grid: '#5c1a00', hit: '#8a2500', miss: '#d84010' };

/**
 * @param curve    [{ t, s }], @param onsets [{ kind, time }], @param tones [{ kind, time }]
 * @param verdicts [{ time, hit }], @param windowSec halbe Breite des Fensters oder null
 */
export function drawChart(canvas, { now, curve, onsets, tones, verdicts, windowSec }) {
  const ratio = devicePixelRatio || 1;
  const { clientWidth: w, clientHeight: h } = canvas;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  const g = canvas.getContext('2d');
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, h);
  const x = (t) => ((t - now + PAST) / (PAST + FUTURE)) * w;
  const visible = (o) => o.time > now - PAST - 2 && o.time < now + FUTURE + 2;

  for (const tone of tones.filter(visible)) {
    if (tone.kind === 'in' && windowSec) {
      g.fillStyle = 'rgba(216, 64, 16, 0.16)';
      g.fillRect(x(tone.time - windowSec), 0, x(tone.time + windowSec) - x(tone.time - windowSec), h);
    }
    g.strokeStyle = COLORS[tone.kind];
    g.globalAlpha = 0.6;
    g.setLineDash(tone.kind === 'in' ? [] : [4, 5]);
    g.beginPath(); g.moveTo(x(tone.time), 0); g.lineTo(x(tone.time), h); g.stroke();
    g.globalAlpha = 1;
  }
  g.setLineDash([]);
  g.strokeStyle = COLORS.grid;
  g.beginPath(); g.moveTo(x(now), 0); g.lineTo(x(now), h); g.stroke();

  const part = curve.filter((p) => p.t > now - PAST);
  if (part.length > 1) {
    const values = part.map((p) => p.s);
    const low = Math.min(...values);
    const span = Math.max(8, Math.max(...values) - low);
    const y = (s) => h - 22 - ((s - low) / span) * (h - 50);
    g.strokeStyle = COLORS.curve;
    g.lineWidth = 2.5;
    g.beginPath();
    part.forEach((p, i) => (i ? g.lineTo(x(p.t), y(p.s)) : g.moveTo(x(p.t), y(p.s))));
    g.stroke();
    g.lineWidth = 1;
    for (const o of onsets.filter((o) => o.time >= part[0].t)) {
      const point = part.find((p) => p.t >= o.time) ?? part.at(-1);
      const up = o.kind === 'in' ? 1 : -1;
      const cx = x(o.time);
      const cy = y(point.s) + up * 10;
      g.fillStyle = COLORS[o.kind];
      g.beginPath(); g.moveTo(cx, cy - up * 7); g.lineTo(cx - 7, cy + up * 6); g.lineTo(cx + 7, cy + up * 6); g.fill();
    }
  }
  g.font = '16px system-ui';
  g.textAlign = 'center';
  for (const v of verdicts.filter(visible)) {
    g.fillStyle = v.hit ? COLORS.hit : COLORS.miss;
    g.fillText(v.hit ? '✓' : '✗', x(v.time), 16);
  }
}
