// Bildschirm beim Atmen: baut die Flächen aus der Belegung, führt die Aktionen aus, zeigt Zeit und Rückmeldung,
// schaltet dunkel und hell und macht Schluss, wenn die Zeit um ist.
import { keepAwake, letSleep, mayFallAsleep } from './awake.js';
import { AREAS, EVERYWHERE, READOUTS } from './breathing-controls.js';
import { BreathingSession } from './breathing-session.js';
import { Gestures } from './gestures.js';
import { clearRunning, saveRunning } from './running.js';

const TICK = 1;
const FEEDBACK = 1200;
const SOUND_PATIENCE = 700;        // ms, bis der Hinweis kommt, dass der Ton eine Berührung braucht
const VOLUME_PATIENCE = 500;       // ms, so lange wartet der erste Ton darauf, dass die Lautstärke gesetzt ist
const MORE_TIME = 5 * 60;
const DARK_AFTER = 60;             // Sekunden ohne Berührung, bis es von selbst dunkel wird
const JUST_NOW = 3;                // ist die Zeit schon länger um, hat Anton das Handy womöglich gerade wieder eingeschaltet
const SLEPT = 2;                   // ab so vielen Sekunden Unterschied zwischen den Uhren hat das Handy geschlafen
const seconds = () => performance.now() / 1000;
// Diese Uhr läuft auch weiter, wenn das Handy schläft; performance.now() steht dann womöglich.
const clockGap = () => Date.now() / 1000 - seconds();

