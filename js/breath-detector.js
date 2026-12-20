// Erkennt aus der Bewegung des Brustkorbs, wann ein Ein- oder Ausatmen beginnt.
//
// Beim Atmen kippt der Sensor auf der Brust um wenige Grad. Dadurch verteilt sich die Erdanziehung anders auf seine
// drei Achsen. In welche Richtung, hängt von der Lage ab; `setAxis` legt sie fest (siehe axis-learner.js), und der
// Detektor führt sie danach langsam nach. Entlang dieser Richtung steigt die Kurve beim Einatmen und fällt beim Ausatmen.
import { STEP } from './resampler.js';
import { angleDeg, dot, mainDirection, median, norm, quantile, scale, unit } from './vec.js';

const CUTOFF_HZ = 1;                                  // darüber liegt der Herzschlag
const FILTER_DELAY = Math.SQRT2 / (2 * Math.PI * CUTOFF_HZ);
const KEEP = 60;                                      // Sekunden Verlauf
const CONFIRM = 0.25;                                 // Umkehr gilt ab diesem Anteil der Atemtiefe als sicher
const HINT = 0.06;                                    // ab hier zeigt die Anzeige die Umkehr schon an …
const HINT_MIN = 2;                                   // … mindestens aber ab so viel Milli-g, sonst flackert sie
const SMOOTH = 0.4;                                   // halbe Breite der Glättung beim Zurückrechnen (Sekunden)
const BACK = 2.2;                                     // 1 = gerader Anstieg, 2,4 = ganz sanfter Beginn
const MIN_DEPTH = 3;                                  // Milli-g; weniger ist von Rauschen nicht zu trennen
const POSTURE_DEG = 15;
const QUIET = 1.5;                                    // so lange ruhig, bis eine Bewegung als beendet gilt
const REFINE_EVERY = 5;
const DEPTH_EVERY = 0.5;

/** Tiefpass 2. Ordnung (Butterworth) für einen Vektor. */
class LowPass {
  constructor() {
    const k = Math.tan(Math.PI * CUTOFF_HZ * STEP);
    const n = 1 / (1 + Math.SQRT2 * k + k * k);
    this.b = k * k * n;
    this.a1 = 2 * (k * k - 1) * n;
    this.a2 = (1 - Math.SQRT2 * k + k * k) * n;
    this.reset();
  }
  reset() { this.x = null; }
  push(v) {
    if (!this.x) { this.x = [v, v]; this.y = [v, v]; }
    const out = v.map((value, i) =>
      this.b * (value + 2 * this.x[0][i] + this.x[1][i]) - this.a1 * this.y[0][i] - this.a2 * this.y[1][i]);
    this.x = [v, this.x[0]];
    this.y = [out, this.y[0]];
    return out;
  }
}

export class BreathDetector {
  constructor() {
    this.filter = new LowPass();
    this.axis = null;
    this.forgetHistory();
  }

  forgetHistory() {
    this.filter.reset();
    this.history = [];            // { t, v } geglättet; t ist bereits um die Verzögerung des Filters berichtigt
    this.movingUntil = -Infinity;
    this.#restartTracking();
  }

  /** Richtung, entlang der Einatmen positiv ist, und die Atemtiefe (Milli-g) beim Anlernen. */
  setAxis(axis, depth) {
    this.axis = unit(axis);
    this.learnedDepth = depth;
    this.swings = [];
    this.depthAt = undefined;
    this.gravity = this.#meanOver(4);
    this.lastRefine = this.history.at(-1)?.t ?? 0;
    this.strayed = 0;
    this.#restartTracking();
  }

  clearAxis() { this.axis = null; this.#restartTracking(); }

  flip() { if (this.axis) this.setAxis(scale(this.axis, -1), this.learnedDepth); }

  #restartTracking() {
    this.direction = 0;           // +1 einatmen, -1 ausatmen, 0 unbekannt
    this.hint = 0;                // wie direction, aber früher und ohne Gewähr (nur für die Anzeige)
    this.high = this.low = null;
  }

