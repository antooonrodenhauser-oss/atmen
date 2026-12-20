// Merkt sich die Messwerte der letzten Sitzung (nur im Speicher), damit man sie bei Problemen als Datei sichern kann.
const MAX_ROWS = 25 * 60 * 90;     // 90 Minuten

export class Recorder {
  constructor() { this.rows = []; this.events = []; }

  sample({ t, a }) {
    this.rows.push([t, ...a]);
    if (this.rows.length > MAX_ROWS) this.rows.shift();
  }

  event(t, text) { this.events.push([t, text]); }

  /** Semikolon-Tabelle: Zeit, x, y, z, Ereignis. Ereignisse stehen in eigenen Zeilen. */
  toCsv() {
    const first = this.rows[0]?.[0] ?? 0;
    const lines = [
      ...this.rows.map(([t, ...a]) => ({ t, rest: [...a.map((v) => v.toFixed(2)), ''] })),
      ...this.events.map(([t, text]) => ({ t, rest: ['', '', '', text] })),
    ].sort((a, b) => a.t - b.t);
    return ['sekunden;x_mg;y_mg;z_mg;ereignis', ...lines.map((l) => [(l.t - first).toFixed(3), ...l.rest].join(';'))].join('\n');
  }
}
