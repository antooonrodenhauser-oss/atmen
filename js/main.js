// Verbindet Bedienung, Gurt, Sitzung, Töne und Anzeige.
import { BREATHS } from './calibrator.js';
import { drawChart } from './chart.js';
import { DemoBelt } from './demo-belt.js';
import { H10, bluetoothAvailable, findDevice } from './h10.js';
import { ACC_RATE_HZ } from './pmd.js';
import { Recorder } from './recorder.js';
import { Resampler } from './resampler.js';
import { Session } from './session.js';
import { SOUNDS, Sound } from './sound.js';
import { WINDOW, loadSettings, saveSettings, stepRhythm } from './settings.js';

const $ = (id) => document.getElementById(id);
const seconds = () => performance.now() / 1000;
const german = (x, digits = 1) => x.toFixed(digits).replace('.', ',');

const TICK = 100;
const AHEAD_VISIBLE = 0.5;         // so weit im Voraus werden Töne eingeplant
const AHEAD_HIDDEN = 2.5;          // im Hintergrund weckt Chrome die Seite nur noch einmal pro Sekunde
const LOST_AFTER = 4;              // Sekunden ohne Daten, bis der Warnton kommt

const settings = loadSettings();
let run = null;                    // laufende Sitzung
let recorder = null;               // Messwerte der letzten Sitzung

function change(values) {
  Object.assign(settings, values);
  saveSettings(settings);
  run?.sound.setVolume(settings.volume);
  run?.sound.setVoice(settings.sound);
  run?.session.setWindow(settings.windowSec);
  renderSettings();
}

// ---------- Sitzung ----------

async function start(mode, { demo = false } = {}) {
  if (run) return;
  showMessage('');
  const sound = new Sound();
  sound.setVolume(settings.volume);
  sound.setVoice(settings.sound);
  let device = null;
  if (!demo) {
    try { device = await findDevice(); } catch (e) {
      sound.close();
      if (e.name !== 'NotFoundError') showMessage(`Bluetooth geht gerade nicht: ${e.message}`);
      return;
    }
  }
  const session = new Session({
    calibrate: mode === 'calibrate',
    sync: mode === 'sync',
    rhythm: settings.rhythm,
    windowSec: settings.windowSec,
    onRhythm: (rhythm) => {
      change({ rhythm, measured: true });
      recorder.event(session.lastTime, `rhythmus ${rhythm.inSec.toFixed(2)}/${rhythm.outSec.toFixed(2)}`);
    },
  });
  recorder = new Recorder();
  run = {
    session, sound, demo,
    resampler: new Resampler(ACC_RATE_HZ),
    link: 'connecting', error: null, lastData: seconds(), warned: false,
    scheduledUntil: 0, tones: [],
  };
  run.timer = setInterval(tick, TICK);
  connect(device);
  keepAwake();
  show('session');
  requestAnimationFrame(draw);
}

function connect(device) {
  const mine = run;
  const handlers = {
    onFrame: (frame, arrival) => { if (run === mine) onFrame(frame, arrival); },
    onState: (link, error) => { if (run === mine) Object.assign(run, { link, error }); },
  };
  run.belt = run.demo ? new DemoBelt(() => mine.session, handlers) : new H10(device, handlers);
}

function onFrame(frame, arrival) {
  const { session } = run;
  run.lastData = arrival;
  run.warned = false;
  for (const sample of run.resampler.push(frame, arrival)) {
    const known = session.onsets.at(-1);
    const alarm = session.alarm;
    session.push(sample);
    recorder.sample(sample);
    const latest = session.onsets.at(-1);
    if (latest && latest !== known) recorder.event(latest.time, latest.kind === 'in' ? 'ein' : 'aus');
    if (session.alarm !== alarm) recorder.event(sample.t, session.alarm ? 'alarm' : 'alarm aus');
  }
}

