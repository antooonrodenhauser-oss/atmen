// „Atmen": Die Töne laufen im Rhythmus, bis die Zeit um ist. Anton gibt die Längen mit dem Finger vor:
// berühren = ausatmen, loslassen = einatmen.
// Kennt weder Bildschirm noch Lautsprecher; `sound` braucht play(tone) → Griff { started, drift, cancel() } und
// silenceFrom(time). Alle Zeiten sind Sekunden auf der Uhr des Handys.
import { LIMITS, pacedRhythm, validRhythm } from './rhythm.js';

// So weit im Voraus werden Töne eingeplant. Ist der Bildschirm aus, weckt Chrome die Seite nach ein paar Minuten nur
// noch einmal pro Minute; bis dahin muss der Vorrat reichen.
export const AHEAD = 150;
/** Kürzere Berührungen ändern nichts. */
export const SHORTEST_HOLD = 1;
const MAX_DRIFT = 0.05;            // weicht die Tonausgabe weiter ab (Anruf, anderer Ohrhörer): neu einplanen
const LATE = 0.2;
const EPS = 1e-6;

const OTHER = { in: 'out', out: 'in' };
const PART = { in: 'inSec', out: 'outSec' };
const validLength = (x) => x !== null && x >= LIMITS.min && x <= LIMITS.max;

export class BreathingSession {
  /** @param onRhythm wird nach jeder Änderung mit dem neuen Rhythmus aufgerufen */
  constructor({ rhythm, sound, onRhythm = () => {} }) {
    Object.assign(this, { sound, onRhythm });
    this.rhythm = { inSec: rhythm.inSec, outSec: rhythm.outSec };
    // Die letzte Phase, die feststeht: { kind, start, end }. Alles danach folgt von selbst aus dem Rhythmus.
    this.phase = null;
    this.held = null;              // liegender Finger: { time, phase: was vorher galt, inhale: Einatemlänge oder null }
    this.released = null;          // letztes Loslassen: { time, nextInhale: Beginn des nächsten automatischen Einatmens }
    this.endsAt = Infinity;
    this.planned = [];             // eingeplante und eben erklungene Töne: { kind, time, handle }
    this.plannedUntil = 0;
  }

  /** Beginnt sofort mit dem Einatmen; nach `duration` Sekunden ist Schluss. */
  start(now, duration) {
    this.phase = { kind: 'in', start: now, end: now + this.rhythm.inSec };
    this.#endAt(now + duration);
    this.#play({ kind: 'in', time: now });
    this.#plan(now + EPS, now);
  }

  /**
   * Stand zum Fortführen in einer neuen Seite; ein gerade liegender Finger zählt nicht.
   * @param gap so viel geht die Uhr, in der das Ergebnis gelten soll, vor
   */
  snapshot(gap) {
    const { kind, start, end } = this.held?.phase ?? this.phase;
    return { rhythm: this.rhythm, phase: { kind, start: start + gap, end: end + gap }, endsAt: this.endsAt + gap };
  }

  /** Führt eine Sitzung aus snapshot() im selben Takt fort. */
  resume({ rhythm, phase: { kind, start, end }, endsAt }, gap, now) {
    this.rhythm = { inSec: rhythm.inSec, outSec: rhythm.outSec };
    this.phase = { kind, start: start - gap, end: end - gap };
    this.#endAt(endsAt - gap);
    this.#plan(now, now);
  }

  remaining(now) { return Math.max(0, this.endsAt - now); }

  isOver(now) { return now >= this.endsAt; }

  extend(seconds, now) {
    this.#endAt(this.endsAt + seconds);
    this.#plan(Math.max(this.plannedUntil, now), now);
  }

  /** Die Phase, die zur Zeit t läuft. */
  phaseAt(t) {
    const fixed = this.phase;
    if (t < fixed.end) return fixed;
    const next = OTHER[fixed.kind];
    const nextSec = this.rhythm[PART[next]];
    const fixedSec = this.rhythm[PART[fixed.kind]];
    const start = fixed.end + Math.floor((t - fixed.end) / (nextSec + fixedSec)) * (nextSec + fixedSec);
    const middle = start + nextSec;
    return t < middle
      ? { kind: next, start, end: middle }
      : { kind: fixed.kind, start: middle, end: middle + fixedSec };
  }

  /** Automatische Töne mit from <= time < to. */
  tones(from, to) {
    const { kind, end } = this.phase;
    const next = OTHER[kind];
    const nextSec = this.rhythm[PART[next]];
    const period = this.rhythm.inSec + this.rhythm.outSec;
    const list = [];
    for (let n = Math.max(0, Math.floor((from - end) / period)); end + n * period < to; n++) {
      list.push({ kind: next, time: end + n * period }, { kind, time: end + n * period + nextSec });
    }
    return list.filter((tone) => tone.time >= from && tone.time < to);
  }

  /**
   * Finger berührt: Das Ausatmen beginnt. Übernommen wird noch nichts, das entscheidet erst das Loslassen.
   * @param time Aufsetzen des Fingers
   * @param now  jetzt; dazwischen kann ein automatischer Ton erklungen sein
   */
  press(time, now = time) {
    const { released } = this;
    const inhale = released && time < released.nextInhale ? time - released.time : null;
    this.held = { time, phase: this.phase, inhale };
    // Bleibt der Finger liegen, endet das Ausatmen spätestens an der Grenze, und die Töne laufen von selbst weiter.
    // Das ist schon jetzt eingeplant und hängt nicht davon ab, dass die Seite dann wach ist.
    this.#begin({ kind: 'out', start: time, end: time + LIMITS.max }, now);
  }