  get moving() { return (this.history.at(-1)?.t ?? 0) < this.movingUntil; }

  value(v) { return this.axis ? dot(v, this.axis) : 0; }

  /** Atemtiefe, an der sich die Schwellen ausrichten. Folgt auch, wenn der Atem flacher wird. */
  get depth() {
    const now = this.history.at(-1)?.t ?? 0;
    if (!(now - this.depthAt < DEPTH_EVERY)) { this.depthAt = now; this.currentDepth = this.#measureDepth(); }
    return this.currentDepth;
  }

  #measureDepth() {
    const recent = this.history.slice(-Math.round(20 / STEP)).map((h) => this.value(h.v));
    const range = recent.length > 10 / STEP ? quantile(recent, 0.97) - quantile(recent, 0.03) : Infinity;
    const usual = this.swings.length >= 3 ? median(this.swings) : this.learnedDepth;
    return Math.max(MIN_DEPTH, Math.min(usual, range));
  }

  /**
   * @param sample { t, a, gap } vom Resampler
   * @returns { onset, moved, postureChanged }; onset = { kind: 'in'|'out', time, detectedAt } oder null.
   *          `time` ist der zurückgerechnete Beginn des Atemzugs, `detectedAt` der Moment der Erkennung.
   */
  push(sample) {
    const result = { onset: null, moved: false, postureChanged: false };
    if (sample.gap) { this.forgetHistory(); result.moved = true; }
    const point = { t: sample.t - FILTER_DELAY, v: this.filter.push(sample.a) };
    this.history.push(point);
    if (this.history[0].t < point.t - KEEP) this.history.shift();

    const wasMoving = this.wasMoving;
    if (this.#isMovement()) this.movingUntil = point.t + QUIET;
    this.wasMoving = this.moving;
    if (this.wasMoving) {
      if (!wasMoving) result.moved = true;
      this.#restartTracking();
      return result;
    }
    if (wasMoving) {
      this.history = this.history.slice(-Math.round(1 / STEP));   // Bewegung nicht in Tiefe und Richtung einrechnen
      if (this.axis && angleDeg(this.#meanOver(1), this.gravity) > POSTURE_DEG) result.postureChanged = true;
    }
    if (!this.axis) return result;

    result.onset = this.#track(point, sample.t);
    if (point.t - this.lastRefine >= REFINE_EVERY) {
      this.lastRefine = point.t;
      if (this.#refineAxis()) result.postureChanged = true;
    }
    return result;
  }

  #meanOver(seconds) {
    const part = this.history.slice(-Math.round(seconds / STEP));
    return [0, 1, 2].map((k) => part.reduce((s, h) => s + h.v[k] / part.length, 0));
  }

  /** Umdrehen oder Zurechtrücken: viel mehr Änderung in einer Sekunde, als Atmen je macht. */
  #isMovement() {
    const now = this.history.at(-1).v;
    const before = this.history.at(-Math.round(1 / STEP))?.v;
    return !!before && norm(now.map((x, k) => x - before[k])) > Math.max(80, this.axis ? 3 * this.depth : 0);
  }

  #track(point, detectedAt) {
    const s = this.value(point.v);
    const here = { t: point.t, s };
    if (!this.high || s > this.high.s) this.high = here;
    if (!this.low || s < this.low.s) this.low = here;
    const depth = this.depth;
    const rise = s - this.low.s;
    const fall = this.high.s - s;

    if (this.direction !== 0) {
      const back = this.direction > 0 ? fall : rise;
      const limit = Math.max(HINT_MIN, HINT * depth);
      if (back > limit) this.hint = -this.direction;
      else if (back < limit / 2) this.hint = this.direction;
    }

    if (this.direction <= 0 && rise > CONFIRM * depth && (this.direction < 0 || this.low.t > this.high.t)) {
      return this.#turn(1, this.low, here, depth, detectedAt);
    }
    if (this.direction >= 0 && fall > CONFIRM * depth && (this.direction > 0 || this.high.t > this.low.t)) {
      return this.#turn(-1, this.high, here, depth, detectedAt);
    }
    return null;
  }

  #turn(direction, extreme, here, depth, detectedAt) {
    const first = this.direction === 0;
    const time = this.#onsetTime(direction, extreme, depth);
    if (!first) {
      this.swings.push(Math.abs(extreme.s - this.lastExtreme));
      if (this.swings.length > 8) this.swings.shift();
    }
    this.lastExtreme = extreme.s;
    this.direction = this.hint = direction;
    if (direction > 0) this.high = here; else this.low = here;
    // Der erste Wendepunkt nach einer Unterbrechung hat keinen sicheren Vorgänger; er zählt nicht als Atemzug.
    return first ? null : { kind: direction > 0 ? 'in' : 'out', time, level: extreme.s, detectedAt };
  }