/** Plant die nächsten Töne ein. Verpasste (Handy hat geschlafen) werden ausgelassen, nicht nachgeholt. */
function tick() {
  const now = seconds();
  const to = now + (document.hidden ? AHEAD_HIDDEN : AHEAD_VISIBLE);
  const from = Math.max(run.scheduledUntil, now - 0.2);
  if (to > from) {
    for (const tone of run.session.tones(from, to)) {
      run.sound.play(tone);
      run.tones.push(tone);
      recorder.event(tone.time, `ton ${tone.kind === 'in' ? 'ein' : 'aus'}${tone.alarm ? ' alarm' : ''}`);
    }
    run.tones = run.tones.filter((tone) => tone.time > now - 40);
    run.scheduledUntil = to;
  }
  if (!run.warned && run.session.lastTime !== null && now - run.lastData > LOST_AFTER) {
    run.warned = true;
    run.sound.playLost();
  }
  renderSession(now);
}

function stop() {
  if (!run) return;
  clearInterval(run.timer);
  run.belt.stop();
  run.sound.close();
  run.wakeLock?.release().catch(() => {});
  run = null;
  show('home');
}

async function keepAwake() {
  if (!run || document.hidden) return;
  const mine = run;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (run === mine) mine.wakeLock = lock; else lock.release();
    mine.awake = true;
  } catch { mine.awake = false; }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  keepAwake();
  run?.sound.resume();
});

// ---------- Anzeige ----------

function show(screen) {
  $('home').hidden = screen !== 'home';
  $('session').hidden = screen !== 'session';
  $('save').hidden = !recorder?.rows.length;
  scrollTo(0, 0);
  renderSettings();
}

function showMessage(text) {
  $('message').textContent = text;
  $('message').hidden = !text;
}

function describe(now) {
  const { session, link, error } = run;
  const { detector, monitor } = session;
  if (link !== 'streaming' || now - run.lastData > 2) {
    return ['Verbinde mit der H10 …', error ?? 'Gurt anlegen, Elektroden anfeuchten. Nur mit Puls schaltet sich die H10 ein.', 'busy'];
  }
  if (session.stage === 'wait' || session.stage === 'learn') {
    return ['Atme mit den Tönen', session.weak
      ? 'Ich sehe kaum Bewegung. Sitzt der Gurt fest?'
      : 'Hoher Ton = ein, tiefer Ton = aus. Ich lerne deine Lage, das dauert etwa drei Atemzüge.', 'busy'];
  }
  if (detector.moving) return ['Bewegung', 'Weiter, sobald du ruhig liegst.', 'busy'];
  if (session.stage === 'measure') {
    return ['Atme frei', `Ich messe deinen Rhythmus: ${session.calibrator.done} von ${BREATHS}`, 'busy'];
  }
  const hint = session.unsure ? 'Ein und aus nicht sicher erkannt. Vertauscht? Dann unten tauschen.' : `Takt: ${rhythmText(session.rhythm)}`;
  if (!session.sync) return ['Takt läuft', hint, 'good'];
  if (session.alarm) return ['Nicht im Takt', 'Zurück zum Ton: hoch = ein, tief = aus', 'alarm'];
  return monitor?.verdicts.length ? ['Im Takt', hint, 'good'] : ['Sync läuft', hint, 'good'];
}

const rhythmText = ({ inSec, outSec }) => `${german(inSec)} s ein, ${german(outSec)} s aus`;

function renderSession(now) {
  const { session } = run;
  const [title, detail, mood] = describe(now);
  $('title').textContent = title;
  $('detail').textContent = detail;
  $('session').dataset.mood = mood;
  const hint = run.link === 'streaming' && !session.detector.moving ? session.detector.hint : 0;
  $('phase').textContent = hint > 0 ? 'Ein' : hint < 0 ? 'Aus' : '–';
  $('phase').dataset.kind = hint > 0 ? 'in' : hint < 0 ? 'out' : '';
  $('sync-toggle').textContent = session.sync ? 'Sync-Alarm ausschalten' : 'Sync-Alarm einschalten';
  $('recalibrate').disabled = session.stage !== 'pace';
  $('flip').disabled = !session.detector.axis;
  $('choose').hidden = run.demo || now - run.lastData < 15;
  $('astray').hidden = !run.demo;
  $('astray').textContent = run.belt.astray ? 'Wieder im Takt atmen' : 'Abschweifen nachstellen';
  $('awake-note').hidden = run.awake !== false;
}

