// Erkennt Gesten auf einer Fläche: 'tipp' (losgelassen vor 1 s) und 'halten' (sofort bei 1 s, das Loslassen zählt dann
// nicht mehr). Als Zeitpunkt gilt immer das Aufsetzen des Fingers. Eine weitere Geste käme hier dazu.
export const HOLD = 1;             // Sekunden

export class Gestures {
  /** @param onGesture bekommt { gesture, area, time } */
  constructor(onGesture, { setTimer = (f, s) => setTimeout(f, s * 1000), clearTimer = (id) => clearTimeout(id) } = {}) {
    Object.assign(this, { onGesture, setTimer, clearTimer });
    this.touch = null;
  }

  down(id, area, time) {
    if (this.touch) return;        // ein zweiter Finger zählt nicht, solange der erste etwas auslösen kann
    this.touch = { id, area, time, timer: this.setTimer(() => this.#finish('halten'), HOLD) };
  }

  up(id, time) {
    if (this.touch?.id === id) this.#finish(time - this.touch.time < HOLD ? 'tipp' : 'halten');
  }

  /** Das System hat die Berührung übernommen (z. B. Wischen vom Rand). */
  cancel(id) {
    if (this.touch?.id !== id) return;
    this.clearTimer(this.touch.timer);
    this.touch = null;
  }

  #finish(gesture) {
    const { area, time, timer } = this.touch;
    this.clearTimer(timer);
    this.touch = null;
    this.onGesture({ gesture, area, time });
  }
}
