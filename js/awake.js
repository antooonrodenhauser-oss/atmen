// Hält den Bildschirm an, solange eine Sitzung läuft. Chrome gibt die Sperre beim Verlassen der Seite von selbst
// frei, darum wird sie bei der Rückkehr neu geholt.
let wanted = false;
let lock = null;
let refused = false;

/** true, wenn der Bildschirm trotz Sitzung ausgehen kann (z. B. Energiesparmodus). */
export const mayFallAsleep = () => wanted && refused;

async function request() {
  if (!wanted || document.hidden || (lock && !lock.released)) return;
  try {
    const fresh = await navigator.wakeLock.request('screen');
    refused = false;
    if (wanted && (!lock || lock.released)) lock = fresh; else fresh.release();
  } catch { refused = true; }
}

export function keepAwake() { wanted = true; refused = false; request(); }

export function letSleep() {
  wanted = false;
  lock?.release().catch(() => {});
  lock = null;
}

document.addEventListener('visibilitychange', request);