  /**
   * In einer Atempause ist die Kurve flach, ihr tiefster Punkt liegt dann irgendwo in der Pause. Deshalb wird der
   * Beginn aus dem Anstieg zurückgerechnet: aus den Momenten, in denen 10 % und 20 % der Atemtiefe erreicht sind.
   */
  #onsetTime(direction, extreme, depth) {
    const lead = SMOOTH + 1;
    const tail = this.history.slice(-Math.round((this.history.at(-1).t - extreme.t + lead) / STEP) - 1);
    const raw = tail.map((h) => this.value(h.v));
    // Hier liegt der Wendepunkt schon zurück. Deshalb darf beidseitig geglättet werden, das verschiebt nichts
    // und nimmt den Rest des Herzschlags heraus.
    const curve = raw.map((_, i) => {
      const w = Math.min(Math.round(SMOOTH / STEP), i, raw.length - 1 - i);
      let sum = 0;
      for (let k = i - w; k <= i + w; k++) sum += raw[k];
      return sum / (2 * w + 1);
    });
    const from = tail.findIndex((h) => h.t >= extreme.t - SMOOTH);
    let turn = from;
    for (let i = from; i < curve.length; i++) if ((curve[i] - curve[turn]) * direction < 0) turn = i;

    const reached = 0.9 * Math.abs(curve.at(-1) - curve[turn]);
    const upper = Math.min(0.2 * depth, reached);
    const crossing = (height) => {
      const level = curve[turn] + direction * height;
      for (let i = curve.length - 1; i > turn; i--) {
        if ((curve[i - 1] - level) * direction <= 0 && (curve[i] - level) * direction > 0) {
          return tail[i - 1].t + (STEP * (level - curve[i - 1])) / (curve[i] - curve[i - 1]);
        }
      }
      return tail[turn].t;
    };
    const early = crossing(upper / 2);
    const late = crossing(upper);
    return Math.max(tail[turn].t, early - BACK * (late - early));
  }

  /** Führt die Richtung langsam nach. Liefert true, wenn sie dauerhaft nicht mehr zur angelernten passt. */
  #refineAxis() {
    const part = this.history.slice(-Math.round(30 / STEP));
    if (part.length < 20 / STEP) return false;
    const { axis, share } = mainDirection(part.map((h) => h.v));
    if (share < 0.7) return false;
    const match = dot(axis, this.axis);
    if (Math.abs(match) < 0.7) return ++this.strayed >= 3;
    this.strayed = 0;
    const target = scale(axis, Math.sign(match));
    const old = this.axis;
    this.axis = unit(old.map((x, k) => x + 0.2 * (target[k] - x)));
    // Gemerkte Höhen auf die neue Richtung umrechnen, sonst sähe die kleine Drehung wie ein Atemzug aus.
    const shift = this.value(this.history.at(-1).v) - dot(this.history.at(-1).v, old);
    if (this.high) this.high = { ...this.high, s: this.high.s + shift };
    if (this.low) this.low = { ...this.low, s: this.low.s + shift };
    if (this.lastExtreme !== undefined) this.lastExtreme += shift;
    return false;
  }
}
