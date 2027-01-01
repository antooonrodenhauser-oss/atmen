// Änderungen an den Einstellungen, die Claude für Anton vornimmt: Datei einstellungen.json neben der App.
// Claude sieht nicht, was auf dem Handy eingestellt ist. Darum enthält die Datei nur Änderungen: Jede wird genau
// einmal angewendet (gemerkt an ihrem „stand") und lässt alles, was sie nicht nennt, wie es ist.
import { SOUNDS } from './sound.js';
import { arrange, cleanName, makeRhythm, selectedRhythm, validName, withRhythm } from './rhythm-list.js';
import { rememberApplied, validAlarmAfter, validSound, validWindow } from './settings.js';
import { ALARM_AFTER } from './sync-monitor.js';
import { LIMITS } from './rhythm.js';
import { toStep } from './volume.js';

export const FILE = 'einstellungen.json';
export const MAX_CHANGES = 50;     // mehr nicht, damit keine längst angewendete Änderung vergessen und neu angewendet wird
const KEYS = ['stand', 'rhythmen', 'loeschen', 'gewaehlt', 'warnenNach', 'fenster', 'lautstaerke', 'ton'];

/** Fehler einer einzelnen Änderung, unabhängig vom Stand auf dem Gerät. Leer = in Ordnung. */
export function checkChange(change, i = 0) {
  const where = `Änderung ${i + 1}`;
  if (!change || typeof change !== 'object' || Array.isArray(change)) return [`${where}: muss ein Objekt { … } sein`];
  const errors = [];
  const bad = (text) => errors.push(`${where}: ${text}`);
  for (const key of Object.keys(change)) if (!KEYS.includes(key)) bad(`unbekannter Eintrag „${key}"`);
  if (typeof change.stand !== 'string' || !change.stand.trim()) bad('„stand" fehlt (Text, z. B. Datum und Uhrzeit)');
  if ('rhythmen' in change) {
    if (!Array.isArray(change.rhythmen)) bad('„rhythmen" muss eine Liste sein');
    else {
      for (const r of change.rhythmen) {
        if (!r || typeof r !== 'object' || !makeRhythm(r.name, r.ein, r.aus)
          || typeof r.ein !== 'number' || typeof r.aus !== 'number') {
          bad(`Rhythmus ${JSON.stringify(r)} ungültig: braucht „name" (1–30 Zeichen), „ein" und „aus" in Sekunden `
            + `(${LIMITS.min} bis ${LIMITS.max}, zusammen mindestens ${LIMITS.minPeriod})`);
        }
      }
      const names = change.rhythmen.map((r) => cleanName(r?.name));
      if (new Set(names).size !== names.length) bad('ein Rhythmus-Name kommt doppelt vor');
    }
  }
  if ('loeschen' in change && !(Array.isArray(change.loeschen) && change.loeschen.every((n) => typeof n === 'string'))) {
    bad('„loeschen" muss eine Liste von Namen sein');
  }
  if ('gewaehlt' in change && !validName(change.gewaehlt)) bad('„gewaehlt" muss ein Rhythmus-Name sein');
  if ('warnenNach' in change && !validAlarmAfter(change.warnenNach)) {
    bad(`„warnenNach" muss eine ganze Zahl von ${ALARM_AFTER.min} bis ${ALARM_AFTER.max} sein`);
  }
  if ('fenster' in change && !validWindow(change.fenster)) bad('„fenster" muss zwischen 0.5 und 2 liegen (Sekunden)');
  if ('lautstaerke' in change && !(change.lautstaerke >= 0 && change.lautstaerke <= 1 && typeof change.lautstaerke === 'number')) bad('„lautstaerke" muss zwischen 0 und 1 liegen');
  if ('ton' in change && !validSound(change.ton)) bad(`„ton" muss einer von ${Object.keys(SOUNDS).join(', ')} sein`);
  return errors;
}

