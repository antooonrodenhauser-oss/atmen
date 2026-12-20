// Simulierter Brustgurt: erzeugt dieselben Datenpakete wie eine H10. Für Tests und für „Ohne Gurt ausprobieren".
import { ACC_RATE_HZ } from './pmd.js';
import { unit } from './vec.js';

const PER_FRAME = 36;

/** Zufall mit festem Startwert, damit Tests immer dasselbe sehen. */
export function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

export const POSTURES = {
  ruecken: { gravity: [60, -120, 985], inhale: [0.25, 0.93, 0.28] },
  seite: { gravity: [940, 180, 260], inhale: [-0.35, 0.3, -0.88] },
};

export class SimulatedBelt {
  /**
   * @param breaths  Funktion (n, start) -> { inSec, hold, outSec, pause }: der n-te Atemzug
   * @param options  depth: Atemtiefe in Milli-g; pulse: Schläge/min; heart: Stärke des Herzstoßes; seed
   */
  constructor(breaths, { start = 0, posture = 'ruecken', depth = 30, pulse = 58, heart = 40, noise = 3, seed = 1 } = {}) {
    Object.assign(this, { breaths, depth, pulse, heart, noise });
    this.random = seededRandom(seed);
    this.setPosture(posture);
    this.t = start;
    this.nextBeat = start + 0.4;
    this.beat = -10;
    this.truth = [];              // wahre Beginne: { kind, time }
    this.count = 0;
    this.#nextBreath(start + 1);
  }

  setPosture(name) {
    this.gravity = POSTURES[name].gravity;
    this.inhale = unit(POSTURES[name].inhale);
  }

  #nextBreath(start) {
    this.breath = { start, ...this.breaths(this.count++, start) };
    this.truth.push({ kind: 'in', time: start });
    this.truth.push({ kind: 'out', time: start + this.breath.inSec + (this.breath.hold ?? 0) });
  }

  /** Füllung der Lunge, 0..1. */
  volume(t) {
    const { start, inSec, hold = 0, outSec } = this.breath;
    const p = t - start;
    if (p < 0) return 0;
    if (p < inSec) return (1 - Math.cos((Math.PI * p) / inSec)) / 2;
    if (p < inSec + hold) return 1;
    const q = (p - inSec - hold) / outSec;
    return q < 1 ? (1 + Math.cos(Math.PI * q ** 0.8)) / 2 : 0;
  }

  #sample() {
    const t = this.t;
    const b = this.breath;
    if (t >= b.start + b.inSec + (b.hold ?? 0) + b.outSec + (b.pause ?? 0)) this.#nextBreath(t);
    if (t >= this.nextBeat) {
      this.beat = t;
      this.nextBeat = t + (60 / this.pulse) * (0.95 + 0.1 * this.random());
    }
    const since = t - this.beat;
    const thump = this.heart * Math.exp(-since / 0.08) * Math.sin(2 * Math.PI * 11 * since)
      + 0.06 * this.heart * Math.exp(-since / 0.25);
    const drift = 0.2 * this.depth * Math.sin((2 * Math.PI * t) / 170);
    const move = this.depth * this.volume(t) + drift;
    this.t += 1 / ACC_RATE_HZ;
    return [0, 1, 2].map((k) => Math.round(
      this.gravity[k] + this.inhale[k] * move + thump * [0.3, 0.5, 0.8][k]
      + this.noise * (this.random() + this.random() + this.random() - 1.5) * 1.6));
  }

  /** Nächstes Paket, im Format der H10. `this.t` ist danach der Zeitpunkt, zu dem es fertig ist. */
  nextPacket() {
    const view = new DataView(new ArrayBuffer(10 + PER_FRAME * 6));
    for (let i = 0; i < PER_FRAME; i++) {
      this.#sample().forEach((v, k) => view.setInt16(10 + i * 6 + k * 2, v, true));
    }
    view.setUint8(0, 2);
    view.setBigUint64(1, BigInt(Math.round((this.t - 1 / ACC_RATE_HZ) * 1e6)) * 1000n + 600_000_000_000_000_000n, true);
    view.setUint8(9, 1);
    return view;
  }
}

export const steadyBreath = (inSec, outSec, { hold = 0, pause = 0, jitter = 0, random = Math.random } = {}) => () => {
  const vary = (x) => x * (1 + jitter * (2 * random() - 1));
  return { inSec: vary(inSec), hold, outSec: vary(outSec), pause: pause && vary(pause) };
};

/** Atmet zu den Tönen der Sitzung: Einatmen beginnt `offset()` Sekunden neben dem Ton. Ohne Töne frei im Rhythmus free. */
export function follower(getSession, { offset = () => 0.3, free = { inSec: 3.5, outSec: 5 } } = {}) {
  return (n, start) => {
    const m = getSession()?.metronome;
    if (!m) return { inSec: free.inSec, outSec: free.outSec };
    const inSec = m.inSec;
    let k = Math.ceil((start + 0.6 * m.period - m.start) / m.period);
    let next = m.inTone(Math.max(0, k)) + offset();
    while (next - start < 0.6 * m.period) next = m.inTone(++k) + offset();
    const rest = next - start - inSec;
    const outSec = Math.min(m.outSec, rest);
    return { inSec, outSec, pause: rest - outSec };
  };
}