export class BreathingScreen {
  /**
   * Das Atmen beginnt von selbst, sobald der Ton läuft; gibt Chrome ihn nicht frei, beim ersten Tipp irgendwo.
   * @param root leeres Element, das den ganzen Bildschirm füllt
   * @param volume PhoneVolume aus volume.js
   * @param percent Lautstärke für diese Sitzung
   * @param onClose Anton will zurück ins Menü
   * @param formatRhythm Rhythmus → Text
   * @param running laufende Sitzung einer früheren Seite, die fortgeführt werden soll (aus running.js), oder null
   */
  constructor(root, { rhythm, minutes, sound, volume, percent, onRhythm, onClose, formatRhythm, running = null }) {
    Object.assign(this, { root, minutes, sound, volume, onClose, formatRhythm, running });
    this.session = new BreathingSession({ rhythm, sound, onRhythm });
    this.stage = 'wartet';         // 'wartet' | 'läuft' | 'zuEnde' | 'zu'
    this.dark = false;
    this.actions = {
      starten: () => this.sound.resume(),
      ausatmen: (time) => { this.session.press(time, seconds()); this.#feedback('Ausatmen', Infinity); },
      einatmen: (time) => this.#release(time),
      dochNicht: () => { this.session.cancelPress(seconds()); this.#feedback(''); },
      langsamer: () => this.#changeTempo(-1),
      schneller: () => this.#changeTempo(1),
      mehrZeit: () => { this.session.extend(MORE_TIME, seconds()); this.#tick(); },
      leiser: () => this.#changeVolume(-1),
      lauter: () => this.#changeVolume(1),
      dunkel: () => this.#setDark(true),
      hell: () => this.#setDark(false),
      beenden: () => this.#close(),
      menue: () => this.#close(),
    };
    this.#build();
    this.#listen();
    this.#fullscreen();
    setTimeout(() => { this.soundBlocked = this.stage === 'wartet'; this.#render(); }, SOUND_PATIENCE);
    const prepared = running ? null : this.#prepareVolume(percent);
    sound.whenRunning(async () => { await prepared; this.#begin(); });
  }

  /** Fertig, sobald die Lautstärke gesetzt ist, spätestens nach kurzer Zeit. Kommt sie später noch, verschwindet der Hinweis. */
  #prepareVolume(percent) {
    const set = this.volume.begin(percent, this.minutes * 60).then((ok) => { this.volumeMissing = !ok; this.#render(); });
    const late = new Promise((done) => setTimeout(done, VOLUME_PATIENCE)).then(() => { this.volumeMissing ??= true; });
    return Promise.race([set, late]);
  }

  #begin() {
    if (this.stage !== 'wartet') return;
    this.stage = 'läuft';
    this.clockGap = clockGap();
    keepAwake();
    this.sound.stayAudible();
    this.#darkSoon();
    if (this.running) this.session.resume(this.running, this.clockGap, seconds());
    else this.session.start(seconds(), this.minutes * 60);
    this.#tick();
  }

  #tick() {
    if (this.stage !== 'läuft') return;
    clearTimeout(this.timer);
    const gap = clockGap();
    const slept = gap - this.clockGap;
    if (Math.abs(slept) > SLEPT) this.clockGap = gap;
    const now = seconds();
    this.session.tick(now, slept > SLEPT ? slept : 0);
    if (this.session.isOver(now)) { this.#timeIsUp(); return; }
    saveRunning(this.session.snapshot(gap));
    this.timer = setTimeout(() => this.#tick(), Math.min(TICK, this.session.remaining(now)) * 1000 + 1);
    this.#render();
  }

  /** Schluss ohne ein Zeichen: schwarz und still. MacroDroid schaltet den Bildschirm aus; ohne es geht er von selbst aus. */
  #timeIsUp() {
    this.stage = 'zuEnde';
    this.#setDark(true);
    this.#stop({ screenOff: !document.hidden && seconds() - this.session.endsAt < JUST_NOW });
  }

  #stop({ screenOff = false } = {}) {
    clearTimeout(this.timer);
    clearTimeout(this.darkTimer);
    clearTimeout(this.feedbackTimer);
    clearRunning();
    this.sound.close();
    this.volume.end({ screenOff });
    letSleep();
  }

  #close() {
    if (this.stage !== 'zuEnde') this.#stop();
    this.stage = 'zu';
    this.listening.abort();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    this.#setDark(false);
    this.root.replaceChildren();
    this.onClose();
  }

  #release(time) {
    const result = this.session.release(time, seconds());
    this.#feedback({ ok: 'Einatmen', 'zu lang': 'Zu lang, zählt nicht' }[result] ?? '');
  }

  #changeTempo(direction) {
    const ok = this.session.changeTempo(direction, seconds());
    this.#feedback(ok ? `5 % ${direction > 0 ? 'schneller' : 'langsamer'}` : 'Grenze erreicht');
  }

  async #changeVolume(direction) {
    const percent = await this.volume.step(direction);
    if (this.stage !== 'läuft') return;
    this.volumeMissing = percent === null;
    this.#feedback(percent === null ? '' : `Lautstärke ${percent} %`);
  }

  #setDark(dark) {
    this.dark = dark;
    this.root.toggleAttribute('data-dark', dark);
  }

  /** Zählt die Zeit bis zum Dunkelwerden von vorn. */
  #darkSoon() {
    clearTimeout(this.darkTimer);
    if (this.stage === 'läuft' && !this.dark) this.darkTimer = setTimeout(() => this.#setDark(true), DARK_AFTER * 1000);
  }

  #act({ gesture, area, time }) {
    if (this.stage === 'läuft') {
      this.sound.resume();
      // Die Zeit kann in dieser Sekunde abgelaufen sein.
      if (this.session.isOver(seconds())) { this.#timeIsUp(); return; }
    }
    const action = area?.[gesture];
    if (action) this.actions[action](time);
    // Auch nach einem ungewollten Verlassen; Chrome erlaubt es nur beim Loslassen.
    if (gesture === 'loslassen' && (this.stage === 'wartet' || this.stage === 'läuft')) this.#fullscreen();
  }

  #areaAt(target) {
    if (this.stage !== 'läuft') return EVERYWHERE[this.stage];
    return this.dark ? EVERYWHERE.dunkel : AREAS[target.closest('[data-area]')?.dataset.area];
  }

