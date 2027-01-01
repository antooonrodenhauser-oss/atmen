// Die Liste der gespeicherten Rhythmen { name, inSec, outSec, auto }: Namen, Reihenfolge, Ändern.
// auto: Der Name kommt von selbst aus den Zahlen („4.5-5") und ändert sich mit ihnen.
// Alle Funktionen hier nehmen und liefern { rhythms, selected, … } und lassen den Rest der Einstellungen stehen.
import { DEFAULT_RHYTHM, stepRhythm, tenths, validRhythm } from './rhythm.js';

export const NAME_MAX = 30;
export const MEASURED = 'Gemessen';           // Name des Rhythmus, den „Kalibrieren" misst
export const TAPPED = 'Getippt';              // Name des Rhythmus, den Anton beim Atmen einstellt
const LAST = [TAPPED, MEASURED];              // stehen am Ende der Liste

export const cleanName = (x) => (typeof x === 'string' ? x.trim() : '');
export const validName = (x) => cleanName(x).length > 0 && cleanName(x).length <= NAME_MAX;

/** „4.5-5" = 4,5 s ein, 5 s aus */
export const numberName = ({ inSec, outSec }) => `${tenths(inSec)}-${tenths(outSec)}`;

/** Sieht ein Name ohne Kennzeichnung (alt gespeichert oder von Claude geschickt) nach einem automatischen aus? */
const looksAutomatic = (name) => /^Rhythmus \d+$/.test(name) || /^\d+([.,]\d+)?-\d+([.,]\d+)?( \(\d+\))?$/.test(name);

/** Rhythmus mit Namen, Zeiten auf Zehntel gerundet; null, wenn unbrauchbar. */
export function makeRhythm(name, inSec, outSec, auto) {
  const clean = cleanName(name);
  const rhythm = {
    name: clean, inSec: tenths(inSec), outSec: tenths(outSec),
    auto: typeof auto === 'boolean' ? auto : looksAutomatic(clean),
  };
  return validName(name) && validRhythm(rhythm) ? rhythm : null;
}

export const defaultRhythm = () => makeRhythm(numberName(DEFAULT_RHYTHM), DEFAULT_RHYTHM.inSec, DEFAULT_RHYTHM.outSec, true);

export const selectedRhythm = ({ rhythms, selected }) => rhythms.find((r) => r.name === selected) ?? rhythms[0];

const byLength = (a, b) => LAST.indexOf(a.name) - LAST.indexOf(b.name)
  || a.inSec - b.inSec || a.outSec - b.outSec || a.name.localeCompare(b.name, 'de', { numeric: true });

/**
 * Neue Liste übernehmen: automatische Namen an die Zahlen angleichen, sortieren, Auswahl mitnehmen. Gibt es einen
 * Zahlen-Namen schon, bekommt der neue einen Zusatz: „4-5 (2)".
 * @param chosen der ausgewählte Rhythmus, als Element von `rhythms`; fehlt er, gilt der erste
 */
export function arrange(settings, rhythms, chosen) {
  const taken = new Set(rhythms.filter((r) => !r.auto).map((r) => r.name));
  const names = new Map();
  const give = (rhythm, name) => { taken.add(name); names.set(rhythm, name); };
  const fits = ({ name }, wanted) => name === wanted || (name.startsWith(`${wanted} (`) && /^ \(\d+\)$/.test(name.slice(wanted.length)));
  const automatic = rhythms.filter((r) => r.auto);
  for (const r of automatic) if (fits(r, numberName(r)) && !taken.has(r.name)) give(r, r.name);
  for (const r of automatic) {
    if (names.has(r)) continue;
    const base = numberName(r);
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} (${n})`;
    give(r, name);
  }
  const named = rhythms.map((r) => ({ from: r, to: names.has(r) ? { ...r, name: names.get(r) } : r }));
  const list = named.map((x) => x.to).sort(byLength);
  const selected = named.find((x) => x.from === chosen)?.to ?? list[0];
  return { ...settings, rhythms: list, selected: selected.name };
}

/** Legt einen Rhythmus an oder ersetzt den mit demselben Namen. Liefert nur die Liste, für arrange(). */
export function withRhythm(rhythms, rhythm) {
  const at = rhythms.findIndex((r) => r.name === rhythm.name);
  return at < 0 ? [...rhythms, rhythm] : rhythms.map((r, i) => (i === at ? rhythm : r));
}

const replaceSelected = (settings, changed) => {
  const old = selectedRhythm(settings);
  return arrange(settings, settings.rhythms.map((r) => (r === old ? changed : r)), changed);
};

/** Ein Zehntel kürzer oder länger, am ausgewählten Rhythmus. */
export const stepSelected = (settings, part, direction) =>
  replaceSelected(settings, stepRhythm({ ...selectedRhythm(settings) }, part, direction));

/** Neuer Rhythmus mit den Zahlen des ausgewählten, gleich ausgewählt. */
export function addRhythm(settings) {
  const fresh = { ...selectedRhythm(settings), name: '', auto: true };
  return arrange(settings, [...settings.rhythms, fresh], fresh);
}

/** Merkt sich unter einem festen Namen (Getippt, Gemessen); nur mit select ändert sich die Auswahl. */
export function remember(settings, name, { inSec, outSec }, { select = false } = {}) {
  const rhythm = makeRhythm(name, inSec, outSec, false);
  if (!rhythm) return settings;
  const rhythms = withRhythm(settings.rhythms, rhythm);
  return arrange(settings, rhythms, select || settings.selected === name ? rhythm : selectedRhythm(settings));
}

/** Löscht den ausgewählten Rhythmus; der letzte bleibt immer. Dann gilt der erste der Liste. */
export function removeSelected(settings) {
  const rhythms = settings.rhythms.filter((r) => r !== selectedRhythm(settings));
  return rhythms.length ? arrange(settings, rhythms) : settings;
}

/** Umbenennen; ein leerer, zu langer oder schon vergebener Name ändert nichts. */
export function renameSelected(settings, to) {
  const name = cleanName(to);
  if (!validName(name) || settings.rhythms.some((r) => r.name === name)) return settings;
  const rhythm = selectedRhythm(settings);
  return replaceSelected(settings, { ...rhythm, name, auto: name === numberName(rhythm) });
}
