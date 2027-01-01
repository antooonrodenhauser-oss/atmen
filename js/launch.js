// Wurde die App gerade über das Symbol auf dem Startbildschirm geöffnet? Nur dann beginnt das Atmen von selbst.
// Das Symbol öffnet die Adresse mit einer Marke (start_url und Verknüpfung im Manifest). Sie wird sofort aus der Adresse
// genommen: Lädt Chrome die Seite später neu (Entsperren, Zurückwechseln, im Hintergrund abgeräumt), fehlt sie.
//
// Am Pixel geprüft (Android 17, Chrome 159), wenn die App noch im Hintergrund offen ist: Das gewöhnliche App-Symbol holt
// sie nur nach vorn, die Seite erfährt nichts davon. Die Verknüpfung „Sofort atmen" öffnet dagegen immer eine frische
// Seite und schließt die alte; eine laufende Sitzung geht dann über running.js weiter.
const MARK = 'start';

/** true, wenn die App über das Symbol geöffnet wurde. Nimmt die Marke aus der Adresse, darum nur einmal aufrufen. */
export function openedByIcon(win = window) {
  const url = new URL(win.location.href);
  if (!url.searchParams.has(MARK)) return false;
  url.searchParams.delete(MARK);
  win.history.replaceState(null, '', url.href);
  return true;
}