  #listen() {
    this.listening = new AbortController();
    const { signal } = this.listening;
    const gestures = new Gestures((g) => this.#act(g));
    const on = (type, f, options) => this.root.addEventListener(type, f, { signal, ...options });
    on('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.root.setPointerCapture(e.pointerId);
      clearTimeout(this.darkTimer);                    // nie dunkel, solange ein Finger liegt
      gestures.down(e.pointerId, this.#areaAt(e.target), e.timeStamp / 1000);
    });
    const lifted = () => { if (!gestures.touch) this.#darkSoon(); };
    on('pointerup', (e) => { gestures.up(e.pointerId, e.timeStamp / 1000); lifted(); });
    on('pointercancel', (e) => { gestures.cancel(e.pointerId, e.timeStamp / 1000); lifted(); });
    // Kein Menü, kein Markieren, kein Scrollen, kein nachgereichter Klick auf das Menü.
    on('contextmenu', (e) => e.preventDefault());
    for (const type of ['touchstart', 'touchmove']) on(type, (e) => e.preventDefault(), { passive: false });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      if (this.stage === 'läuft') { this.sound.resume(); this.#tick(); }
      if (this.stage === 'zuEnde') this.#close();      // Handy wieder eingeschaltet: Menü
    }, { signal });
  }

  async #fullscreen() {
    // Die installierte App füllt den Bildschirm schon (Manifest); hier nochmal zeigte Chrome nur einen hellen Hinweis.
    if (matchMedia('(display-mode: fullscreen)').matches) return;
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      if (this.stage === 'zu') { document.exitFullscreen().catch(() => {}); return; }
      await screen.orientation.lock('portrait');     // im Liegen sollen die Flächen nicht wegdrehen
    } catch { /* ohne Berührung, am PC oder in einem Browser ohne Vollbild: geht auch so */ }
  }

  #build() {
    const element = (className, text = '') => Object.assign(document.createElement('div'), { className, textContent: text });
    const place = (box, where) => {
      for (const side of ['left', 'top', 'width', 'height']) box.style[side] = `${where[side]}%`;
      return box;
    };
    const areas = AREAS.map((area, i) => {
      const box = place(element(area.key ? 'area key' : 'area'), area);
      box.dataset.area = i;
      if (area.text) box.append(element('label', area.text));
      if (area.hint) box.append(element('hint', area.hint));
      return box;
    });
    this.time = place(element('readout time'), READOUTS.zeit);
    this.pace = element('label');
    this.note = element('hint');
    const rhythm = place(element('readout'), READOUTS.rhythmus);
    rhythm.append(this.pace, this.note);
    this.root.replaceChildren(...areas, this.time, rhythm);
  }

  #feedback(text, duration = FEEDBACK) {
    clearTimeout(this.feedbackTimer);
    this.message = text;
    if (text && duration < Infinity) {
      this.feedbackTimer = setTimeout(() => { this.message = ''; this.#render(); }, duration);
    }
    this.#render();
  }

  #render() {
    const waiting = this.stage === 'wartet';
    const left = Math.ceil(waiting ? this.minutes * 60 : this.session.remaining(seconds()));
    this.time.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    this.pace.textContent = this.formatRhythm(this.session.rhythm);
    this.note.toggleAttribute('data-active', waiting || !!this.message);
    this.note.textContent = this.message
      || (waiting && (this.soundBlocked ? 'Einmal antippen, dann geht es los' : 'Gleich geht es los'))
      || (this.volumeMissing && 'Lautstärke nicht gestellt: MacroDroid antwortet nicht')
      || (mayFallAsleep() && 'Der Bildschirm kann ausgehen. Energiesparmodus aus?')
      || 'Berühren = ausatmen, loslassen = einatmen';
  }
}
