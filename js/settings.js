// Einstellungen und der zuletzt benutzte Rhythmus, gespeichert im Browser des Geräts.
import { DEFAULT_RHYTHM, LIMITS, validRhythm } from './rhythm.js';
import { SOUNDS } from './sound.js';

const KEY = 'guided-breathing';
export const WINDOW = { min: 0.5, max: 2, step: 0.25 };
export const DEFAULTS = { volume: 0.7, windowSec: 1, sound: 'glocke', rhythm: DEFAULT_RHYTHM, measured: false };

const inRange = (x, min, max) => Number.isFinite(x) && x >= min && x <= max;

/** Liest gespeicherte Werte; jeder fehlende oder unbrauchbare einzelne Wert fällt auf den Standard zurück. */
export function parseSettings(text) {
  let raw = null;
  try { raw = JSON.parse(text); } catch { /* beschädigt: Standard */ }
  raw = raw && typeof raw === 'object' ? raw : {};
  const rhythmOk = validRhythm(raw.rhythm);
  return {
    volume: inRange(raw.volume, 0, 1) ? raw.volume : DEFAULTS.volume,
    windowSec: inRange(raw.windowSec, WINDOW.min, WINDOW.max) ? raw.windowSec : DEFAULTS.windowSec,
    sound: Object.hasOwn(SOUNDS, raw.sound ?? '') ? raw.sound : DEFAULTS.sound,
    rhythm: rhythmOk ? { inSec: raw.rhythm.inSec, outSec: raw.rhythm.outSec } : { ...DEFAULT_RHYTHM },
    measured: rhythmOk && raw.measured === true,
  };
}

export const loadSettings = () => parseSettings(localStorage.getItem(KEY));
export const saveSettings = (settings) => localStorage.setItem(KEY, JSON.stringify(settings));

/** Nächster halber Schritt nach oben oder unten, ohne die Grenzen zu verlassen. */
export function stepRhythm(rhythm, part, direction) {
  const steps = rhythm[part] / 0.5;
  const next = (direction > 0 ? Math.floor(steps + 1e-6) + 1 : Math.ceil(steps - 1e-6) - 1) * 0.5;
  const changed = { ...rhythm, [part]: Math.min(LIMITS.max, Math.max(LIMITS.min, next)) };
  return validRhythm(changed) ? changed : rhythm;
}
