// Ablauf einer Sitzung: anlernen → (messen) → Takt, wahlweise mit Sync-Alarm.
// Kennt weder Bluetooth noch Lautsprecher noch Bildschirm; alle Zeiten sind Sekunden auf der Uhr des Handys.
import { learnAxis } from './axis-learner.js';
import { BreathDetector } from './breath-detector.js';
import { Calibrator } from './calibrator.js';
import { Metronome } from './metronome.js';
import { pacedRhythm, validRhythm } from './rhythm.js';
import { ALARM_AFTER, SyncMonitor } from './sync-monitor.js';
import { dot } from './vec.js';

const LEAD = 1.5;                 // Vorlauf bis zum ersten Ton
// Anlernen: Bewertet werden immer die letzten LEARN_WINDOW Takte, zum ersten Mal nach LEARN_FIRST Takten. Am Anfang
// ist man oft noch nicht im Takt; deshalb muss das Ergebnis LEARN_STABLE Takte lang sicher sein und gleich bleiben.
const LEARN_WINDOW = 1.5;
const LEARN_FIRST = 1.5;
const LEARN_STABLE = 1.25;
const LEARN_MAX = 6;              // danach gilt die beste Schätzung, als unsicher gekennzeichnet
const MIN_SIGNAL = 3;             // Milli-g

export class Session {
  /**
   * @param calibrate true: erst den eigenen Rhythmus messen
   * @param sync      true: Alarm, wenn der Atem nicht zum Takt passt
   * @param alarmAfter so viele Töne daneben in Folge, dann kommt der Alarm
   */
  constructor({ calibrate, sync, rhythm, windowSec, alarmAfter = ALARM_AFTER.default, onRhythm = () => {} }) {
    Object.assign(this, { calibrate, sync, rhythm, windowSec, alarmAfter, onRhythm });
    this.detector = new BreathDetector();
    this.calibrator = new Calibrator();
    this.stage = 'wait';          // 'wait' | 'learn' | 'measure' | 'pace'
    this.metronome = null;
    this.monitor = null;
    this.onsets = [];
    this.unsure = false;
    this.lastTime = null;
    this.tempo = 0;               // Schritte „schneller" (positiv) oder „langsamer" (negativ), gilt nur in dieser Sitzung
  }

  /** Der Rhythmus, in dem die Töne gerade kommen. */
  get paced() { return pacedRhythm(this.rhythm, this.tempo); }

  get alarm() { return !!this.monitor?.alarm && this.sync; }

  /** Töne im Zeitraum from <= time < to; alarm = deutlich anderer Ton. */
  tones(from, to) {
    return this.metronome ? this.metronome.tones(from, to).map((tone) => ({ ...tone, alarm: this.alarm })) : [];
  }

  push(sample) {
    const { t } = sample;
    const previous = this.lastTime ?? t;
    this.lastTime = t;
    if (this.stage === 'wait') this.#learn(t, true);

    const { onset, moved, postureChanged } = this.detector.push(sample);
    if (moved) {
      this.calibrator.reset();
      if (this.stage === 'learn') this.#restartLearning(t);
      if (sample.gap) this.monitor?.blind(previous, t);
    }
    if (postureChanged && this.stage !== 'learn') this.#learn(t, this.stage === 'measure');
    if (onset) this.#onset(onset);
    if (this.stage === 'learn') this.#tryLearn(t);
    if (this.stage === 'pace' && this.monitor) {
      if (this.detector.direction === 0) this.monitor.blind(t);
      this.monitor.advance(t);
    } else if (this.monitor) {
      this.monitor.blind(t);
      this.monitor.advance(t);
    }
  }

  /** Jederzeit neu messen. Ist die Richtung bekannt, geht es sofort los. */
  recalibrate() {
    this.calibrate = true;
    this.calibrator.reset();
    if (this.stage === 'pace') this.#measure();
  }

  setSync(on) {
    this.sync = on;
    this.#watch();
  }

  setWindow(windowSec) {
    this.windowSec = windowSec;
    if (this.monitor) this.monitor.windowSec = windowSec;
  }

