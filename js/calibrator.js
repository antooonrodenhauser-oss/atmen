// Misst den eigenen Rhythmus: Median der Ein- und Ausatemdauer über fünf vollständige Atemzüge.
import { validRhythm } from './rhythm.js';
import { median } from './vec.js';

export const BREATHS = 5;

export class Calibrator {
  constructor() { this.reset(); }

  reset() {
    this.inhales = [];
    this.exhales = [];
    this.last = null;
  }

  /** Vollständig gemessene Atemzüge. */
  get done() { return this.exhales.length; }

  /**
   * @param onset { kind, time } vom Detektor
   * @returns { inSec, outSec }, sobald genug Atemzüge da sind, sonst null.
   *          Ergibt die Messung keinen brauchbaren Rhythmus, beginnt sie von vorn.
   */
  add(onset) {
    const last = this.last;
    if (!last && onset.kind === 'out') return null;        // beginnt immer mit einem Einatmen
    this.last = onset;
    if (!last) return null;
    if (last.kind === onset.kind) { this.reset(); return null; }
    (onset.kind === 'out' ? this.inhales : this.exhales).push(onset.time - last.time);
    if (this.done < BREATHS) return null;
    const rhythm = { inSec: median(this.inhales), outSec: median(this.exhales) };
    if (validRhythm(rhythm)) return rhythm;
    this.reset();
    return null;
  }
}
