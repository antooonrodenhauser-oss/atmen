// Zerlegt eine Berührung in Gesten: 'beruehren' (Finger setzt auf), dann 'tipp' (losgelassen vor 1 s) oder 'halten'
// (sofort bei 1 s), zum Schluss immer 'loslassen'. 'abbruch' statt dessen: Das System hat die Berührung übernommen.
// Eine weitere Geste käme hier dazu.
export const HOLD = 1;             // Sekunden

export class Gestures {
  /** @param onGesture bekommt { gesture, area, time }; area ist die Fläche, auf der der Finger aufgesetzt hat */
  constructor(onGesture, { setTimer = (f, s) => setTimeout(f, s * 1000), clearTimer = (id) => clearTimeout(id) } = {}) {
    Object.assign(this, { onGesture, setTimer, clearTimer });
    this.touch = null;
  }

  down(id, area, time) {
    if (this.touch) return;        // ein zweiter Finger zählt nicht, solange der erste aufliegt
    const touch = { id, area, time, held: false };
    touch.timer = this.setTimer(() => this.#hold(touch, touch.time + HOLD), HOLD);
    this.touch = touch;
    this.#tell(touch, 'beruehren', time);
  }

  up(id, time) {
    const { touch } = this;
    if (touch?.id !== id) return;
    this.#finish();
    if (time - touch.time < HOLD) this.#tell(touch, 'tipp', time); else this.#hold(touch, time);
    this.#tell(touch, 'loslassen', time);
  }

  cancel(id, time) {
    const { touch } = this;
    if (touch?.id !== id) return;
    this.#finish();
    this.#tell(touch, 'abbruch', time);
  }

  #hold(touch, time) {
    if (touch.held) return;
    touch.held = true;
    this.#tell(touch, 'halten', time);
  }

  #finish() {
    this.clearTimer(this.touch.timer);
    this.touch = null;
  }

  #tell({ area }, gesture, time) { this.onGesture({ gesture, area, time }); }
}
