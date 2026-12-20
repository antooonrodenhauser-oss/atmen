// Macht aus den Paketen der H10 einen gleichmäßigen Datenstrom (25 Werte/s) auf der Uhr des Handys.

export const STEP = 0.04;          // Sekunden zwischen zwei Ausgabewerten
const OFFSET_WINDOW = 30;          // so lange zurück wird das schnellste Paket gesucht
const CLOCK_JUMP = 5;              // springt die Uhr der H10 um mehr, beginnt die Zuordnung neu
const MAX_FILL = 0.5;              // kürzere Lücken füllt der letzte Wert, längere werden gemeldet

export class Resampler {
  constructor(rateHz) {
    this.nominal = 1 / rateHz;
    this.reset();
  }

  reset() {
    this.offsets = [];
    this.lastFrame = null;
    this.bin = null;
    this.sum = [0, 0, 0];
    this.count = 0;
    this.gapBefore = true;
  }

  /**
   * @param frame   { time, samples } aus parseAccFrame
   * @param arrival Ankunftszeit auf der Uhr des Handys (Sekunden)
   * @returns Liste von { t, a, gap }; gap = true: davor fehlen Daten (auch beim allerersten Wert)
   */
  push(frame, arrival) {
    const n = frame.samples.length;
    const since = this.lastFrame === null ? null : frame.time - this.lastFrame;
    if (since !== null && (since <= 0 || since > CLOCK_JUMP)) this.reset();
    // Die tatsächliche Rate weicht leicht von der bestellten ab; der Abstand zum vorigen Paket zeigt sie.
    const measured = since === null ? this.nominal : since / n;
    const dt = Math.abs(measured / this.nominal - 1) < 0.1 ? measured : this.nominal;
    this.lastFrame = frame.time;

    // Pakete kommen unterschiedlich verspätet an. Das schnellste der letzten Zeit zeigt den echten Uhrenabstand.
    this.offsets.push({ arrival, offset: arrival - frame.time });
    while (this.offsets[0].arrival < arrival - OFFSET_WINDOW) this.offsets.shift();
    const offset = Math.min(...this.offsets.map((o) => o.offset));

    const out = [];
    frame.samples.forEach((a, i) => this.#add(frame.time + offset - (n - 1 - i) * dt, a, out));
    return out;
  }

  #add(t, a, out) {
    const bin = Math.floor(t / STEP);
    if (this.bin === null) this.bin = bin;
    if (bin > this.bin) {
      const mean = this.sum.map((s) => s / this.count);
      out.push({ t: (this.bin + 0.5) * STEP, a: mean, gap: this.gapBefore });
      this.gapBefore = (bin - this.bin) * STEP > MAX_FILL;
      if (!this.gapBefore) {
        for (let b = this.bin + 1; b < bin; b++) out.push({ t: (b + 0.5) * STEP, a: mean, gap: false });
      }
      this.bin = bin;
      this.sum = [0, 0, 0];
      this.count = 0;
    }
    for (let k = 0; k < 3; k++) this.sum[k] += a[k];
    this.count++;
  }
}
