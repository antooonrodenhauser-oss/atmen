// Atemrhythmus: Grenzen, Schritte von Hand (0,1 s) und das Schneller/Langsamer während der Sitzung.
export const DEFAULT_RHYTHM = { inSec: 4, outSec: 5 };
export const LIMITS = { min: 1, max: 15, minPeriod: 3 };
export const TEMPO_STEP = 1.05;    // jeder Druck auf „schneller" oder „langsamer" ändert den Takt um 5 %

export const validRhythm = (r) =>
  !!r && [r.inSec, r.outSec].every((x) => Number.isFinite(x) && x >= LIMITS.min && x <= LIMITS.max)
  && r.inSec + r.outSec >= LIMITS.minPeriod;

export const tenths = (x) => Math.round(x * 10) / 10;

/** Ein Zehntel nach oben oder unten, ohne die Grenzen zu verlassen; von krummen Werten aus zum nächsten Zehntel. */
export function stepRhythm(rhythm, part, direction) {
  const steps = rhythm[part] * 10;
  const next = (direction > 0 ? Math.floor(steps + 1e-6) + 1 : Math.ceil(steps - 1e-6) - 1) / 10;
  const changed = { ...rhythm, [part]: Math.min(LIMITS.max, Math.max(LIMITS.min, next)) };
  return validRhythm(changed) ? changed : rhythm;
}

/** Rhythmus nach tempo Schritten: positiv = schneller (kürzer), negativ = langsamer; das Verhältnis bleibt. */
export function pacedRhythm({ inSec, outSec }, tempo) {
  const factor = TEMPO_STEP ** -tempo;
  return { inSec: inSec * factor, outSec: outSec * factor };
}
