// Grenzen für den Atemrhythmus, für Kalibrierung und Einstellung von Hand.
export const DEFAULT_RHYTHM = { inSec: 4, outSec: 5 };
export const LIMITS = { min: 1, max: 15, minPeriod: 3 };

export const validRhythm = (r) =>
  !!r && [r.inSec, r.outSec].every((x) => Number.isFinite(x) && x >= LIMITS.min && x <= LIMITS.max)
  && r.inSec + r.outSec >= LIMITS.minPeriod;
