// Regel für den Sync-Alarm: alarmAfter Töne in Folge daneben → Alarm, zwei in Folge getroffen → Alarm aus.
//
// Bewertet wird je Einatem-Ton. Ein Ton zählt als getroffen, wenn im Fenster um ihn ein Einatmen beginnt. Weitere
// Atemzüge zwischen den Tönen (etwa ein paar schnelle zum Nachholen) zählen nicht. Daneben ist ein Ton nur, wenn in
// seinem Fenster kein Einatmen beginnt.
export const ALARM_AFTER = { min: 1, max: 10, default: 3 };
const HITS_TO_CLEAR = 2;
const ROUNDING = 1e-9;

export class SyncMonitor {
  /**
   * @param alarmAfter so viele Töne daneben in Folge, dann kommt der Alarm
   * @param firstCycle Takte davor werden nicht bewertet
   */
  constructor(metronome, windowSec, alarmAfter = ALARM_AFTER.default, firstCycle = 0) {
    this.metronome = metronome;
    this.windowSec = windowSec;
    this.alarmAfter = alarmAfter;
    this.next = firstCycle;
    this.onsets = [];
    this.blindCycles = new Set();
    this.alarm = false;
    this.misses = 0;               // Töne daneben in Folge; ein späterer, sich steigernder Warnton kann hier ansetzen
    this.hits = 0;                 // Töne getroffen in Folge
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
    const hit = inside.length > 0;
    const shown = (hit ? inside : offsets).sort((a, b) => Math.abs(a) - Math.abs(b))[0] ?? null;
    this.verdicts.push({ n, time: tone, hit, offset: shown });
    if (this.verdicts.length > 20) this.verdicts.shift();

    this.misses = hit ? 0 : this.misses + 1;
    this.hits = hit ? this.hits + 1 : 0;
    if (!this.alarm && this.misses >= this.alarmAfter) this.alarm = true;
    if (this.alarm && this.hits >= HITS_TO_CLEAR) this.alarm = false;
  }
}