  /**
   * Takt um einen Schritt schneller (+1) oder langsamer (−1). Die Töne vor `at` sind schon eingeplant; ab dort läuft
   * der neue Takt an derselben Stelle im Atemzug weiter. Außerhalb der Grenzen oder ohne Takt: keine Änderung.
   */
  changeTempo(direction, at) {
    const paced = pacedRhythm(this.rhythm, this.tempo + direction);
    if (!this.metronome || !validRhythm(paced)) return false;
    this.tempo += direction;
    const old = this.metronome;
    const sinceTone = old.position(at);
    const elapsed = sinceTone < old.inSec
      ? sinceTone / old.inSec * paced.inSec
      : paced.inSec + (sinceTone - old.inSec) / old.outSec * paced.outSec;
    this.metronome = new Metronome(at - elapsed, paced);
    if (this.stage === 'learn') this.#restartLearning(this.lastTime ?? at);
    this.#watch();
    return true;
  }

  setAlarmAfter(alarmAfter) {
    this.alarmAfter = alarmAfter;
    if (this.monitor) this.monitor.alarmAfter = alarmAfter;
  }

  /** Ein und aus sind vertauscht: Richtung umdrehen und einen damit gemessenen Rhythmus mit. */
  flip() {
    if (!this.detector.axis) return;
    this.detector.flip();
    this.unsure = false;
    this.calibrator.reset();
    this.onsets = [];
    if (this.measuredHere && this.stage === 'pace') {
      const { inSec, outSec } = this.rhythm;
      const pacedIn = this.metronome.inSec;
      this.#setRhythm({ inSec: outSec, outSec: inSec }, { keepTempo: true });
      this.metronome = new Metronome(this.metronome.start + pacedIn, this.paced);
    }
    this.#watch();
  }

  #setRhythm(rhythm, { keepTempo = false } = {}) {
    this.rhythm = rhythm;
    if (!keepTempo) this.tempo = 0;
    this.onRhythm(rhythm);
  }

  #learn(t, newTones) {
    this.stage = 'learn';
    this.detector.clearAxis();
    this.calibrator.reset();
    this.measuredHere = false;
    if (newTones) { this.metronome = new Metronome(t + LEAD, this.paced); this.monitor = null; }
    this.#restartLearning(t);
  }

  #restartLearning(t) {
    this.learnFrom = Math.max(t, this.metronome.start);
    this.nextTry = 0;
    this.candidate = null;
  }

  #tryLearn(t) {
    const { period } = this.metronome;
    const cycles = (t - this.learnFrom) / period;
    if (cycles < LEARN_FIRST || t < this.nextTry) return;
    this.nextTry = t + 0.5;
    const recent = this.detector.history.filter((h) => h.t >= t - LEARN_WINDOW * period);
    const found = learnAxis(recent, this.metronome);
    this.weak = found.depth < MIN_SIGNAL;
    if (this.weak || !found.sure) this.candidate = null;
    else if (!this.candidate || dot(this.candidate.axis, found.axis) < 0.7) this.candidate = { axis: found.axis, since: t };
    const stable = !!this.candidate && t - this.candidate.since >= LEARN_STABLE * period;
    if (this.weak || (!stable && cycles < LEARN_MAX)) return;
    this.unsure = !stable;
    this.detector.setAxis(found.axis, found.depth);
    if (this.calibrate) this.#measure();
    else { this.stage = 'pace'; if (!this.monitor) this.#watch(); }
  }

  #measure() {
    this.stage = 'measure';
    this.metronome = null;
    this.monitor = null;
    this.calibrator.reset();
  }

  #onset(onset) {
    this.onsets.push(onset);
    if (this.onsets.length > 60) this.onsets.shift();
    if (onset.kind === 'in') this.monitor?.addInhale(onset.time);
    if (this.stage !== 'measure') return;
    const rhythm = this.calibrator.add(onset);
    if (!rhythm) return;
    this.calibrate = false;
    this.measuredHere = true;
    this.#setRhythm(rhythm);
    // Der Takt setzt dort ein, wo das nächste Einatmen zu erwarten ist.
    const period = rhythm.inSec + rhythm.outSec;
    let start = onset.time + period;
    while (start < this.lastTime + 0.5) start += period;
    this.metronome = new Metronome(start, rhythm);
    this.stage = 'pace';
    this.#watch();
  }

  /** Beginnt die Bewertung mit dem nächsten vollen Takt, frühestens beim zweiten Ton. */
  #watch() {
    this.monitor = null;
    if (!this.sync || this.stage !== 'pace') return;
    this.monitor = new SyncMonitor(this.metronome, this.windowSec, this.alarmAfter);
    this.monitor.next = Math.max(1, this.monitor.cycleOf(this.lastTime) + 1);
  }
}
