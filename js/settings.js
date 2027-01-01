// Einstellungen und Rhythmen, gespeichert im Browser des Geräts.
import { DEFAULT_RHYTHM, tenths, validRhythm } from './rhythm.js';
import { SOUNDS } from './sound.js';
import { ALARM_AFTER } from './sync-monitor.js';

const KEY = 'guided-breathing';
export const WINDOW = { min: 0.5, max: 2, step: 0.25 };
export const NAME_MAX = 30;
export const MEASURED = 'Gemessen';           // Name des Rhythmus, den „Kalibrieren" misst
export const TAPPED = 'Getippt';              // Name des Rhythmus aus dem Tipp-Modus
const APPLIED_KEEP = 200;                     // so viele angewendete Änderungen von Claude werden gemerkt (Datei: höchstens 50)

export const DEFAULTS = {
  volume: 0.7, windowSec: 1, alarmAfter: ALARM_AFTER.default, sound: 'glocke',
  rhythms: [{ name: 'Rhythmus 1', ...DEFAULT_RHYTHM }],
  selected: 'Rhythmus 1',
  applied: [],                                // „stand" jeder schon angewendeten Änderung aus einstellungen.json
};

const inRange = (x, min, max) => Number.isFinite(x) && x >= min && x <= max;
export const validVolume = (x) => inRange(x, 0, 1);
export const validWindow = (x) => inRange(x, WINDOW.min, WINDOW.max);
export const validAlarmAfter = (x) => Number.isInteger(x) && inRange(x, ALARM_AFTER.min, ALARM_AFTER.max);
export const validSound = (x) => typeof x === 'string' && Object.hasOwn(SOUNDS, x);
export const cleanName = (x) => (typeof x === 'string' ? x.trim() : '');
export const validName = (x) => cleanName(x).length > 0 && cleanName(x).length <= NAME_MAX;

/** Rhythmus mit Namen, Zeiten auf Zehntel gerundet; null, wenn unbrauchbar. */
export function makeRhythm(name, inSec, outSec) {
  const rhythm = { name: cleanName(name), inSec: tenths(inSec), outSec: tenths(outSec) };
  return validName(name) && validRhythm(rhythm) ? rhythm : null;
}

function parseRhythms(raw) {
  const list = [];
  if (Array.isArray(raw.rhythms)) {
    for (const r of raw.rhythms) {
      const rhythm = r && typeof r === 'object' ? makeRhythm(r.name, r.inSec, r.outSec) : null;
      if (rhythm && !list.some((x) => x.name === rhythm.name)) list.push(rhythm);
    }
  } else if (validRhythm(raw.rhythm)) {
    // Gespeichert vor den Rhythmus-Listen: ein einzelner Rhythmus, vielleicht gemessen.
    const rhythm = makeRhythm(raw.measured === true ? MEASURED : DEFAULTS.selected, raw.rhythm.inSec, raw.rhythm.outSec);
    if (rhythm) list.push(rhythm);
  }
  return list.length ? list : DEFAULTS.rhythms.map((r) => ({ ...r }));
}

/** Liest gespeicherte Werte; jeder fehlende oder unbrauchbare einzelne Wert fällt auf den Standard zurück. */
export function parseSettings(text) {
  let raw = null;
  try { raw = JSON.parse(text); } catch { /* beschädigt: Standard */ }
  raw = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const rhythms = parseRhythms(raw);
  return {
    volume: validVolume(raw.volume) ? raw.volume : DEFAULTS.volume,
    windowSec: validWindow(raw.windowSec) ? raw.windowSec : DEFAULTS.windowSec,
    alarmAfter: validAlarmAfter(raw.alarmAfter) ? raw.alarmAfter : DEFAULTS.alarmAfter,
    sound: validSound(raw.sound) ? raw.sound : DEFAULTS.sound,
    rhythms,
    selected: rhythms.some((r) => r.name === raw.selected) ? raw.selected : rhythms[0].name,
    applied: Array.isArray(raw.applied) ? raw.applied.filter((s) => typeof s === 'string').slice(-APPLIED_KEEP) : [],
  };
}

export const loadSettings = () => parseSettings(localStorage.getItem(KEY));
export const saveSettings = (settings) => localStorage.setItem(KEY, JSON.stringify(settings));

export const selectedRhythm = (settings) =>
  settings.rhythms.find((r) => r.name === settings.selected) ?? settings.rhythms[0];

/** Womit der Tipp-Modus beginnt: der dort zuletzt benutzte Rhythmus, beim ersten Mal der ausgewählte. */
export const tapStartRhythm = (settings) => settings.rhythms.find((r) => r.name === TAPPED) ?? selectedRhythm(settings);

/** Merkt sich den Rhythmus des Tipp-Modus; die Auswahl für Sync bleibt. Liefert die neue Liste. */
export function rememberTapped(rhythms, { inSec, outSec }) {
  const tapped = makeRhythm(TAPPED, inSec, outSec);
  return tapped ? putRhythm(rhythms, tapped) : rhythms;
}

/** Legt einen Rhythmus an oder ersetzt den mit demselben Namen (an seiner Stelle). */
export function putRhythm(rhythms, rhythm) {
  const at = rhythms.findIndex((r) => r.name === rhythm.name);
  return at < 0 ? [...rhythms, rhythm] : rhythms.map((r, i) => (i === at ? rhythm : r));
}

/** Löscht einen Rhythmus; der letzte bleibt immer. Die Auswahl springt auf den ersten, wenn sie weg ist. */
export function removeRhythm(settings, name) {
  const rhythms = settings.rhythms.filter((r) => r.name !== name);
  if (!rhythms.length) return settings;
  return { ...settings, rhythms, selected: rhythms.some((r) => r.name === settings.selected) ? settings.selected : rhythms[0].name };
}

/** Umbenennen; ein leerer, zu langer oder schon vergebener Name ändert nichts. */
export function renameRhythm(settings, from, to) {
  const name = cleanName(to);
  if (!validName(name) || settings.rhythms.some((r) => r.name === name)) return settings;
  return {
    ...settings,
    rhythms: settings.rhythms.map((r) => (r.name === from ? { ...r, name } : r)),
    selected: settings.selected === from ? name : settings.selected,
  };
}

/** „Rhythmus N" mit der kleinsten freien Nummer. */
export function freeName(rhythms) {
  for (let n = 1; ; n++) if (!rhythms.some((r) => r.name === `Rhythmus ${n}`)) return `Rhythmus ${n}`;
}

export const rememberApplied = (applied, stand) => [...applied, stand].slice(-APPLIED_KEEP);
