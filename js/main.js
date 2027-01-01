// Verbindet Bedienung, Gurt, Sitzung, Töne und Anzeige.
import { BreathingScreen } from './breathing-screen.js';
import { keepAwake, letSleep, mayFallAsleep } from './awake.js';
import { BREATHS } from './calibrator.js';
import { drawChart } from './chart.js';
import { DemoBelt } from './demo-belt.js';
import { ask } from './dialog.js';
import { H10, PC_SILENT_TRIES, bluetoothAvailable, findDevice } from './h10.js';
import { ACC_RATE_HZ } from './pmd.js';
import { Recorder } from './recorder.js';
import { Resampler } from './resampler.js';
import { Session } from './session.js';
import { SOUNDS, Sound } from './sound.js';
import { FILE as CHANGES_FILE, applyChanges } from './claude-changes.js';
import { openedByIcon } from './launch.js';
import {
  MEASURED, TAPPED, addRhythm, remember, removeSelected, renameSelected, selectedRhythm, stepSelected,
} from './rhythm-list.js';
import { MINUTES, WINDOW, loadSettings, saveSettings, validMinutes } from './settings.js';
import { loadRunning } from './running.js';
import { ALARM_AFTER } from './sync-monitor.js';
import { LEVELS, PhoneVolume } from './volume.js';

const $ = (id) => document.getElementById(id);
const seconds = () => performance.now() / 1000;
const chosenVolume = () => settings.volumes[settings.level];
const german = (x, digits = 1) => x.toFixed(digits).replace('.', ',');

const TICK = 100;
const AHEAD_VISIBLE = 0.5;         // so weit im Voraus werden Töne eingeplant
const AHEAD_HIDDEN = 2.5;          // im Hintergrund weckt Chrome die Seite nur noch einmal pro Sekunde
const CHANGES_PATIENCE = 500;      // ms, so lange wartet der Sofortstart auf Änderungen von Claude
const PREVIEW = 5;                 // Sekunden, bis die Tonprobe verklungen ist
const LOST_AFTER = 4;              // Sekunden ohne Daten, bis der Warnton kommt
const ON_PC = /Windows/.test(navigator.userAgent);
const PC_NO_DATA = 'Am PC liefert die H10 derzeit keine Messdaten. Das ist ein Problem von Windows, '
  + 'nicht von dir oder dem Gurt. Bitte nimm vorerst das Handy.';

const settings = loadSettings();
const volume = new PhoneVolume();
let run = null;                    // laufende Sitzung mit Gurt
let breathing = null;              // laufendes Atmen ohne Gurt
let recorder = null;               // Messwerte der letzten Sitzung

function change(values) {
  Object.assign(settings, values);
  saveSettings(settings);
  run?.sound.setVoice(settings.sound);
  run?.session.setWindow(settings.windowSec);
  run?.session.setAlarmAfter(settings.alarmAfter);
  renderSettings();
}

function newSound() {
  const sound = new Sound();
  sound.setVoice(settings.sound);
  return sound;
}

// ---------- Atmen ----------

function startBreathing(running = null) {
  if (run || breathing) return;
  clearTimeout(previewEnd);
  show('breathing');
  breathing = new BreathingScreen($('breathing'), {
    rhythm: selectedRhythm(settings),
    minutes: settings.minutes,
    sound: newSound(),
    volume,
    percent: chosenVolume(),
    formatRhythm: rhythmText,
    running,
    onRhythm: (rhythm) => change(remember(settings, TAPPED, rhythm)),
    onClose: () => {
      breathing = null;
      show('home');
      fetchChanges();
    },
  });
}

/**
 * Öffnen über das Symbol: Eine eben noch laufende Sitzung geht weiter, sonst beginnt das Atmen sofort. Änderungen von
 * Claude gelten schon dafür, wenn sie rasch genug da sind.
 */
async function startFromIcon() {
  const running = loadRunning();
  if (running) { startBreathing(running); return; }
  show('breathing');
  await Promise.race([fetchChanges(), new Promise((done) => setTimeout(done, CHANGES_PATIENCE))]);
  startBreathing();
}

// ---------- Sitzung mit Gurt ----------

