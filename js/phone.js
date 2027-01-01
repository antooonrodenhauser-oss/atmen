// Spricht mit MacroDroid auf demselben Handy, ohne Internet: Medienlautstärke lesen und stellen, Bildschirm aus.
// Gegenstück ist das Makro „Atmen" (handy/atmen.mdr), das nur Aufrufe vom Handy selbst annimmt.
const MACRO = 'http://127.0.0.1:8080/atmen';
const GIVE_UP = 10_000;            // ms; so lange wartet auch MacroDroid höchstens
const ON_PHONE = /Android/.test(globalThis.navigator?.userAgent ?? '');

/**
 * Alle Werte gehen immer mit: MacroDroid merkt sich sonst die vom letzten Aufruf.
 * @param percent neue Medienlautstärke, oder null für „so lassen"
 * @returns die Medienlautstärke danach in Prozent, oder null, wenn MacroDroid nicht antwortet
 */
export async function askMacroDroid({ percent = null, screenOff = false } = {}) {
  if (!ON_PHONE) return null;
  const query = new URLSearchParams({ stellen: percent === null ? 0 : 1, wert: percent ?? 0, aus: screenOff ? 1 : 0 });
  try {
    const response = await fetch(`${MACRO}?${query}`, {
      targetAddressSpace: 'loopback', cache: 'no-store', signal: AbortSignal.timeout(GIVE_UP),
    });
    return parseVolume(await response.text());
  } catch { return null; }
}

export function parseVolume(text) {
  const percent = /^\s*\d{1,3}\s*$/.test(text) ? Number(text) : NaN;
  return percent <= 100 ? percent : null;
}
