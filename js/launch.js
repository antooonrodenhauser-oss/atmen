// Wurde die App gerade über das Symbol auf dem Startbildschirm geöffnet? Nur dann beginnt das Atmen von selbst.
// Das Symbol öffnet die Adresse mit einer Marke (start_url im Manifest). Sie wird sofort aus der Adresse genommen:
// Lädt Chrome die Seite später neu (Entsperren, Zurückwechseln, Aufräumen im Hintergrund), fehlt sie.
const MARK = 'start';

export const hasMark = (url) => new URL(url).searchParams.has(MARK);

/** Dieselbe Adresse ohne Marke. */
export function withoutMark(url) {
  const clean = new URL(url);
  clean.searchParams.delete(MARK);
  return clean.href;
}

/**
 * Ruft onLaunch bei jedem Öffnen über das Symbol auf, auch wenn die App noch offen war.
 * @param win nur für Tests
 */
export function watchLaunches(onLaunch, win = window) {
  const fresh = hasMark(win.location.href);
  if (fresh) {
    win.history.replaceState(null, '', withoutMark(win.location.href));
    onLaunch();
  }
  // War die App noch offen, meldet Chrome das Öffnen hier. Zu jedem Laden meldet es auch das Öffnen, das dazu geführt
  // hat, und nach einem Neuladen ein altes noch einmal; beides zählt nicht.
  let first = true;
  const loaded = win.performance.now();
  win.launchQueue?.setConsumer(({ targetURL }) => {
    const old = first && win.performance.now() - loaded < 2000;
    first = false;
    if (!old && targetURL && hasMark(targetURL)) onLaunch();
  });
}
