// Belegung des Tipp-Modus: welche Geste auf welcher Fläche was auslöst. Nur hier ändern; Flächen, Beschriftung und
// Verhalten folgen daraus. Gesten stehen in gestures.js, was eine Aktion tut, in tap-screen.js.

/** Aktion → Beschriftung */
export const ACTIONS = {
  rhythmus: 'Rhythmus tippen',
  langsamer: 'Langsamer',
  schneller: 'Schneller',
  dunkel: 'dunkel',
  hell: 'hell',
  beenden: 'Beenden',
};

/** Flächen in Prozent des Bildschirms; spätere liegen über früheren. small: kleiner Knopf statt Tippfläche. */
export const AREAS = [
  { left: 0, top: 50, width: 100, height: 50, tipp: 'rhythmus', halten: 'dunkel' },
  { left: 0, top: 0, width: 50, height: 50, tipp: 'langsamer', halten: 'dunkel' },
  { left: 50, top: 0, width: 50, height: 50, tipp: 'schneller', halten: 'dunkel' },
  { left: 35, top: 0, width: 30, height: 9, tipp: 'beenden', halten: 'dunkel', small: true },
];

/** Bei dunklem Bildschirm, egal auf welcher Fläche. */
export const IN_THE_DARK = { tipp: 'hell' };

/** Beschriftung der Gesten außer „tipp" */
export const GESTURE_NAMES = { halten: '1 s halten' };
