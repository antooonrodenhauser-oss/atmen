// Wurde die App gerade über das Symbol auf dem Startbildschirm geöffnet? Nur dann beginnt das Atmen von selbst.
// Das Symbol öffnet die Adresse mit einer Marke (start_url und Verknüpfung im Manifest). Sie wird sofort aus der Adresse
// genommen: Lädt Chrome die Seite später neu (Entsperren, Zurückwechseln, im Hintergrund abgeräumt), fehlt sie.
// Ist die App noch offen, kommt das Öffnen als Nachricht von sw.js. Das geht unter Android nur über die Verknüpfung
// „Sofort atmen"; das gewöhnliche App-Symbol holt eine offene App nur nach vorn, ohne dass die Seite es erfährt.
const MARK = 'start';

export const hasMark = (url) => new URL(url).searchParams.has(MARK);

/** Dieselbe Adresse ohne Marke. */
export function withoutMark(url) {
  const clean = new URL(url);
  clean.searchParams.delete(MARK);
  return clean.href;
}

/**
 * Ruft onLaunch bei jedem Öffnen über das Symbol auf.
 * @param win nur für Tests
 */
export function watchLaunches(onLaunch, win = window) {
  win.navigator.serviceWorker?.addEventListener('message', ({ data, ports }) => {
    const installed = ['standalone', 'fullscreen'].some((mode) => win.matchMedia(`(display-mode: ${mode})`).matches);
    if (data !== 'start' || !installed) return;      // in einem gewöhnlichen Tab soll nichts von selbst klingen
    ports[0].postMessage('ja');
    onLaunch();
  });
  win.navigator.serviceWorker?.startMessages();
  if (!hasMark(win.location.href)) return;
  win.history.replaceState(null, '', withoutMark(win.location.href));
  onLaunch();
}
