import { RhythmEngine, SONG_LEVEL } from './engine.js';
import { StageVJ } from './stage-vj.js';
import { TrackView } from './track-view.js';
import { read, loadUserOffset, settings, showBoard, refreshCollection, showCollection, renderResult,
  clearResult, closeSheet, pauseSheet, notify } from './sheets.js';

const $ = id => document.getElementById(id);
const states = ['home','play','result'];
const keys = ['F','J'];
const touchPadLabels = keys.map(() => '');
const touchControls = matchMedia('(pointer: coarse)');
$('tap-recorder').hidden = document.documentElement.dataset.delivery === 'h5' ||
  !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const engine = new RhythmEngine({onJudge:judge, onEnd:finish});
let hitSoundEnabled = read('hit-sound', 'on') !== 'off';
engine.setHitSoundEnabled(hitSoundEnabled);
const track = new TrackView($('notes')), stage = new StageVJ($('stage'));
let previewRequest, previewSource, previewGain;
const contacts = new Map();
track.speed = Number(read('travel', 1)) || 1;
let screen = 'home', generation = 0, runId;
let offset = loadUserOffset();
let frameId, lastJudge = -Infinity, fever = false;
let lastScore, lastSecond;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const judgmentFrames = ['scale(.82)', 'scale(1.14)', 'scale(.97)', 'scale(1)'];
const comboFrames = ['translateY(2px) scale(.95)', 'translateY(-2px) scale(1.12)', 'none'];
let judgmentAnimation, comboAnimation;

function show(next) {
  screen = next; document.body.dataset.screen = next;
  for (const state of states) $(state).hidden = next !== state;
}
function stopPreview() {
  previewRequest?.abort(); previewRequest = null;
  if (previewSource) {
    previewSource.onended = null;
    previewSource.stop(); previewSource.disconnect();
    previewGain.disconnect(); previewSource = previewGain = null;
  }
  const button = $('preview');
  button.setAttribute('aria-pressed','false'); button.setAttribute('aria-label','试听高潮片段');
  button.querySelector('use').setAttribute('href','#i-volume'); button.querySelector('span').textContent = '试听';
}
$('preview').onclick = async () => {
  if (previewRequest) { stopPreview(); return; }
  const request = new AbortController();
  previewRequest = request;
  const button = $('preview');
  button.setAttribute('aria-pressed','true'); button.setAttribute('aria-label','停止试听');
  button.querySelector('use').setAttribute('href','#i-pause'); button.querySelector('span').textContent='停止';
  try {
    const ctx = engine.ensureAudioContext();
    const [buffer] = await Promise.all([engine.loadRecording('clip', request.signal), ctx.resume()]);
    if (request.signal.aborted) return;
    previewSource = ctx.createBufferSource(); previewSource.buffer = buffer;
    previewGain = ctx.createGain();
    const startTime=ctx.currentTime, duration=Math.min(12.5,buffer.duration);
    previewGain.gain.setValueAtTime(SONG_LEVEL,startTime);
    previewGain.gain.setValueAtTime(SONG_LEVEL,startTime+Math.max(0,duration-.15));
    previewGain.gain.linearRampToValueAtTime(0,startTime+duration);
    previewSource.connect(previewGain).connect(ctx.destination);
    previewSource.onended = () => { if (previewRequest === request) stopPreview(); };
    previewSource.start(startTime,0,duration);
  } catch {
    if (request.signal.aborted) return;
    stopPreview(); notify('试听未能播放，请重试');
  }
};
$('open-settings').onclick = () => {
  stopPreview();
  settings({
    offset, speed:track.speed, hitSoundEnabled,
    onOffset:n => { offset=n; }, onSpeed:n => { track.speed=n; },
    onHitSound:setHitSound,
  });
};
$('open-board').onclick = () => showBoard();
$('open-cards').onclick = showCollection;
$('desktop-cards').onclick = showCollection;