function draw() {
  if (!run) return;
  const now = seconds();
  const { session } = run;
  const { detector, monitor } = session;
  drawChart($('chart'), {
    now,
    curve: detector.axis ? detector.history.map((h) => ({ t: h.t, s: detector.value(h.v) })) : [],
    onsets: session.onsets,
    tones: [...run.tones, ...session.tones(Math.max(run.scheduledUntil, now), now + 6)],
    verdicts: session.sync && monitor ? monitor.verdicts : [],
    windowSec: session.sync && monitor ? monitor.effectiveWindow : null,
  });
  requestAnimationFrame(draw);
}

function renderSettings() {
  const { rhythm, measured, windowSec, volume, sound } = settings;
  $('in-value').textContent = `${german(rhythm.inSec)} s`;
  $('out-value').textContent = `${german(rhythm.outSec)} s`;
  $('rhythm-source').textContent = measured ? 'bei dir gemessen' : 'von Hand eingestellt';
  $('window-value').textContent = `± ${german(windowSec, 2)} s`;
  const limit = (rhythm.inSec + rhythm.outSec) / 3;
  $('window-note').hidden = windowSec <= limit;
  $('window-note').textContent = `Bei diesem schnellen Takt gelten höchstens ± ${german(limit, 2)} s.`;
  for (const slider of document.querySelectorAll('.volume')) slider.value = volume;
  for (const button of $('sounds').children) button.ariaPressed = String(button.dataset.sound === sound);
}

// ---------- Bedienung ----------

for (const [id, { name }] of Object.entries(SOUNDS)) {
  const button = document.createElement('button');
  button.textContent = name;
  button.dataset.sound = id;
  button.onclick = () => { change({ sound: id }); preview(); };
  $('sounds').append(button);
}

let previewSound = null;
/** Spielt einmal ein und aus, im Alarm-Fall auch den Alarm. */
function preview(alarm = false) {
  previewSound ??= new Sound();
  previewSound.resume();
  previewSound.setVolume(settings.volume);
  previewSound.setVoice(settings.sound);
  previewSound.play({ kind: 'in', time: seconds() + 0.15, alarm });
  previewSound.play({ kind: 'out', time: seconds() + 1.65, alarm });
}

$('start-calibrate').onclick = () => start('calibrate');
$('start-sync').onclick = () => start('sync');
$('demo').onclick = () => start('sync', { demo: true });
$('stop').onclick = stop;
$('recalibrate').onclick = () => run.session.recalibrate();
$('sync-toggle').onclick = () => run.session.setSync(!run.session.sync);
$('flip').onclick = () => run.session.flip();
$('astray').onclick = () => { run.belt.astray = !run.belt.astray; };
$('choose').onclick = async () => {
  const mine = run;
  try {
    const device = await findDevice({ choose: true });
    if (run !== mine) return;
    await mine.belt.stop();
    if (run === mine) { run.lastData = seconds(); connect(device); }
  } catch { /* Auswahl abgebrochen: es bleibt beim bisherigen Versuch */ }
};
$('test-tones').onclick = () => preview();
$('test-alarm').onclick = () => preview(true);

for (const slider of document.querySelectorAll('.volume')) {
  slider.oninput = () => change({ volume: Number(slider.value) });
}
for (const button of document.querySelectorAll('[data-rhythm]')) {
  button.onclick = () => change({
    rhythm: stepRhythm(settings.rhythm, button.dataset.rhythm, Number(button.dataset.step)), measured: false,
  });
}
for (const button of document.querySelectorAll('[data-window]')) {
  button.onclick = () => change({
    windowSec: Math.min(WINDOW.max, Math.max(WINDOW.min, settings.windowSec + Number(button.dataset.window) * WINDOW.step)),
  });
}

$('save').onclick = () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([recorder.toCsv()], { type: 'text/csv' }));
  link.download = `atem-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
};

if (!bluetoothAvailable()) {
  showMessage('Dieser Browser kann keine Bluetooth-Geräte verbinden. Bitte in Chrome öffnen.');
  $('start-calibrate').disabled = $('start-sync').disabled = true;
}
navigator.serviceWorker?.register('sw.js').catch(() => {});
show('home');
