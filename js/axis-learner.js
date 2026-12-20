// Findet zu Beginn heraus, in welche Richtung sich der Sensor beim Einatmen bewegt.
//
// Die Bewegung selbst verrät nur die Achse, nicht, welche Seite „ein" ist. Deshalb atmet man kurz mit den Tönen mit;
// verglichen wird, welche Richtung zum Takt der Töne passt.
import { correlation, detrend, dot, mainDirection, quantile, scale } from './vec.js';

const REACTION = [-0.3, 1.5];      // so viel früher oder später als der Ton darf der Atem kommen (Sekunden)
const SURE = 0.7;                  // ab dieser Übereinstimmung gilt die Richtung als sicher

/** Erwartete Füllung der Lunge zur Zeit t: steigt ab dem Einatem-Ton, fällt ab dem Ausatem-Ton. */
function expected(metronome, t) {
  const p = metronome.position(t);
  return p < metronome.inSec
    ? (1 - Math.cos((Math.PI * p) / metronome.inSec)) / 2
    : (1 + Math.cos((Math.PI * (p - metronome.inSec)) / metronome.outSec)) / 2;
}

/**
 * @param history   { t, v }-Verlauf des Detektors, nur der zu bewertende Zeitraum
 * @param metronome Takt, zu dem die Töne liefen
 * @returns { axis, depth, match, sure }
 */
export function learnAxis(history, metronome) {
  const { axis, share } = mainDirection(history.map((h) => h.v));
  const curve = detrend(history.map((h) => dot(h.v, axis)));
  let best = 0;
  for (let lag = REACTION[0]; lag <= REACTION[1]; lag += 0.1) {
    const r = correlation(curve, detrend(history.map((h) => expected(metronome, h.t - lag))));
    if (Math.abs(r) > Math.abs(best)) best = r;
  }
  return {
    axis: scale(axis, best < 0 ? -1 : 1),
    depth: quantile(curve, 0.95) - quantile(curve, 0.05),
    match: Math.abs(best),
    sure: Math.abs(best) >= SURE && share >= 0.5,
  };
}
