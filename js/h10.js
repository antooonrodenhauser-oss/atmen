// Verbindung zur Polar H10 über Web Bluetooth: verbinden, Datenstrom starten, bei Abbruch von selbst neu verbinden.
import {
  PMD_CONTROL, PMD_DATA, PMD_SERVICE, STATUS_ALREADY_RUNNING,
  parseAccFrame, parseControlResponse, startAccCommand, stopAccCommand,
} from './pmd.js';

const CONNECT_TIMEOUT = 20_000;
const SILENCE_TIMEOUT = 6_000;     // verbunden, aber so lange keine Daten: neu verbinden
const RETRY_PAUSE = 2_000;
// Am PC (Windows/Intel-Bluetooth) nimmt die H10 den Startbefehl an, schickt aber keine Messdaten (siehe Bericht zu
// Auftrag 2). Dort wird nach so vielen Versuchen aufgegeben, die verbunden haben, aber nichts geliefert.
export const PC_SILENT_TRIES = 3;

/** Versuche in Folge, die die H10 erreicht, aber keine Messdaten bekommen haben. Ein nicht erreichbarer Gurt zählt nicht. */
export const countSilent = (silent, { reached, gotData }) => (gotData ? 0 : reached ? silent + 1 : silent);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const withTimeout = (promise, ms, text) =>
  Promise.race([promise, sleep(ms).then(() => { throw new Error(text); })]);

let lastDevice = null;             // gilt, solange die Seite offen ist

export const bluetoothAvailable = () => !!navigator.bluetooth;

/** Eine Auswahl muss nur sein, wenn der Browser keine schon erlaubte H10 kennt. */
export async function findDevice({ choose = false } = {}) {
  if (!choose) {
    if (lastDevice) return lastDevice;
    const known = (await navigator.bluetooth.getDevices?.().catch(() => [])) ?? [];
    const h10 = known.find((d) => d.name?.startsWith('Polar H10'));
    if (h10) return (lastDevice = h10);
  }
  lastDevice = await navigator.bluetooth.requestDevice({
    filters: [{ namePrefix: 'Polar H10' }],
    optionalServices: [PMD_SERVICE],
  });
  return lastDevice;
}

export class H10 {
  /**
   * @param onFrame (frame, ankunft in Sekunden)
   * @param onState ('connecting' | 'streaming', Fehlertext oder null)
   * @param onGiveUp nach giveUpAfter stummen Versuchen in Folge; danach versucht die H10 nichts mehr
   */
  constructor(device, { onFrame, onState, onGiveUp = () => {} }, { giveUpAfter = Infinity } = {}) {
    Object.assign(this, { device, onFrame, onState, onGiveUp, giveUpAfter });
    this.wanted = true;
    this.error = null;
    this.leave = () => this.stop();
    addEventListener('pagehide', this.leave);
    this.#run();
  }

  async #run() {
    let silent = 0;
    while (this.wanted) {
      this.onState('connecting', this.error);
      this.attempt = { reached: false, gotData: false };
      try {
        await this.#stream();
        this.error = null;
      } catch (e) {
        console.warn('H10:', e);
        this.error = e.message;
      }
      await this.#release();
      silent = countSilent(silent, this.attempt);
      if (this.wanted && silent >= this.giveUpAfter) {
        this.stop();
        this.onGiveUp();
        return;
      }
      if (this.wanted) await sleep(RETRY_PAUSE);
    }
  }

  /** Läuft, bis die Verbindung abreißt oder die Sitzung endet. */
  async #stream() {
    const { device } = this;
    await this.#waitUntilNear();
    const gone = new Promise((resolve) => device.addEventListener('gattserverdisconnected', resolve, { once: true }));
    const server = await withTimeout(device.gatt.connect(), CONNECT_TIMEOUT, 'H10 nicht erreichbar');
    const service = await server.getPrimaryService(PMD_SERVICE);
    this.control = await service.getCharacteristic(PMD_CONTROL);
    const data = await service.getCharacteristic(PMD_DATA);
    if (!this.wanted) return;
    this.attempt.reached = true;

    let lastData = performance.now();
    let broken = null;
    const onData = (event) => {
      lastData = performance.now();
      try {
        const frame = parseAccFrame(event.target.value);
        if (!frame || !this.wanted) return;
        this.attempt.gotData = true;
        this.onState('streaming', null);
        this.onFrame(frame, lastData / 1000);
      } catch (e) { broken = e; }
    };
    data.addEventListener('characteristicvaluechanged', onData);
    try {
      await data.startNotifications();
      await this.control.startNotifications();
      await this.#start();
      lastData = performance.now();
      let connected = true;
      gone.then(() => { connected = false; });
      while (this.wanted && connected) {
        await Promise.race([gone, sleep(500)]);
        if (broken) throw broken;
        if (performance.now() - lastData > SILENCE_TIMEOUT) throw new Error('H10 sendet keine Daten');
      }
    } finally {
      data.removeEventListener('characteristicvaluechanged', onData);
    }
  }

  /** Eine nach dem Neuladen wiedererkannte H10 lässt Chrome erst verbinden, wenn er sie einmal gehört hat. */
  async #waitUntilNear() {
    if (this.heard || !this.device.watchAdvertisements) return;
    const abort = new AbortController();
    const heard = new Promise((resolve) => this.device.addEventListener('advertisementreceived', resolve, { once: true }));
    try {
      await this.device.watchAdvertisements({ signal: abort.signal });
      await Promise.race([heard, sleep(8_000)]);
      this.heard = true;
    } catch { /* ohne diese Hilfe direkt verbinden */ } finally { abort.abort(); }
  }

  async #start() {
    let status = await this.#command(startAccCommand());
    if (status === STATUS_ALREADY_RUNNING) {          // Rest einer abgebrochenen Sitzung
      await this.control.writeValueWithResponse(stopAccCommand());
      await sleep(300);
      status = await this.#command(startAccCommand());
    }
    if (status !== 0) throw new Error(`H10 lehnt den Datenstrom ab (Code ${status})`);
  }

  async #command(bytes) {
    const { control } = this;
    let listener;
    const answer = new Promise((resolve) => {
      listener = (event) => {
        const response = parseControlResponse(event.target.value);
        if (response?.isStart && response.isAcc) resolve(response.status);
      };
      control.addEventListener('characteristicvaluechanged', listener);
    });
    try {
      await control.writeValueWithResponse(bytes);
      return await withTimeout(answer, 4_000, 'H10 antwortet nicht');
    } finally {
      control.removeEventListener('characteristicvaluechanged', listener);
    }
  }

  /** Den Datenstrom immer beenden: Sonst bleibt die H10 laut Polar an, bis die Batterie leer ist. */
  async #release() {
    const { control, device } = this;
    this.control = null;
    if (control && device.gatt.connected) {
      await withTimeout(control.writeValueWithResponse(stopAccCommand()), 1_500, '').catch(() => {});
    }
    device.gatt.disconnect();
  }

  stop() {
    this.wanted = false;
    removeEventListener('pagehide', this.leave);
    return this.#release();
  }
}
