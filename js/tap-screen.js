// Bildschirm des Tipp-Modus: baut die Flächen aus der Belegung, zeigt Takt und Rückmeldung, schaltet dunkel und hell.
import { keepAwake, letSleep, mayFallAsleep } from './awake.js';
import { Gestures } from './gestures.js';
import { ACTIONS, AREAS, GESTURE_NAMES, IN_THE_DARK } from './tap-controls.js';
import { TapSession } from './tap-session.js';

const TICK = 1000;
const FEEDBACK = 1200;
const PHASE = { in: 'Einatmen', out: 'Ausatmen' };
const seconds = () => performance.now() / 1000;
const describeHolds = (area) => Object.keys(GESTURE_NAMES).filter((g) => area[g]).map((g) => `${GESTURE_NAMES[g]}: ${ACTIONS[area[g]]}`);

export class TapScreen {
  /**
   * Muss direkt aus einem Tippen heraus entstehen (Ton, Vollbild).
   * @param root leeres Element, das den ganzen Bildschirm füllt
   * @param formatRhythm Rhythmus → Text
   */
  constructor(root, { rhythm, sound, onRhythm, onEnd, formatRhythm }) {
    Object.assign(this, { root, sound, onEnd, formatRhythm });
    this.session = new TapSession({ rhythm, sound, onRhythm });
    this.dark = false;
    this.actions = {
      rhythmus: (time) => this.#tapRhythm(time),
      langsamer: () => this.#changeTempo(-1),
      schneller: () => this.#changeTempo(1),
      dunkel: () => this.#setDark(true),
      hell: () => this.#setDark(false),
      beenden: () => this.end(),
    };
    this.#build();
    this.#listen();
    this.#fullscreen();
    keepAwake();
    sound.stayAudible();
    this.timer = setInterval(() => this.#tick(), TICK);
    this.#render();
  }

  end() {
    this.ended = true;
    clearInterval(this.timer);
    clearTimeout(this.feedbackTimer);
    this.listening.abort();
    this.sound.close();
    letSleep();
    this.#leaveFullscreen();
    this.root.replaceChildren();
    delete this.root.dataset.dark;
    this.onEnd();
  }

  #tick() {
    this.session.tick(seconds());
    this.#render();
  }

  #tapRhythm(time) {
    const ok = this.session.tap(time, seconds());
    this.#feedback(ok ? PHASE[this.session.phase.kind] : 'zählt nicht');
  }

  #changeTempo(direction) {
    const ok = this.session.changeTempo(direction, seconds());
    this.#feedback(ok ? `5 % ${direction > 0 ? 'schneller' : 'langsamer'}` : 'Grenze erreicht');
  }

  #setDark(dark) {
    this.dark = dark;
    this.root.toggleAttribute('data-dark', dark);
  }

  #act({ gesture, area, time }) {
    this.sound.resume();
    const action = (this.dark ? IN_THE_DARK : area)?.[gesture];
    if (action) this.actions[action](time);
    if (gesture === 'tipp' && !this.ended) this.#fullscreen();
  }

  #listen() {
    this.listening = new AbortController();
    const { signal } = this.listening;
    const gestures = new Gestures((g) => this.#act(g));
    const on = (type, f, options) => this.root.addEventListener(type, f, { signal, ...options });
    on('pointerdown', (e) => {
      if (e.button !== 0) return;
      const area = AREAS[e.target.closest('[data-area]')?.dataset.area];
      this.root.setPointerCapture(e.pointerId);
      gestures.down(e.pointerId, area, e.timeStamp / 1000);
    });
    on('pointerup', (e) => gestures.up(e.pointerId, e.timeStamp / 1000));
    on('pointercancel', (e) => gestures.cancel(e.pointerId));
    // Kein Menü, kein Markieren, kein Scrollen, kein nachgereichter Klick auf den Startbildschirm.
    on('contextmenu', (e) => e.preventDefault());
    for (const type of ['touchstart', 'touchmove']) on(type, (e) => e.preventDefault(), { passive: false });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { this.sound.resume(); this.#tick(); }
    }, { signal });
  }

  /** Auch nach einem ungewollten Verlassen; der Browser erlaubt es nur aus einem Tipp heraus. */
  async #fullscreen() {
    if (document.fullscreenElement) return;
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      if (this.ended) { this.#leaveFullscreen(); return; }
      await screen.orientation.lock('portrait');     // im Liegen sollen die Flächen nicht wegdrehen
    } catch { /* PC oder Browser ohne Vollbild: geht auch so */ }
  }

  #leaveFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }

  #build() {
    const element = (className, text = '') => Object.assign(document.createElement('div'), { className, textContent: text });
    const holds = AREAS.map((area) => describeHolds(area).join(' · '));
    const sameEverywhere = new Set(holds).size === 1;
    const areas = AREAS.map((area, i) => {
      const box = element(area.small ? 'tap-area small' : 'tap-area');
      box.dataset.area = i;
      for (const side of ['left', 'top', 'width', 'height']) box.style[side] = `${area[side]}%`;
      box.append(element('tap-label', ACTIONS[area.tipp]));
      if (!sameEverywhere && !area.small) box.append(element('tap-hint', holds[i]));
      return box;
    });
    this.status = element('tap-status');
    this.pace = element('');
    this.note = element('tap-hint');
    this.commonHint = sameEverywhere ? holds[0] : '';
    this.status.append(this.pace, this.note);
    this.root.replaceChildren(...areas, this.status);
  }

  #feedback(text) {
    clearTimeout(this.feedbackTimer);
    this.message = text;
    this.feedbackTimer = setTimeout(() => { this.message = ''; this.#render(); }, FEEDBACK);
    this.#render();
  }

  #render() {
    this.pace.textContent = this.formatRhythm(this.session.rhythm);
    this.status.toggleAttribute('data-active', !!this.message);
    this.note.textContent = this.message
      || (!this.session.running && 'Erster Tipp = Einatmen')
      || (mayFallAsleep() && 'Der Bildschirm kann ausgehen. Energiesparmodus aus?')
      || this.commonHint;
  }
}
