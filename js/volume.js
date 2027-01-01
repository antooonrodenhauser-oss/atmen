// Medienlautstärke des Handys: für die Dauer der Töne gestellt, danach wieder wie vorher.
// Die Lautstärke von vorher liegt im Speicher des Geräts, damit sie auch ein Neustart mitten in der Sitzung nicht verliert.
import { askMacroDroid } from './phone.js';

export const VOLUME = { min: 4, max: 100, step: 4 };       // Prozent; das Pixel hat 25 Schritte
export const LEVELS = ['leise', 'mittel', 'laut'];

/** Nächster Wert, den das Handy genau einstellen kann. */
export const toStep = (percent) =>
  Math.min(VOLUME.max, Math.max(VOLUME.min, Math.round(percent / VOLUME.step) * VOLUME.step));

const KEY = 'guided-breathing-volume';
const browserStore = {
  load: () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } },
  save: (value) => localStorage.setItem(KEY, JSON.stringify(value)),
  clear: () => localStorage.removeItem(KEY),
};

export class PhoneVolume {
  /**
   * @param ask wie askMacroDroid
   * @param store merkt sich { before, set, until }: Lautstärke vorher, zuletzt von der App gestellte, Sitzungsende
   * @param now Sekunden seit 1970
   */
  constructor({ ask = askMacroDroid, store = browserStore, now = () => Date.now() / 1000 } = {}) {
    Object.assign(this, { ask, store, now });
    this.queue = Promise.resolve();
  }

  /** Stellt die Lautstärke für eine Sitzung dieser Länge (Sekunden). Ergebnis: true, wenn sie gesetzt ist. */
  begin(percent, duration = 0) {
    return this.#inTurn(async () => {
      const current = await this.ask();
      if (current === null) return false;
      const before = this.#remembered(current) ?? current;
      return await this.#set(percent, { before, until: this.now() + duration }) !== null;
    });
  }

  /** Einen Schritt leiser (-1) oder lauter (+1). Ergebnis: neue Lautstärke in Prozent, oder null. */
  step(direction) {
    return this.#inTurn(async () => {
      const current = await this.ask();
      if (current === null) return null;
      const wanted = (Math.round(current / VOLUME.step) + direction) * VOLUME.step;
      const { before = current, until = 0 } = this.#saved() ?? {};
      return this.#set(Math.min(VOLUME.max, Math.max(0, wanted)), { before, until });
    });
  }

  /** Stellt die Lautstärke von vorher wieder her und schaltet auf Wunsch den Bildschirm aus. */
  end({ screenOff = false } = {}) {
    return this.#inTurn(async () => {
      const saved = this.#saved();
      if (!saved && !screenOff) return;
      const result = await this.ask({ percent: saved?.before ?? null, screenOff });
      if (!saved) return;
      if (result !== null) this.store.clear(); else this.store.save({ ...saved, until: 0 });
    });
  }

  /** Nur ohne laufende Sitzung: holt nach, was eine abgebrochene Sitzung nicht mehr zurückstellen konnte. */
  recover() {
    return this.#inTurn(async () => {
      if (!this.#saved()) return;
      const current = await this.ask();
      if (current === null) return;
      const before = this.#remembered(current);
      if (before === null || await this.ask({ percent: before }) !== null) this.store.clear();
    });
  }

  /**
   * Die gemerkte Lautstärke, solange sie noch gilt: Die Sitzung wäre noch nicht zu Ende, oder seither hat niemand
   * etwas verstellt. Sonst hat Anton die Lautstärke inzwischen selbst gewählt: null.
   */
  #remembered(current) {
    const saved = this.#saved();
    return saved && (current === saved.set || this.now() < saved.until) ? saved.before : null;
  }

  #saved() {
    const saved = this.store.load();
    return saved && [saved.before, saved.set, saved.until].every(Number.isFinite) ? saved : null;
  }

  /** Erst merken, dann stellen: Bricht es dazwischen ab, ist die alte Lautstärke schon sicher. */
  #set(percent, { before, until }) {
    this.store.save({ before, set: percent, until });
    return this.ask({ percent });
  }

  /** Ein Auftrag nach dem anderen, auch bei schnellem Tippen. */
  #inTurn(job) {
    const result = this.queue.then(job);
    this.queue = result.catch(() => {});
    return result;
  }
}
