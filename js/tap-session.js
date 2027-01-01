// Tipp-Modus: Anton tippt seinen Atemrhythmus vor, die Töne laufen darin weiter.
// Kennt weder Bildschirm noch Lautsprecher; `sound` braucht nur play(tone) → Griff { started, drift, cancel() }.
// Alle Zeiten sind Sekunden auf der Uhr des Handys.
import { pacedRhythm, validRhythm } from './rhythm.js';

// So weit im Voraus werden Töne eingeplant. Ist der Bildschirm aus, weckt Chrome die Seite nach ein paar Minuten nur
// noch einmal pro Minute; bis dahin muss der Vorrat reichen.
export const AHEAD = 150;
const QUIET_SHIFT = 0.4;           // Tipp höchstens so lange nach dem automatischen Ton: kein zweiter Ton
const MAX_DRIFT = 0.05;            // weicht die Tonausgabe weiter ab (Anruf, anderer Ohrhörer): neu einplanen
const LATE = 0.2;
const EPS = 1e-6;

const OTHER = { in: 'out', out: 'in' };
const PART = { in: 'inSec', out: 'outSec' };

export class TapSession {
  /** @param onRhythm wird mit dem benutzten Rhythmus aufgerufen: beim ersten Tipp und nach jeder Änderung */
  constructor({ rhythm, sound, onRhythm = () => {} }) {
    Object.assign(this, { sound, onRhythm });
    this.rhythm = { inSec: rhythm.inSec, outSec: rhythm.outSec };
    // Die letzte Phase, die durch eine Eingabe feststeht; alles danach folgt von selbst aus dem Rhythmus.
    // { kind, start, end, tapped: mit einem Tipp begonnen, before: Beginn der Phase davor }
    this.phase = null;
    this.planned = [];             // eingeplante und eben erklungene Töne: { kind, time, handle }
    this.plannedUntil = 0;
  }

  get running() { return !!this.phase; }

  /** Die Phase, die zur Zeit t läuft. */
  phaseAt(t) {
    const fixed = this.phase;
    if (t < fixed.end) return fixed;
    const next = OTHER[fixed.kind];
    const nextSec = this.rhythm[PART[next]];
    const fixedSec = this.rhythm[PART[fixed.kind]];
    const n = Math.floor((t - fixed.end) / (nextSec + fixedSec));
    const start = fixed.end + n * (nextSec + fixedSec);
    const middle = start + nextSec;
    return t < middle
      ? { kind: next, start, end: middle, tapped: false, before: n ? start - fixedSec : fixed.start }
      : { kind: fixed.kind, start: middle, end: middle + fixedSec, tapped: false, before: start };
  }

  /** Automatische Töne mit from <= time < to. */
  tones(from, to) {
    if (!this.phase) return [];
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
   * Tipp auf die Rhythmus-Fläche.
   * @param time Aufsetzen des Fingers
   * @param now  jetzt (Loslassen); dazwischen kann ein automatischer Ton erklungen sein
   * @returns false, wenn der Tipp die Grenzen verletzt und nichts ändert
   */
  tap(time, now = time) {
    if (!this.phase) {
      this.#begin({ kind: 'in', start: time, before: null }, now);
      return true;
    }
    const current = this.phaseAt(time);
    const since = time - current.start;
    // Kurz nach einem automatischen Ton: Die Phase davor sollte länger sein, die laufende beginnt erst jetzt.
    const shift = !current.tapped && since < (current.end - current.start) / 2;
    const ended = shift ? OTHER[current.kind] : current.kind;
    const endedStart = shift ? current.before : current.start;
    const rhythm = { ...this.rhythm, [PART[ended]]: time - endedStart };
    if (!validRhythm(rhythm)) return false;
    this.rhythm = rhythm;
    this.#begin({ kind: OTHER[ended], start: time, before: endedStart }, now, shift && since <= QUIET_SHIFT + EPS);
    return true;
  }

  /** 5 % schneller (+1) oder langsamer (−1), an derselben Stelle im Atemzug weiter. false: Grenze erreicht. */
  changeTempo(direction, now) {
    const paced = pacedRhythm(this.rhythm, direction);
    if (!validRhythm(paced)) return false;
    if (this.phase) {
      const at = this.#cancelPending(now);
      const current = this.phaseAt(at);
      const factor = paced.inSec / this.rhythm.inSec;
      this.phase = { ...current, end: at + (current.end - at) * factor };
      this.rhythm = paced;
      this.#plan(at, now);
    } else this.rhythm = paced;
    this.onRhythm(this.rhythm);
    return true;
  }

  /** Regelmäßig aufrufen: füllt den Vorrat an eingeplanten Tönen auf. */
  tick(now) {
    if (!this.phase) return;
    this.planned = this.planned.filter((tone) => tone.time > now - 5 || !tone.handle.started);
    const next = this.planned.find((tone) => !tone.handle.started);
    if (next && Math.abs(next.handle.drift) > MAX_DRIFT) this.plannedUntil = this.#cancelPending(now);
    // Verpasste Töne (Handy hat geschlafen) werden ausgelassen, nicht nachgeholt.
    this.#plan(Math.max(this.plannedUntil, now - LATE), now);
  }

  #begin({ kind, start, before }, now, silent = false) {
    const from = this.#cancelPending(now);
    // Der automatische Ton für denselben Phasenbeginn kann zwischen Aufsetzen und Loslassen schon gekommen sein.
    const heard = this.planned.some((tone) => tone.kind === kind && tone.time >= start);
    this.phase = { kind, start, end: start + this.rhythm[PART[kind]], tapped: true, before };
    if (!silent && !heard) this.#play({ kind, time: now });
    this.#plan(from, now);
    this.onRhythm(this.rhythm);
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
    const to = now + AHEAD;
    if (to <= from) return;
    for (const tone of this.tones(from, to)) this.#play(tone);
    this.plannedUntil = to;
  }

  #play(tone) {
    const handle = this.sound.play(tone);
    if (handle) this.planned.push({ ...tone, handle });
  }
}