/** Liest die Datei: { changes, errors }. Bei Fehlern im Aufbau gibt es keine Änderungen. */
export function parseChanges(text) {
  let raw;
  try { raw = JSON.parse(text); } catch (e) { return { changes: [], errors: [`kein gültiges JSON: ${e.message}`] }; }
  if (!raw || !Array.isArray(raw.aenderungen)) return { changes: [], errors: ['„aenderungen" (Liste) fehlt'] };
  const errors = raw.aenderungen.flatMap((change, i) => checkChange(change, i));
  if (raw.aenderungen.length > MAX_CHANGES) errors.push(`mehr als ${MAX_CHANGES} Änderungen; die ältesten löschen`);
  const stands = raw.aenderungen.map((c) => c?.stand);
  if (new Set(stands).size !== stands.length) errors.push('ein „stand" kommt doppelt vor; jede Änderung braucht einen eigenen');
  return { changes: raw.aenderungen, errors };
}

/**
 * Gibt jeder Änderung ohne „stand" Datum und Uhrzeit (Ortszeit), damit das Handy sie genau einmal anwendet.
 * Liefert den neuen Text, oder den alten, wenn nichts fehlte oder die Datei kaputt ist.
 */
export function stampChanges(text, now = new Date()) {
  let raw;
  try { raw = JSON.parse(text); } catch { return text; }
  const local = new Date(now - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace('T', ' ');
  let stamped = 0;
  for (const change of Array.isArray(raw?.aenderungen) ? raw.aenderungen : []) {
    if (change && typeof change === 'object' && !Array.isArray(change) && change.stand === undefined) {
      change.stand = stamped ? `${local} #${stamped + 1}` : local;
      stamped++;
    }
  }
  return stamped ? `${JSON.stringify(raw, null, 2)}\n` : text;
}

/** Eine Änderung auf die Einstellungen anwenden: erst löschen, dann anlegen/ersetzen, dann auswählen. */
function applyOne(settings, change) {
  const before = selectedRhythm(settings).name;
  let { rhythms } = settings;
  if (change.loeschen) rhythms = rhythms.filter((r) => !change.loeschen.map(cleanName).includes(r.name));
  for (const r of change.rhythmen ?? []) rhythms = withRhythm(rhythms, makeRhythm(r.name, r.ein, r.aus));
  if (!rhythms.length) return { error: 'danach wäre kein Rhythmus mehr übrig' };
  const wanted = change.gewaehlt === undefined ? before : cleanName(change.gewaehlt);
  const chosen = rhythms.find((r) => r.name === wanted);
  if (change.gewaehlt !== undefined && !chosen) return { error: `den Rhythmus „${wanted}" gibt es nicht` };
  return {
    settings: arrange({
      ...settings,
      alarmAfter: change.warnenNach ?? settings.alarmAfter,
      windowSec: change.fenster ?? settings.windowSec,
      // 0 bis 1 = Medienlautstärke des Handys für die gewählte Stufe; die Auswahl und die anderen Stufen bleiben.
      volumes: change.lautstaerke === undefined ? settings.volumes
        : { ...settings.volumes, [settings.level]: toStep(change.lautstaerke * 100) },
      sound: change.ton ?? settings.sound,
    }, rhythms, chosen),
  };
}

/**
 * Wendet alle noch nicht angewendeten Änderungen der Reihe nach an. Eine fehlerhafte wird ganz ausgelassen und nicht
 * gemerkt, damit die Meldung bleibt, bis die Datei berichtigt ist.
 * @returns {{ settings, applied: string[], errors: string[] }}
 */
export function applyChanges(settings, text) {
  const { changes, errors } = parseChanges(text);
  if (errors.length) return { settings, applied: [], errors };
  const applied = [];
  const problems = [];
  for (const change of changes) {
    if (settings.applied.includes(change.stand)) continue;
    const result = applyOne(settings, change);
    if (result.error) { problems.push(`„${change.stand}": ${result.error}`); continue; }
    settings = { ...result.settings, applied: rememberApplied(settings.applied, change.stand) };
    applied.push(change.stand);
  }
  return { settings, applied, errors: problems };
}