  /**
   * Finger losgelassen: Das Einatmen beginnt, und die Längen gelten ab jetzt.
   * @returns 'kurz' (nichts geändert), 'zu lang' (nichts geändert, Töne laufen schon), 'ok'
   */
  release(time, now = time) {
    const { held } = this;
    if (!held) return null;
    const length = time - held.time;
    if (length < SHORTEST_HOLD) { this.cancelPress(now); return 'kurz'; }
    this.held = null;
    if (length > LIMITS.max) { this.released = null; return 'zu lang'; }
    const before = this.rhythm;
    this.rhythm = this.#adopt(held.inhale, length);
    this.released = { time, nextInhale: time + this.rhythm.inSec + this.rhythm.outSec };
    this.#begin({ kind: 'in', start: time, end: time + this.rhythm.inSec }, now);
    if (before.inSec !== this.rhythm.inSec || before.outSec !== this.rhythm.outSec) this.onRhythm(this.rhythm);
    return 'ok';
  }

  /** Die Berührung gilt nicht: Rhythmus und Takt laufen weiter, als wäre nichts gewesen. */
  cancelPress(now) {
    if (!this.held) return;
    const { time, phase } = this.held;
    this.held = null;
    if (now - time > LIMITS.max) { this.released = null; return; }   // die Töne laufen schon wieder von selbst
    const from = this.#cancelPending(now);
    this.phase = phase;
    this.#plan(from, now);
  }

  /** 5 % schneller (+1) oder langsamer (−1), an derselben Stelle im Atemzug weiter. false: Grenze erreicht. */
  changeTempo(direction, now) {
    const paced = pacedRhythm(this.rhythm, direction);
    if (this.held || !validRhythm(paced)) return false;
    const at = this.#cancelPending(now);
    const current = this.phaseAt(at);
    const factor = paced.inSec / this.rhythm.inSec;
    this.phase = { ...current, end: at + (current.end - at) * factor };
    this.rhythm = paced;
    if (this.released && at < this.released.nextInhale) {
      this.released.nextInhale = this.phase.end + (current.kind === 'in' ? paced.outSec : 0);
    }
    this.#plan(at, now);
    this.onRhythm(this.rhythm);
    return true;
  }

  /**
   * Regelmäßig aufrufen: füllt den Vorrat an eingeplanten Tönen auf.
   * @param slept so viele Sekunden stand die Uhr seit dem letzten Mal still, weil das Handy schlief; sie zählen zur Zeit
   */
  tick(now, slept = 0) {
    this.#endAt(this.endsAt - slept);
    this.planned = this.planned.filter((tone) => tone.time > now - 5 || !tone.handle.started);
    const next = this.planned.find((tone) => !tone.handle.started);
    if (slept || (next && Math.abs(next.handle.drift) > MAX_DRIFT)) this.plannedUntil = this.#cancelPending(now);
    // Verpasste Töne (Handy hat geschlafen) werden ausgelassen, nicht nachgeholt.
    this.#plan(Math.max(this.plannedUntil, now - LATE), now);
  }

  /** Übernimmt die vorgegebenen Längen, soweit sie in den Grenzen liegen; im Zweifel zählt das Ausatmen (zuletzt). */
  #adopt(inhale, exhale) {
    const { rhythm } = this;
    const options = [{ ...rhythm, outSec: exhale }];
    if (validLength(inhale)) {
      options.unshift({ inSec: inhale, outSec: exhale });
      options.push({ ...rhythm, inSec: inhale });
    }
    return options.find(validRhythm) ?? rhythm;
  }

  #endAt(time) {
    this.endsAt = time;
    this.sound.silenceFrom(time);
  }

  /** Eine Phase beginnt von Hand, mit Ton. */
  #begin(phase, now) {
    const from = this.#cancelPending(now);
    // Der automatische Ton für denselben Beginn kann schon unterwegs sein.
    const heard = this.planned.some((tone) => tone.kind === phase.kind && tone.time >= phase.start);
    this.phase = phase;
    if (!heard) this.#play({ kind: phase.kind, time: now });
    this.#plan(from, now);
  }

  /** Nimmt alle noch nicht begonnenen Töne zurück. Liefert, ab wann neu geplant werden darf. */
  #cancelPending(now) {
    this.planned = this.planned.filter((tone) => {
      if (tone.handle.started) return true;
      tone.handle.cancel();
      return false;
    });
    // Mit Verzögerung bis zum Ohrhörer ist ein Ton schon unterwegs, bevor er zu hören ist.
    return Math.max(now, ...this.planned.map((tone) => tone.time + EPS));
  }

  #plan(from, now) {
    const to = Math.min(now + AHEAD, this.endsAt);
    for (const tone of to > from ? this.tones(from, to) : []) this.#play(tone);
    this.plannedUntil = Math.max(from, to);
  }

  #play(tone) {
    if (tone.time >= this.endsAt) return;
    const handle = this.sound.play(tone);
    if (handle) this.planned.push({ ...tone, handle });
  }
}
