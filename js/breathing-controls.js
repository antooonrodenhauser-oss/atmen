// Belegung des Atem-Bildschirms: welche Geste auf welcher Fläche was auslöst. Nur hier ändern; Flächen, Beschriftung
// und Verhalten folgen daraus. Gesten stehen in gestures.js, was eine Aktion tut, in breathing-screen.js.

const HOLD_HINT = '1 s halten: dunkel';

/**
 * Flächen in Prozent des Bildschirms; spätere liegen über früheren. text: Beschriftung, hint: kleiner darunter,
 * key: Taste statt großer Fläche.
 */
export const AREAS = [
  { left: 0, top: 0, width: 50, height: 40, tipp: 'langsamer', halten: 'dunkel', text: 'Langsamer', hint: HOLD_HINT },
  { left: 50, top: 0, width: 50, height: 40, tipp: 'schneller', halten: 'dunkel', text: 'Schneller', hint: HOLD_HINT },
  { left: 0, top: 40, width: 100, height: 20, halten: 'dunkel' },
  { left: 0, top: 40, width: 36, height: 20, tipp: 'mehrZeit', halten: 'dunkel', text: '+5 Min', key: true },
  { left: 36, top: 50, width: 20, height: 10, tipp: 'leiser', halten: 'dunkel', text: 'leiser', key: true },
  { left: 56, top: 50, width: 20, height: 10, tipp: 'lauter', halten: 'dunkel', text: 'lauter', key: true },
  { left: 76, top: 40, width: 24, height: 10, tipp: 'beenden', halten: 'dunkel', text: 'Beenden', key: true },
  { left: 0, top: 60, width: 100, height: 40, beruehren: 'ausatmen', loslassen: 'einatmen', abbruch: 'dochNicht' },
];

/** Anzeigen ohne eigene Berührung, in denselben Maßen */
export const READOUTS = {
  zeit: { left: 36, top: 40, width: 40, height: 10 },
  rhythmus: { left: 0, top: 60, width: 100, height: 40 },
};

/** Zustände, in denen der ganze Bildschirm eine einzige Fläche ist */
export const EVERYWHERE = {
  wartet: { loslassen: 'starten' },     // Chrome gibt den Ton erst nach einer Berührung frei
  dunkel: { beruehren: 'hell' },
  zuEnde: { loslassen: 'menue' },
};
