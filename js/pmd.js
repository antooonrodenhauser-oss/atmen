// Polar-Messdatendienst (PMD): Befehle an die H10 und Zerlegen der Datenpakete.
// Quelle: Polar „online_measurement.pdf" (Version 1.0) im Repo polarofficial/polar-ble-sdk.

export const PMD_SERVICE = 'fb005c80-02e7-f387-1cad-8acd2d8df0c8';
export const PMD_CONTROL = 'fb005c81-02e7-f387-1cad-8acd2d8df0c8';
export const PMD_DATA = 'fb005c82-02e7-f387-1cad-8acd2d8df0c8';

const OP_START = 2;
const OP_STOP = 3;
const TYPE_ACC = 2;
const RESPONSE = 0xf0;
export const STATUS_ALREADY_RUNNING = 6;

/** Die H10 schickt immer ein volles Paket auf einmal. Je höher die Rate, desto kürzer die Wartezeit darauf. */
export const ACC_RATE_HZ = 200;
const ACC_BITS = 16;
const ACC_RANGE_G = 2;

const setting = (id, value) => [id, 1, value & 0xff, value >> 8];

export function startAccCommand(rate = ACC_RATE_HZ) {
  return Uint8Array.from([
    OP_START, TYPE_ACC,
    ...setting(0, rate), ...setting(1, ACC_BITS), ...setting(2, ACC_RANGE_G),
  ]);
}

export const stopAccCommand = () => Uint8Array.from([OP_STOP, TYPE_ACC]);

/** Antwort der H10 auf einen Befehl, oder null, wenn das Paket keine Antwort ist. */
export function parseControlResponse(view) {
  if (view.byteLength < 4 || view.getUint8(0) !== RESPONSE) return null;
  return {
    isStart: view.getUint8(1) === OP_START,
    isAcc: (view.getUint8(2) & 0x3f) === TYPE_ACC,
    status: view.getUint8(3),
  };
}

/**
 * Ein Datenpaket: { time, samples }. `time` gilt für die letzte Messung im Paket (Sekunden, Uhr der H10),
 * `samples` sind [x, y, z] in Milli-g. Andere Messarten ergeben null; ein unbekannter Aufbau wirft einen Fehler,
 * damit nie falsch gelesene Zahlen als Atmung durchgehen.
 */
export function parseAccFrame(view) {
  if (view.byteLength < 10) throw new Error('H10-Paket zu kurz');
  if ((view.getUint8(0) & 0x3f) !== TYPE_ACC) return null;
  const frameType = view.getUint8(9);
  if (frameType !== 1) throw new Error(`H10-Paket in unbekanntem Format (${frameType})`);
  const bytes = view.byteLength - 10;
  if (bytes === 0 || bytes % 6 !== 0) throw new Error('H10-Paket unvollständig');
  const time = Number(view.getBigUint64(1, true) / 1000n) / 1e6;
  const samples = [];
  for (let i = 10; i < view.byteLength; i += 6) {
    samples.push([view.getInt16(i, true), view.getInt16(i + 2, true), view.getInt16(i + 4, true)]);
  }
  return { time, samples };
}
