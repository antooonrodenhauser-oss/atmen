// Töne: hoch = einatmen, tief = ausatmen. Der Alarm ist lauter und klingt deutlich anders (doppelter, heller Schlag).
const PITCH = { in: 528, out: 352 };
const NORMAL = 0.35;               // lässt Luft nach oben, damit der Alarm bei jeder Lautstärke lauter ist
const ALARM = 1;
const TOO_LATE = 0.3;

export const SOUNDS = {
  glocke: {
    name: 'Glocke',
    partials: [[1, 1], [2.01, 0.35], [3.02, 0.12]],
    attack: 0.01, hold: 0, release: 2.2, wave: 'sine', glide: 1,
  },
  sanft: {
    name: 'Sanft',
    partials: [[0.5, 0.8], [1, 0.6]],
    attack: 0.35, hold: 0.3, release: 1.1, wave: 'sine', glide: 1.12,
  },
  holz: {
    name: 'Holz',
    partials: [[1, 1], [2.7, 0.4]],
    attack: 0.003, hold: 0.02, release: 0.22, wave: 'triangle', glide: 1,
  },
};

export class Sound {
  /** Ohne Tippen gibt der Browser den Ton vielleicht nicht frei; dann wartet er auf resume() aus einer Berührung. */
  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    const limiter = this.ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.ratio.value = 12;
    this.gate = this.ctx.createGain();
    this.master.connect(limiter).connect(this.gate).connect(this.ctx.destination);
    this.resume();
  }

  get running() { return this.ctx.state === 'running'; }

  /** Ruft f auf, sobald die Tonausgabe läuft (jetzt oder später), höchstens einmal. */
  whenRunning(f) {
    if (this.running) { f(); return; }
    const check = () => {
      if (!this.running) return;
      this.ctx.removeEventListener('statechange', check);
      f();
    };
    this.ctx.addEventListener('statechange', check);
  }

  resume() { if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); }

  setVolume(volume) { this.master.gain.value = volume ** 1.6; }

  setVoice(id) { this.voice = SOUNDS[id]; }

  /** Rechnet die Uhr des Handys in die Uhr der Tonausgabe um, samt Verzögerung bis zum Lautsprecher oder Ohrhörer. */
  #toContext(time) {
    const now = performance.now() / 1000;
    const plain = this.ctx.currentTime + (time - now) - (this.ctx.outputLatency || 0);
    const stamp = this.ctx.getOutputTimestamp?.();
    if (!stamp?.performanceTime) return plain;
    const exact = stamp.contextTime + (time - stamp.performanceTime / 1000);
    return Math.abs(exact - plain) < 1 ? exact : plain;
  }

  /**
   * Plant einen Ton ein.
   * @param tone { kind: 'in'|'out', time (Uhr des Handys, Sekunden), alarm }
   * @returns Griff { started, drift, cancel() }, oder null, wenn der Ton zu spät käme. cancel() nimmt ihn zurück, solange
   *   er nicht begonnen hat; drift = um wie viele Sekunden er inzwischen falsch läge.
   */
  play({ kind, time, alarm }) {
    const at = this.#toContext(time);
    const { ctx } = this;
    if (at < ctx.currentTime - TOO_LATE) return null;
    const start = Math.max(at, ctx.currentTime);
    const notes = [];
    for (const gap of alarm ? [0, 0.22] : [0]) {
      notes.push(...this.#strike(PITCH[kind], start + gap, alarm ? ALARM : NORMAL, kind === 'in'));
      if (alarm) {
        notes.push(this.#note(PITCH[kind] * 2, start + gap, 0.35, { attack: 0.005, hold: 0.05, release: 0.25, wave: 'sawtooth', glide: 1 }));
      }
    }
    const toContext = () => this.#toContext(time);
    return {
      get started() { return ctx.currentTime >= start; },
      get drift() { return toContext() - at; },
      cancel() { for (const osc of notes) osc.stop(); },
    };
  }

  /** Ab diesem Zeitpunkt ist Ruhe, auch mitten in einem Ton und auch, wenn die Seite dann gerade schläft. */
  silenceFrom(time) {
    const { gain } = this.gate;
    gain.cancelScheduledValues(0);
    gain.setValueAtTime(1, this.ctx.currentTime);
    gain.setValueAtTime(0, Math.max(this.ctx.currentTime, this.#toContext(time)));
  }

  /**
   * Gibt dauernd ein unhörbar kleines Signal aus (unter der Auflösung des Lautsprechers). Damit gilt die Seite für Chrome
   * auch zwischen den Tönen als „spielt Ton" und wird bei ausgeschaltetem Bildschirm möglichst nicht angehalten.
   */
  stayAudible() {
    const source = this.ctx.createConstantSource();
    source.offset.value = 1e-5;
    source.connect(this.ctx.destination);
    source.start();
  }

  /** Zwei tiefe kurze Töne: Verbindung zum Gurt weg. */
  playLost() {
    const t = this.ctx.currentTime + 0.05;
    for (const gap of [0, 0.35]) {
      this.#note(196, t + gap, 0.6, { attack: 0.01, hold: 0.12, release: 0.12, wave: 'triangle', glide: 1 });
    }
  }

  #strike(pitch, at, gain, rising) {
    const { partials, glide, ...shape } = this.voice;
    const total = partials.reduce((s, [, g]) => s + g, 0);
    return partials.map(([factor, g]) =>
      this.#note(pitch * factor, at, (gain * g) / total, { ...shape, glide: rising ? glide : 1 / glide }));
  }

  #note(frequency, at, gain, { attack, hold, release, wave, glide }) {
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    const end = at + attack + hold + release;
    osc.type = wave;
    osc.frequency.setValueAtTime(frequency, at);
    if (glide !== 1) osc.frequency.linearRampToValueAtTime(frequency * glide, at + attack + hold);
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(gain, at + attack);
    env.gain.setValueAtTime(gain, at + attack + hold);
    env.gain.exponentialRampToValueAtTime(0.0005, end);
    osc.connect(env).connect(this.master);
    osc.start(at);
    osc.stop(end + 0.05);
    return osc;
  }

  close() { return this.ctx.close(); }
}