async function start(mode, { demo = false } = {}) {
  if (run || breathing) return;
  showMessage('');
  const sound = newSound();
  let device = null;
  if (!demo) {
    try { device = await findDevice(); } catch (e) {
      sound.close();
      if (e.name !== 'NotFoundError') showMessage(`Bluetooth geht gerade nicht: ${e.message}`);
      return;
    }
    if (run || breathing) { sound.close(); return; }   // inzwischen über das Symbol gestartet
  }
  const session = new Session({
    calibrate: mode === 'calibrate',
    sync: mode === 'sync',
    rhythm: { inSec: selectedRhythm(settings).inSec, outSec: selectedRhythm(settings).outSec },
    windowSec: settings.windowSec,
    alarmAfter: settings.alarmAfter,
    onRhythm: (rhythm) => {
      change(remember(settings, MEASURED, rhythm, { select: true }));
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
  clearTimeout(previewEnd);
  volume.begin(chosenVolume());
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
    onGiveUp: () => { if (run === mine) { stop(); showMessage(PC_NO_DATA); } },
  };
  run.belt = run.demo
    ? new DemoBelt(() => mine.session, handlers)
    : new H10(device, handlers, { giveUpAfter: ON_PC ? PC_SILENT_TRIES : Infinity });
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
  volume.end();
  letSleep();
  run = null;
  show('home');
  fetchChanges();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  fetchChanges();
  recoverVolume();
  run?.sound.resume();
});

// ---------- Anzeige ----------

function show(screen) {
  $('home').hidden = screen !== 'home';
  $('session').hidden = screen !== 'session';
  $('breathing').hidden = screen !== 'breathing';
  $('save').hidden = !recorder?.rows.length;
  scrollTo(0, 0);
  renderSettings();
}

function showMessage(text, kind = 'problem') {
  $('message').textContent = text;
  $('message').dataset.kind = kind;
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
  const hint = session.unsure ? 'Ein und aus nicht sicher erkannt. Vertauscht? Dann unten tauschen.' : `Takt: ${paceText(session)}`;
  if (!session.sync) return ['Takt läuft', hint, 'good'];
  if (session.alarm) return ['Nicht im Takt', 'Zurück zum Ton: hoch = ein, tief = aus', 'alarm'];
  return monitor?.verdicts.length ? ['Im Takt', hint, 'good'] : ['Sync läuft', hint, 'good'];
}

const rhythmText = ({ inSec, outSec }) => `${german(inSec)} s ein, ${german(outSec)} s aus`;

const tonesText = (n) => (n === 1 ? '1 Ton' : `${n} Tönen`);

function paceText(session) {
  const { tempo } = session;
  if (!tempo) return rhythmText(session.paced);
  const percent = Math.round((1.05 ** tempo - 1) * 100);
  return `${rhythmText(session.paced)} (${percent > 0 ? '+' : ''}${percent} %)`;
}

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
  $('slower').disabled = $('faster').disabled = !session.metronome;
  $('flip').disabled = !session.detector.axis;
  $('choose').hidden = run.demo || now - run.lastData < 15;
  $('astray').hidden = !run.demo;
  $('astray').textContent = run.belt.astray ? 'Wieder im Takt atmen' : 'Abschweifen nachstellen';
  $('awake-note').hidden = !mayFallAsleep();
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
  const { rhythms, selected, windowSec, alarmAfter, level, sound, minutes } = settings;
  const rhythm = selectedRhythm(settings);
  $('start-info').textContent = `${selected} · ${minutes === 1 ? '1 Minute' : `${minutes} Minuten`}`;
  for (const button of $('minutes').children) button.ariaPressed = String(Number(button.dataset.minutes) === minutes);
  $('minutes-own').value = minutes;
  $('rhythms').replaceChildren(...rhythms.map(({ name }) => {
    const button = document.createElement('button');
    button.textContent = name;
    button.ariaPressed = String(name === selected);
    button.onclick = () => change({ selected: name });
    return button;
  }));
  $('in-value').textContent = `${german(rhythm.inSec)} s`;
  $('out-value').textContent = `${german(rhythm.outSec)} s`;
  $('rhythm-delete').disabled = rhythms.length < 2;
  $('window-value').textContent = `± ${german(windowSec, 2)} s`;
  const limit = (rhythm.inSec + rhythm.outSec) / 3;
  $('window-note').hidden = windowSec <= limit;
  $('window-note').textContent = `Bei diesem schnellen Takt gelten höchstens ± ${german(limit, 2)} s.`;
  $('alarm-after-value').textContent = tonesText(alarmAfter);
  for (const button of $('levels').children) button.ariaPressed = String(button.dataset.level === level);
  $('volume').value = chosenVolume();
  $('volume-value').textContent = `${chosenVolume()} %`;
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

for (const level of LEVELS) {
  const button = document.createElement('button');
  button.textContent = level;
  button.dataset.level = level;
  button.onclick = () => change({ level });
  $('levels').append(button);
}
$('volume').oninput = () => change({ volumes: { ...settings.volumes, [settings.level]: Number($('volume').value) } });

for (const minutes of MINUTES.choices) {
  const button = document.createElement('button');
  button.textContent = minutes;
  button.dataset.minutes = minutes;
  button.onclick = () => change({ minutes });
  $('minutes').append(button);
}
$('minutes-own').onchange = () => {
  const minutes = Number($('minutes-own').value);
  change(validMinutes(minutes) ? { minutes } : {});    // Ungültiges: zurück auf die bisherige Zahl
};

let previewSound = null;
let previewEnd;
/** Spielt einmal ein und aus, im Alarm-Fall auch den Alarm, in der gewählten Lautstärke. Danach ist sie wieder wie vorher. */
async function preview(alarm = false) {
  previewSound ??= new Sound();
  previewSound.resume();
  previewSound.setVoice(settings.sound);
  clearTimeout(previewEnd);
  await volume.begin(chosenVolume(), PREVIEW);
  if (run || breathing) return;
  clearTimeout(previewEnd);
  previewEnd = setTimeout(() => volume.end(), PREVIEW * 1000);
  previewSound.play({ kind: 'in', time: seconds() + 0.15, alarm });
  previewSound.play({ kind: 'out', time: seconds() + 1.65, alarm });
}

$('start').onclick = () => startBreathing();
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

for (const button of document.querySelectorAll('[data-rhythm]')) {
  button.onclick = () => change(stepSelected(settings, button.dataset.rhythm, Number(button.dataset.step)));
}
$('rhythm-new').onclick = () => change(addRhythm(settings));
$('rhythm-rename').onclick = async () => {
  const name = await ask('Neuer Name für den Rhythmus:', { ok: 'Umbenennen', value: settings.selected });
  if (name !== null) change(renameSelected(settings, name));
};
$('rhythm-delete').onclick = async () => {
  if (await ask(`Rhythmus „${settings.selected}“ löschen?`, { ok: 'Löschen' }) !== null) change(removeSelected(settings));
};
$('quieter').onclick = () => volume.step(-1);
$('louder').onclick = () => volume.step(1);
$('slower').onclick = () => run.session.changeTempo(-1, Math.max(run.scheduledUntil, seconds()));
$('faster').onclick = () => run.session.changeTempo(1, Math.max(run.scheduledUntil, seconds()));
for (const button of document.querySelectorAll('[data-window]')) {
  button.onclick = () => change({
    windowSec: Math.min(WINDOW.max, Math.max(WINDOW.min, settings.windowSec + Number(button.dataset.window) * WINDOW.step)),
  });
}
for (const button of document.querySelectorAll('[data-alarm-after]')) {
  button.onclick = () => change({
    alarmAfter: Math.min(ALARM_AFTER.max, Math.max(ALARM_AFTER.min, settings.alarmAfter + Number(button.dataset.alarmAfter))),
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
  $('no-bluetooth').hidden = false;
  $('start-calibrate').disabled = $('start-sync').disabled = true;
}

// ---------- Lautstärke nach einer abgebrochenen Sitzung ----------

function recoverVolume() {
  if (!run && !breathing && !loadRunning()) volume.recover();
}

// ---------- Änderungen von Claude ----------

/** Holt einstellungen.json und wendet neue Änderungen an; nur zwischen den Sitzungen. Ohne Netz oder Datei: nichts. */
async function fetchChanges() {
  if (run || breathing) return;
  let text;
  try {
    const response = await fetch(`${CHANGES_FILE}?t=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) return;
    text = await response.text();
  } catch { return; }
  if (run || breathing) return;
  const result = applyChanges(settings, text);
  if (result.applied.length) {
    change(result.settings);
    showMessage(`Claude hat deine Einstellungen geändert. Rhythmus jetzt: ${settings.selected} `
      + `(${rhythmText(selectedRhythm(settings))}), Warnton nach ${tonesText(settings.alarmAfter)}.`, 'info');
  }
  if (result.errors.length) {
    showMessage(`Änderung von Claude nicht übernommen: ${result.errors.join('; ')}`);
  }
}

navigator.serviceWorker?.register('sw.js').catch(() => {});
if (openedByIcon()) startFromIcon();
else { show('home'); fetchChanges(); recoverVolume(); }
