// Der Takt: wann ein Einatem- und wann ein Ausatem-Ton kommt.
export class Metronome {
  /** @param start Zeitpunkt eines Einatem-Tons (Sekunden) */
  constructor(start, { inSec, outSec }) {
    this.start = start;
    this.inSec = inSec;
    this.outSec = outSec;
  }

  get period() { return this.inSec + this.outSec; }

  /** Sekunden seit dem letzten Einatem-Ton. */
  position(t) {
    const p = (t - this.start) % this.period;
    return p < 0 ? p + this.period : p;
  }

  inTone(n) { return this.start + n * this.period; }

  /** Alle Töne mit from <= time < to. Vor dem Start gibt es keine. */
  tones(from, to) {
    const list = [];
    for (let n = Math.max(0, Math.floor((from - this.start) / this.period)); this.inTone(n) < to; n++) {
      list.push({ kind: 'in', time: this.inTone(n) }, { kind: 'out', time: this.inTone(n) + this.inSec });
    }
    return list.filter((tone) => tone.time >= from && tone.time < to);
  }
}
