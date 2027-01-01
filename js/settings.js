// Einstellungen und Rhythmen, gespeichert im Browser des Geräts.
import { MEASURED, arrange, defaultRhythm, makeRhythm } from './rhythm-list.js';
import { validRhythm } from './rhythm.js';
import { SOUNDS } from './sound.js';
import { ALARM_AFTER } from './sync-monitor.js';
import { LEVELS, VOLUME, toStep } from './volume.js';

const KEY = 'guided-breathing';
export const WINDOW = { min: 0.5, max: 2, step: 0.25 };
export const MINUTES = { min: 1, max: 180, choices: [2, 5, 10, 15, 20, 30, 45] };
const APPLIED_KEEP = 200;                     // so viele angewendete Änderungen von Claude werden gemerkt (Datei: höchstens 50)

export const DEFAULTS = {
  volumes: { leise: 20, mittel: 40, laut: 60 }, // Medienlautstärke des Handys in Prozent
  level: 'mittel',                            // gewählte Stufe
  windowSec: 1, alarmAfter: ALARM_AFTER.default, sound: 'glocke',
  minutes: 20,                                // so lange dauert „Atmen"
  rhythms: [defaultRhythm()],
  selected: defaultRhythm().name,
  applied: [],                                // „stand" jeder schon angewendeten Änderung aus einstellungen.json
};

const inRange = (x, min, max) => Number.isFinite(x) && x >= min && x <= max;
export const validVolume = (x) => inRange(x, VOLUME.min, VOLUME.max);
export const validWindow = (x) => inRange(x, WINDOW.min, WINDOW.max);
export const validAlarmAfter = (x) => Number.isInteger(x) && inRange(x, ALARM_AFTER.min, ALARM_AFTER.max);
export const validSound = (x) => typeof x === 'string' && Object.hasOwn(SOUNDS, x);
export const validMinutes = (x) => Number.isInteger(x) && inRange(x, MINUTES.min, MINUTES.max);

function parseRhythms(raw) {
  const list = [];
  if (Array.isArray(raw.rhythms)) {
    for (const r of raw.rhythms) {
      const rhythm = r && typeof r === 'object' ? makeRhythm(r.name, r.inSec, r.outSec, r.auto) : null;
      if (rhythm && (rhythm.auto || !list.some((x) => x.name === rhythm.name))) list.push(rhythm);
    }
  } else if (validRhythm(raw.rhythm)) {
    // Gespeichert vor den Rhythmus-Listen: ein einzelner Rhythmus, vielleicht gemessen.
    const rhythm = makeRhythm(raw.measured === true ? MEASURED : 'Rhythmus 1', raw.rhythm.inSec, raw.rhythm.outSec);
    if (rhythm) list.push(rhythm);
  }
  return list.length ? list : [defaultRhythm()];
}

/** Liest gespeicherte Werte; jeder fehlende oder unbrauchbare einzelne Wert fällt auf den Standard zurück. */
export function parseSettings(text) {
  let raw = null;
  try { raw = JSON.parse(text); } catch { /* beschädigt: Standard */ }
  raw = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const rhythms = parseRhythms(raw);
  return arrange({
    volumes: Object.fromEntries(LEVELS.map((level) =>
      [level, validVolume(raw.volumes?.[level]) ? toStep(raw.volumes[level]) : DEFAULTS.volumes[level]])),
    level: LEVELS.includes(raw.level) ? raw.level : DEFAULTS.level,
    windowSec: validWindow(raw.windowSec) ? raw.windowSec : DEFAULTS.windowSec,
    alarmAfter: validAlarmAfter(raw.alarmAfter) ? raw.alarmAfter : DEFAULTS.alarmAfter,
    sound: validSound(raw.sound) ? raw.sound : DEFAULTS.sound,
    minutes: validMinutes(raw.minutes) ? raw.minutes : DEFAULTS.minutes,
    applied: Array.isArray(raw.applied) ? raw.applied.filter((s) => typeof s === 'string').slice(-APPLIED_KEEP) : [],
  }, rhythms, rhythms.find((r) => r.name === raw.selected));
}

export const loadSettings = () => parseSettings(localStorage.getItem(KEY));
export const saveSettings = (settings) => localStorage.setItem(KEY, JSON.stringify(settings));

export const rememberApplied = (applied, stand) => [...applied, stand].slice(-APPLIED_KEEP);