function setHitSound(enabled) {
  hitSoundEnabled=enabled; engine.setHitSoundEnabled(enabled);
}
function zero() {
  contacts.clear(); lastScore = -1; lastSecond = -1; lastJudge = -Infinity; fever = false;
  track.reset(); stage.reset(); $('judgment').textContent = ''; $('combo').textContent = '';
  $('fever-label').hidden = true;
}
async function start() {
  const version = ++generation;
  closeSheet(); clearResult(); stopPreview(); cancelAnimationFrame(frameId); zero();
  const id = globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  runId = id;
  $('start').disabled = true; $('start').querySelector('span').lastChild.textContent = '正在载入…';
  try {
    const ready = await engine.start({mode:'clip',difficulty:'easy',offsetMs:offset, beforePlayback(chart,recording) {
      stage.prepare('clip');
      show('play'); keysToLanes(); track.resize(); track.beatOrigin=chart.beatOriginMs;
      track.setWaveform(recording);
      if (track.w && track.h) track.makeBackdrop(touchControls.matches ? touchPadLabels : keys);
    }});
    if (!ready || version !== generation) return;
    if (document.hidden) pause(); else draw();
  } catch (error) {
    if (version === generation) { home(); notify(error.message || '演出载入失败，请重试'); }
  } finally {
    if (version === generation || screen === 'home') {
      $('start').disabled = false; $('start').querySelector('span').lastChild.textContent = '开始打歌';
    }
  }
}
function home() {
  generation++; cancelAnimationFrame(frameId); stage.pause(); engine.stop(); contacts.clear(); clearResult(); closeSheet(); stopPreview();
  show('home'); refreshCollection(); $('start').disabled = false; $('start').querySelector('span').lastChild.textContent = '开始打歌';
}
function finish(result) {
  cancelAnimationFrame(frameId); stage.pause(); contacts.clear(); closeSheet(); show('result'); renderResult(result,runId);
}
function formatTime(ms) {
  const sec = Math.floor(Math.max(0,ms) / 1000);
  return String(Math.floor(sec / 60)).padStart(2,'0') + ':' + String(sec % 60).padStart(2,'0');
}
function judge(event) {
  const miss = event.judgment === 'MISS';
  stage.react({...event, lanes:keys.length});
  if (!miss) track.pulse(event.endLane ?? event.lane, event.strength);
  const text = $('judgment'); text.textContent = event.judgment;
  text.className = 'judgment' + (miss ? ' miss' : '');
  const combo = $('combo');
  combo.textContent = event.combo > 1 ? event.combo + ' COMBO' : '';
  judgmentAnimation?.cancel(); comboAnimation?.cancel();
  if (!reducedMotion.matches) {
    const timing = {duration:260,easing:'ease-out'};
    judgmentAnimation = text.animate({transform:judgmentFrames},timing);
    if (event.combo > 1) comboAnimation = combo.animate({transform:comboFrames},timing);
  }
  lastJudge = performance.now();
}
function draw() {
  if (screen !== 'play' || engine.status !== 'playing') return;
  const s = engine.frame();
  const transport = Math.max(0, s.mediaTimeMs) / 1000;
  stage.draw({time:Math.max(0,s.timeMs)/1000, sourceTime:transport + engine.chart.sourceStartMs / 1000,
    mode:'clip', beat:s.beatPhase, music:s.music, combo:s.combo, fever:s.fever,
    playing:s.mediaTimeMs >= 0, lanes:s.lanes});
  const touch = touchControls.matches;
  track.draw(s,touch ? touchPadLabels : keys,engine.difficulty);
  const phrase = engine.duets.find(({vocal}) => s.timeMs >= vocal.timeMs - 850 && s.timeMs < vocal.endMs);
  const instruction = phrase
    ? (touch ? '按住右侧 · 左鼓 ×' : '按住 J · F 鼓 ×') + phrase.drums.length
    : (touch ? '左鼓 / 右人声' : 'F 鼓 / J 人声');
  if ($('live-level').textContent !== instruction) $('live-level').textContent = instruction;
  if (lastScore !== s.score) { $('live-score').textContent = String(s.score).padStart(7,'0'); lastScore = s.score; }
  const second = Math.max(0,Math.floor(s.mediaTimeMs / 1000));
  if (second !== lastSecond) {
    $('live-time').textContent = formatTime(s.mediaTimeMs) + ' / ' + formatTime(Math.round(s.durationMs / 1000) * 1000);
    lastSecond = second;
  }
  $('song-progress').style.transform = 'scaleX(' + Math.max(0,Math.min(1,s.mediaTimeMs / s.durationMs)) + ')';
  if (s.fever !== fever) {
    fever = s.fever; $('fever-label').hidden = !fever;
  }
  if (s.timeMs < 0) $('judgment').textContent = 'READY';
  else if (performance.now() - lastJudge > 650 && $('judgment').textContent) {
    $('judgment').textContent = ''; $('combo').textContent = s.combo > 1 ? s.combo + ' COMBO' : '';
  }
  frameId = requestAnimationFrame(draw);
}
function pause() {
  if (screen !== 'play' || !engine.pause()) return;
  cancelAnimationFrame(frameId); contacts.clear(); stage.pause(); pauseSheet(resume,start,home,hitSoundEnabled,setHitSound);
}
async function resume() {
  if (engine.status !== 'paused') return;
  try { if (await engine.resume()) { closeSheet(); draw(); } }
  catch { notify('音频尚未恢复，请点继续打歌'); }
}
function press(contact, lane, stamp) {
  if (engine.status !== 'playing' || contacts.has(contact)) return;
  contacts.set(contact,lane);
  const matched = engine.press(lane,contact,stamp);
  if (matched) {
    stage.gesture({kind:'down', lane, lanes:keys.length});
    if (engine.heldNotes().some(n => n.owner === contact)) track.pulse(lane, .7);
  }
}
function release(contact, stamp) {
  if (!contacts.has(contact)) return;
  const lane = contacts.get(contact); contacts.delete(contact);
  engine.release(lane,contact,stamp);
  if (!engine.pressed[lane]) stage.gesture({kind:'up',lane,lanes:keys.length});
}
function keysToLanes() {
  const target = $('lane-inputs');
  target.replaceChildren();
  const count = keys.length;
  target.oncontextmenu = event => event.preventDefault();
  keys.forEach((key,lane) => {
    const pad = document.createElement('button');
    pad.type = 'button';
    pad.setAttribute('aria-label', (lane === 0 ? '左侧打鼓' : '右侧接人声') + '，键盘 ' + key);
    pad.onpointerdown = event => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault(); pad.setPointerCapture(event.pointerId);
      press('p' + event.pointerId, lane, event.timeStamp);
    };
    const up = event => release('p' + event.pointerId,event.timeStamp);
    pad.onpointerup = up;
    const cancel = event => {
      const contact = 'p' + event.pointerId, lane = contacts.get(contact);
      if (lane === undefined) return;
      contacts.delete(contact); engine.cancel(contact,event.timeStamp);
      if (!engine.pressed[lane]) stage.gesture({kind:'up',lane,lanes:count});
    };
    pad.onpointercancel = cancel; pad.onlostpointercapture = cancel;
    target.append(pad);
  });
}
document.addEventListener('keydown', e => {
  if (screen !== 'play') return;
  if (e.code === 'Space' && !e.repeat && (engine.status === 'playing' || e.target === $('close-sheet'))) {
    e.preventDefault(); if (engine.status === 'playing') pause(); else resume(); return;
  }
  if (engine.status !== 'playing') return;
  if (e.key === 'Escape') { e.preventDefault(); pause(); return; }
  const letter = e.code?.startsWith('Key') ? e.code.slice(3) : e.key.toUpperCase();
  const lane = keys.indexOf(letter);
  if (lane >= 0) { e.preventDefault(); if (!e.repeat) press('k' + letter,lane,e.timeStamp); }
});
document.addEventListener('keyup', e => release('k' + (e.code?.startsWith('Key') ? e.code.slice(3) : e.key.toUpperCase()),e.timeStamp));
document.addEventListener('visibilitychange', () => { if (document.hidden) { stopPreview(); pause(); } });
window.addEventListener('pagehide', () => { stopPreview(); pause(); });
window.addEventListener('blur', () => { if (contacts.size) pause(); });
$('pause').onclick = pause; $('start').onclick = start; $('replay').onclick = start; $('result-home').onclick = home;
refreshCollection();
$('start').querySelector('span').textContent = '开始打歌';
$('start').disabled = false;
