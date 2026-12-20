// Regel für den Sync-Alarm: zwei Atemzüge in Folge neben dem Ton → Alarm, zwei in Folge im Takt → Alarm aus.
//
// Bewertet wird je Einatem-Ton. Ein Takt zählt als getroffen, wenn im Fenster um seinen Ton genau dann ein Einatmen
// beginnt und im übrigen Takt keins. So fällt auch auf, wer doppelt so schnell oder halb so schnell atmet.
const STREAK = 2;
const ROUNDING = 1e-9;

export class SyncMonitor {
  /** @param firstCycle Takte davor werden nicht bewertet */
  constructor(metronome, windowSec, firstCycle = 0) {
    this.metronome = metronome;
    this.windowSec = windowSec;
    this.next = firstCycle;
    this.onsets = [];
    this.blindCycles = new Set();
    this.alarm = false;
    this.streak = 0;               // Takte in Folge, die gegen den jetzigen Zustand sprechen
    this.verdicts = [];            // { n, time, hit, offset } für die Anzeige
  }

  /** Das Fenster darf sich nie mit dem nächsten Ton überschneiden, sonst wäre jeder Atemzug „im Takt". */
  get effectiveWindow() { return Math.min(this.windowSec, this.metronome.period / 3); }

  /** Takt, zu dem ein Zeitpunkt gehört: halber Takt vor bis halber Takt nach dem Einatem-Ton. */
  cycleOf(t) { return Math.floor((t - this.metronome.start) / this.metronome.period + 0.5); }

  /** In dieser Zeit war der Atem nicht zu erkennen; die Takte werden weder als getroffen noch als verfehlt gezählt. */
  blind(from, to = from) {
    for (let n = Math.max(this.next, this.cycleOf(from)); n <= this.cycleOf(to); n++) this.blindCycles.add(n);
  }

  addInhale(time) { this.onsets.push(time); }

  /** Bewertet alle Takte, für die bis zum Zeitpunkt t genug Daten da sind. */
  advance(t) {
    const { period } = this.metronome;
    // Ein Atemzug wird erst ein bis zwei Sekunden nach seinem Beginn sicher erkannt, daher ein Viertel Takt Zugabe.
    while (t >= this.metronome.inTone(this.next) + 0.75 * period) this.#judge(this.next++);
  }

  #judge(n) {
    const tone = this.metronome.inTone(n);
    const offsets = this.onsets.filter((time) => this.cycleOf(time) === n).map((time) => time - tone);
    this.onsets = this.onsets.filter((time) => this.cycleOf(time) > n);
    if (this.blindCycles.delete(n)) return;

    const inside = offsets.filter((o) => Math.abs(o) <= this.effectiveWindow + ROUNDING);
    const hit = inside.length > 0 && inside.length === offsets.length;
    this.verdicts.push({ n, time: tone, hit, offset: offsets[0] ?? null });
    if (this.verdicts.length > 20) this.verdicts.shift();

    this.streak = hit === this.alarm ? this.streak + 1 : 0;
    if (this.streak >= STREAK) { this.alarm = !this.alarm; this.streak = 0; }
  }
}
