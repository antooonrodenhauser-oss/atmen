// Merkt sich die laufende Sitzung, damit eine frisch geöffnete Seite sie fortführen kann (siehe launch.js).
// Zeiten hier sind Sekunden seit 1970: Die Uhr der Seite beginnt bei jedem Öffnen neu.
import { validRhythm } from './rhythm.js';

const KEY = 'guided-breathing-running';
const FRESH = 10;                  // Sekunden; lebte die alte Seite länger nicht mehr, ist die Sitzung vorbei

/** Die gemerkte Sitzung { rhythm, phase, endsAt }, wenn sie eben noch lief; sonst null. */
export function parseRunning(text, now) {
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  const { seen, endsAt, rhythm, phase } = raw ?? {};
  const usable = [seen, endsAt, phase?.start, phase?.end].every(Number.isFinite)
    && validRhythm(rhythm) && ['in', 'out'].includes(phase.kind);
  return usable && now - seen <= FRESH && now >= seen - 1 && endsAt > now ? { rhythm, phase, endsAt } : null;
}

const wallClock = () => Date.now() / 1000;
export const loadRunning = () => parseRunning(localStorage.getItem(KEY), wallClock());
export const saveRunning = (session) => localStorage.setItem(KEY, JSON.stringify({ ...session, seen: wallClock() }));
export const clearRunning = () => localStorage.removeItem(KEY);
