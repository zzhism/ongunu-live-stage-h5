import { PerformanceMix, attachSamples } from './performance-mix.js';
import { getReward } from './cards-config.js';

// Scoring, note motion and beat-reactive visuals share the same Web Audio clock.
const DIFFICULTIES = ['easy', 'normal', 'hard'];
const MODES = ['clip', 'full'];
const h5Delivery = globalThis.document?.documentElement?.dataset.delivery === 'h5';
export const RECORDINGS = { clip: h5Delivery ? 'ongunu-60s.mp3' : 'ongunu-60s.flac', full: 'ongunu-full.flac' };
// Reserve a fixed amount of headroom for the independent key audio.
export const SONG_LEVEL = .875;
export const AUDIO_LATENCY = .016;
const CLIP_DUET_ASSET = 'clip-duet-v4';
const FULL_ASSET = 'full-stems-v3';
const LEAD_IN_MS = 650;
const REGRAB_MS = 350;
const LOOKAHEAD_MS = 2500;
const GOOD_WINDOW = 170;
const HANDOFF_MS = 135;
const WEIGHTS = { PERFECT: 1, GREAT: 0.8, GOOD: 0.5, MISS: 0 };
const asset = path => new URL('../' + path, import.meta.url);

function inputStamp(eventTime, now) {
  if (!Number.isFinite(eventTime) || eventTime <= 0) return now;
  const stamp = eventTime > 1e12 ? eventTime - performance.timeOrigin : eventTime;
  return stamp >= 0 && stamp <= now + 5 ? Math.min(stamp, now) : now;
}

export function eventContextTime(context, eventTime) {
  const now = performance.now();
  return Math.max(0, context.currentTime - (now - inputStamp(eventTime, now)) / 1000);
}

// Both timestamps use AudioContext seconds. This samples the position at the
// output device for judging and drawing. It never changes the music transport.
export function audibleContextTime(context, eventTime) {
  const now = performance.now(), stamp = inputStamp(eventTime, now);
  const rendered = context.currentTime - (now - stamp) / 1000;
  const output = context.getOutputTimestamp?.();
  if (output?.performanceTime > 0 && Math.abs(now - output.performanceTime) < 1000) {
    const heard = output.contextTime + (stamp - output.performanceTime) / 1000;
    if (heard >= 0 && heard <= rendered + .020) return Math.min(heard, rendered);
  }
  return Math.max(0, rendered - (context.outputLatency || 0));
}

function calibratedTime(rawMs, offsetMs) {
  // Microsecond precision avoids a float rounding error on an inclusive judgment boundary.
  return Math.round((rawMs + offsetMs) * 1000) / 1000;
}

function previousIndex(items, time, at) {
  let lo = 0, hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (at(items[mid]) <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

function timingGrade(delta) {
  const error = Math.abs(delta);
  if (error <= 65) return 'PERFECT';
  if (error <= 120) return 'GREAT';
  if (error <= GOOD_WINDOW) return 'GOOD';
  return null;
}

function pairVocalHolds(notes) {
  const phrases = [];
  for (const vocal of notes) {
    if (vocal.type !== 'hold' || vocal.instrument !== 'vocals') continue;
    const drums = notes.filter(note => note.lane === 0 &&
      note.timeMs >= vocal.timeMs && note.timeMs < vocal.endMs);
    if (!drums.length) continue;
    for (const drum of drums) drum.vocalHold = vocal;
    phrases.push({ vocal, drums });
  }
  return phrases;
}

async function fetchAsset(path, signal) {
  const response = await fetch(asset(path), { signal, cache: h5Delivery ? 'default' : 'no-cache' });
  if (!response.ok) throw new Error('素材载入失败，请重试。');
  return response;
}

export class RhythmEngine {
  constructor({ onJudge = () => {}, onStrike = () => {}, onEnd = () => {} } = {}) {
    this.onJudge = onJudge;
    this.onStrike = onStrike;
    this.hitSoundEnabled = true;
    this.onEnd = onEnd;
    this.context = null;
    this.chartCache = new Map();
    this.contacts = new Map();
    this.performanceCache = null;
    this.generation = 0;
    this.status = 'idle';
    this.notes = [];
    this.firstActive = 0;
    this.pressed = [];
    this.positionMs = 0;
    this.offsetMs = 0;
    this.resetScore();
  }

  resetScore() {
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.earned = 0;
    this.judged = 0;
    this.counts = { PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0 };
  }

  setOffsetMs(value) {
    this.offsetMs = Math.max(-150, Math.min(150, Number(value) || 0));
  }

  setHitSoundEnabled(enabled) {
    this.hitSoundEnabled = Boolean(enabled);
    this.mix?.setHitSoundEnabled(this.hitSoundEnabled);
  }

  ensureAudioContext() {
    if (!this.context || this.context.state === 'closed') {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) throw new Error('此浏览器未提供音频播放支持。');
      this.context = new Audio({ latencyHint: AUDIO_LATENCY });
      this.songGain = this.context.createGain();
      this.songGain.gain.value = SONG_LEVEL;
      this.songGain.connect(this.context.destination);
      this.mix = new PerformanceMix(this.context);
      this.mix.setHitSoundEnabled(this.hitSoundEnabled);
    }
    return this.context;
  }

  async loadChart(mode, difficulty, signal) {
    const key = mode === 'clip' ? CLIP_DUET_ASSET : FULL_ASSET + '-' + difficulty;
    if (!this.chartCache.has(key)) {
      const response = await fetchAsset('charts/' + key + '.json', signal);
      this.chartCache.set(key, await response.json());
    }
    const chart = this.chartCache.get(key);
    return mode === 'clip' ? chart : chart.full;
  }

  async loadMusic(signal) {
    if (!this.musicMap) {
      const response = await fetchAsset('charts/music.json', signal);
      this.musicMap = await response.json();
    }
    return this.musicMap;
  }

  async decode(path, signal) {
    const response = await fetchAsset('assets/audio/' + path, signal);
    return this.context.decodeAudioData(await response.arrayBuffer());
  }

  async loadRecording(mode, signal) {
    if (this.recording?.mode === mode) return this.recording.buffer;
    this.recording = null;
    const buffer = await this.decode(RECORDINGS[mode], signal);
    if (!signal?.aborted) this.recording = { mode, buffer };
    return buffer;
  }

  async loadPerformance(mode, difficulty, signal) {
    const bankName = mode === 'clip' ? CLIP_DUET_ASSET : FULL_ASSET;
    const key = mode === 'clip' ? bankName : bankName + '-' + difficulty;
    if (this.performanceCache?.key === key) return this.performanceCache;
    const bankForMode = this.performanceCache?.mode === mode ? this.performanceCache.bank : null;
    // Keep only the chosen arrangement in memory on mobile. Difficulties share a sample bank.
    this.performanceCache = null;
    const prefix = 'keys/' + key;
    const [bank, manifest] = await Promise.all([
      bankForMode || this.decode('keys/' + bankName + '-bank.flac', signal),
      fetchAsset('assets/audio/' + prefix + '.json', signal).then(response => response.json()),
    ]);
    return { key, mode, bank, manifest };
  }

  async start({ mode = 'clip', difficulty = 'easy', offsetMs = 0, beforePlayback } = {}) {
    this.stop();
    if (!MODES.includes(mode) || !DIFFICULTIES.includes(difficulty)) {
      throw new Error('无法识别该演出模式。');
    }
    this.mode = mode;
    this.difficulty = mode === 'clip' ? 'easy' : difficulty;
    this.chart = null;
    this.firstActive = 0;
    this.notes = [];
    this.pressed = [];
    this.positionMs = -LEAD_IN_MS;
    this.setOffsetMs(offsetMs);
    this.resetScore();
    const gen = this.generation;
    this.request = new AbortController();
    this.status = 'loading';
    try {
      // Unlock inside the original tap handler, before fetching or decoding.
      this.ensureAudioContext();
      const signal = this.request.signal;
      const [chart, recording, arrangement] = await Promise.all([
        this.loadChart(mode, difficulty, signal), this.loadRecording(mode, signal),
        this.loadPerformance(mode, difficulty, signal),
        this.context.resume(), this.loadMusic(signal),
      ]);
      if (gen !== this.generation) return false;
      this.chart = chart;
      this.buffer = recording;
      this.notes = this.chart.notes.map((note, id) => ({ ...note, id, state: 'pending',
        instrument: note.instrument || (note.voice === 'low' ? 'kick' : 'snare') }));
      attachSamples(this.notes, arrangement.manifest, arrangement.bank);
      this.duets = mode === 'clip' ? pairVocalHolds(this.notes) : [];
      this.performanceCache = arrangement;
      this.mix.bank = arrangement.bank;
      this.pressed = Array(this.chart.lanes).fill(false);
      beforePlayback?.(chart, recording);
      this.playFrom(this.positionMs);
      return true;
    } catch (error) {
      if (gen !== this.generation) return false;
      this.stop();
      throw error;
    }
  }

  playFrom(positionMs) {
    const source = this.context.createBufferSource();
    source.buffer = this.buffer;
    const now = this.context.currentTime;
    this.playStartTime = now - positionMs / 1000;
    // The recording has one route to the speakers. Judgments only touch the effects bus.
    source.connect(this.songGain);
    this.source = source;
    source.onended = () => {
      if (this.source === source && this.status === 'playing') this.finish();
    };
    source.start(now + Math.max(0, -positionMs / 1000), Math.max(0, positionMs / 1000));
    this.mix.songStartTime = this.playStartTime;
    this.status = 'playing';
  }

  disconnect() {
    if (!this.source) return;
    this.source.onended = null;
    this.source.stop();
    this.source.disconnect();
    this.source = null;
  }

  // Positive offset advances the chart; media progress still follows the original recording.
  rawTime(eventTime) {
    if (this.status === 'playing') return (eventContextTime(this.context, eventTime) - this.playStartTime) * 1000;
    return this.positionMs;
  }

  time(eventTime) {
    const ms = this.status === 'playing'
      ? (audibleContextTime(this.context, eventTime) - this.playStartTime) * 1000
      : this.positionMs;
    return calibratedTime(ms, this.offsetMs);
  }

  pause() {
    if (this.status !== 'playing') return false;
    this.positionMs = this.rawTime();
    const time = this.time();
    this.advance(time);
    this.disconnect();
    this.status = 'paused';
    this.contacts.clear();
    this.mix?.reset();
    this.pressed.fill(false);
    for (const note of this.notes) {
      if (note.state === 'holding') {
        note.regrabUntil = time + REGRAB_MS;
        delete note.handoffUntil;
        delete note.owner;
      }
    }
    return true;
  }

  async resume() {
    if (this.status !== 'paused') return false;
    const gen = this.generation;
    await this.context.resume();
    if (gen !== this.generation || this.status !== 'paused') return false;
    this.playFrom(this.positionMs);
    return true;
  }

  stop() {
    this.generation++;
    this.request?.abort();
    this.request = null;
    this.contacts.clear();
    this.mix?.reset();
    if (this.mix) this.mix.bank = null;
    this.disconnect();
    this.buffer = null;
    this.chart = null;
    this.notes = [];
    this.duets = [];
    this.firstActive = 0;
    this.pressed = [];
    this.positionMs = 0;
    this.status = 'idle';
  }

  inChorus(time) {
    return Boolean(this.chart?.feverSections.some(([a, b]) => time >= a && time < b));
  }

  strike(note, grade, timeMs) {
    const soundTime = this.mix.hit(note, grade);
    if (grade !== 'PERFECT' && grade !== 'GREAT') return;
    this.onStrike({ id: note.id, type: note.type, instrument: note.instrument, voice: note.voice,
      lane: note.lane, endLane: note.endLane ?? note.lane, strength: note.strength,
      grade, judgment: grade, timeMs, noteTimeMs: note.timeMs, soundTime });
  }

  settle(note, judgment, time) {
    if (note.state === 'done') return;
    if (note.vocalHold && judgment !== 'MISS') {
      // The last drum can be hit slightly late, after the vocal tail was
      // scored automatically. The player's right hand may still be down.
      note.playedTogether = this.contacts.get(note.vocalHold.owner) === note.vocalHold.lane;
    }
    if (note.state === 'holding') this.mix?.end(note);
    note.state = 'done';
    note.judgment = judgment;
    this.counts[judgment]++;
    this.judged++;
    this.earned += WEIGHTS[judgment];
    this.combo = judgment === 'MISS' ? 0 : this.combo + 1;
    this.maxCombo = Math.max(this.combo, this.maxCombo);
    const fever = this.combo >= 30;
    this.score += 1000 * WEIGHTS[judgment] * (fever ? 2 : 1) * (note.type === 'spiral' ? 2 : 1);
    this.onJudge({ judgment, grade: judgment, instrument: note.instrument, id: note.id, lane: note.lane, endLane: note.endLane ?? note.lane,
      type: note.type, voice: note.voice, strength: note.strength, combo: this.combo, score: this.score, fever });
  }

  advance(time) {
    for (let i = this.firstActive; i < this.notes.length; i++) {
      const note = this.notes[i];
      if (note.timeMs > time) break;
      if (note.state === 'pending' && time > note.timeMs + GOOD_WINDOW) {
        this.settle(note, 'MISS', time);
      } else if (note.state === 'holding') {
        const deadline = note.regrabUntil ?? note.handoffUntil;
        if (deadline !== undefined) {
          if (time > deadline) this.settle(note, 'MISS', time);
        } else if (note.type === 'slide' && note.currentLane !== note.endLane) {
          if (time > note.endMs + GOOD_WINDOW) this.settle(note, 'MISS', time);
        } else if (time >= note.endMs) {
          this.settle(note, note.headGrade, note.endMs);
        }
      }
    }
    while (this.firstActive < this.notes.length && this.notes[this.firstActive].state === 'done') {
      this.firstActive++;
    }
  }

  heldNotes() {
    return this.notes.filter(n => n.state === 'holding');
  }

  updateContact(contact, lane) {
    const previous = this.contacts.get(contact);
    if (lane === undefined) this.contacts.delete(contact);
    else this.contacts.set(contact, lane);
    if (previous !== undefined) this.pressed[previous] = [...this.contacts.values()].includes(previous);
    if (lane !== undefined) this.pressed[lane] = true;
  }

  transfer(note, lane, contact, time) {
    if (note.type !== 'slide' || note.currentLane === note.endLane || lane !== note.endLane) return false;
    // Crossing the rail boundary is part of one continuous gesture. The destination
    // is held to the tail, so an immediate second key on the head cannot autoplay it.
    if (time < note.timeMs + Math.min(145, (note.endMs - note.timeMs) * .20)) return false;
    if (time > note.endMs) {
      const late = timingGrade(time - note.endMs);
      if (!late) return false;
      if (WEIGHTS[late] < WEIGHTS[note.headGrade]) note.headGrade = late;
    }
    delete note.handoffUntil;
    note.owner = contact;
    note.currentLane = lane;
    this.mix?.move(note, lane, this.chart.lanes);
    this.advance(time);
    return true;
  }

  validLane(lane) {
    return Number.isInteger(lane) && lane >= 0 && lane < this.pressed.length;
  }

  press(lane, contact = 'k' + lane, eventTime) {
    if (this.status !== 'playing' || !this.validLane(lane) || this.contacts.has(contact)) return false;
    const time = this.time(eventTime);
    this.advance(time);
    this.updateContact(contact, lane);
    for (const note of this.heldNotes()) {
      if (note.regrabUntil !== undefined && note.currentLane === lane) {
        note.owner = contact;
        delete note.regrabUntil;
        this.mix.hit(note, null);
        this.advance(time);
        return true;
      }
      // Key rollover/brief lift is allowed. A second finger never inherits a slide.
      if (String(contact).startsWith('k') && String(note.owner).startsWith('k') &&
          note.regrabUntil === undefined && this.transfer(note, lane, contact, time)) return true;
    }
    let nearest = null;
    let distance = Infinity;
    for (let i = this.firstActive; i < this.notes.length; i++) {
      const note = this.notes[i];
      if (note.timeMs > time + GOOD_WINDOW) break;
      if (note.state !== 'pending' || note.lane !== lane) continue;
      const error = Math.abs(time - note.timeMs);
      if (error <= GOOD_WINDOW && error < distance) {
        nearest = note;
        distance = error;
      }
    }
    if (!nearest) return false;
    const judgment = timingGrade(distance);
    this.strike(nearest, judgment, time);
    if (nearest.type === 'hold' || nearest.type === 'slide') {
      nearest.state = 'holding';
      nearest.owner = contact;
      nearest.currentLane = lane;
      nearest.headGrade = judgment;
    } else this.settle(nearest, judgment, time);
    return true;
  }

  move(lane, contact, eventTime) {
    if (this.status !== 'playing' || !this.validLane(lane) || !this.contacts.has(contact) ||
        this.contacts.get(contact) === lane) return false;
    const time = this.time(eventTime);
    this.advance(time);
    this.updateContact(contact, lane);
    const note = this.heldNotes().find(n => n.owner === contact);
    if (!note) return false;
    if (this.transfer(note, lane, contact, time)) return true;
    this.settle(note, 'MISS', time);
    return false;
  }

  cancel(contact, eventTime) {
    if (this.status !== 'playing' || !this.contacts.has(contact)) return;
    const time = this.time(eventTime);
    this.advance(time);
    this.updateContact(contact, undefined);
    const note = this.heldNotes().find(n => n.owner === contact);
    if (note) this.settle(note, 'MISS', time);
  }

  release(lane, contact = 'k' + lane, eventTime) {
    if (this.status !== 'playing' || !this.contacts.has(contact)) return;
    const time = this.time(eventTime);
    this.advance(time);
    this.updateContact(contact, undefined);
    const note = this.heldNotes().find(n => n.owner === contact);
    if (!note) return;
    if (note.type === 'slide' && note.currentLane !== note.endLane) {
      if (String(contact).startsWith('k')) {
        note.handoffUntil = Math.min(time + HANDOFF_MS, note.endMs + GOOD_WINDOW);
      } else this.settle(note, 'MISS', time);
      return;
    }
    const tail = timingGrade(note.endMs - time) || 'MISS';
    this.settle(note, WEIGHTS[tail] < WEIGHTS[note.headGrade] ? tail : note.headGrade, time);
  }

  musicAt(timeMs) {
    const map = this.musicMap;
    if (!map || !this.chart || timeMs < 0) {
      return {low:0, mid:0, high:0, energy:0, accent:0, phrase:0, phrasePhase:0, band:'low'};
    }
    const t = this.chart.sourceStartMs + timeMs;
    const frame = Math.min(Math.max(0,t/map.stepMs), map.signals.length-1);
    const i = Math.floor(frame), part = frame-i;
    const a = map.signals[i], b = map.signals[Math.min(i+1,map.signals.length-1)];
    const value = j => (a[j] + (b[j]-a[j])*part) / 255;
    const index = previousIndex(map.accents, t, cue => cue[0]);
    const cue = map.accents[index];
    const phrase = Math.max(0, previousIndex(map.phraseStartsMs, t, ms => ms));
    const start = map.phraseStartsMs[phrase], end = map.phraseStartsMs[phrase+1] ?? map.durationMs;
    return {low:value(0),mid:value(1),high:value(2),energy:value(3),
      accent:cue ? cue[2]/255 * Math.exp(-(t-cue[0])/105) : 0,
      band:cue ? ['low','mid','high'][cue[1]] : 'low', phrase,
      phrasePhase:Math.max(0,Math.min(1,(t-start)/Math.max(1,end-start)))};
  }

  frame() {
    const timeMs = this.time();
    const mediaTimeMs = timeMs - this.offsetMs;
    if (this.status === 'playing') this.advance(timeMs);
    const notes = [];
    for (let i = this.firstActive; i < this.notes.length; i++) {
      const note = this.notes[i];
      if (note.timeMs > timeMs + LOOKAHEAD_MS) break;
      if (note.state !== 'done') notes.push(note);
    }
    const fever = this.combo >= 30;
    const phase = fever || this.inChorus(timeMs) ? 2 : this.combo >= 15 ? 1 : 0;
    const bpm = this.chart?.bpm || 128;
    const beats = (timeMs - (this.chart?.beatOriginMs || 0)) * bpm / 60000;
    return { timeMs, mediaTimeMs, audioTimeMs: mediaTimeMs, music: this.musicAt(timeMs), durationMs: this.chart?.durationMs || 0, lanes: this.chart?.lanes || 0,
      notes, score: this.score, combo: this.combo, maxCombo: this.maxCombo,
      accuracy: this.judged ? 100 * this.earned / this.judged : 100,
      fever, phase, bpm, beatPhase: beats - Math.floor(beats),
      pressed: this.pressed, status: this.status };
  }

  finish() {
    this.advance(this.chart.durationMs);
    for (const note of this.notes) {
      if (note.state !== 'done') this.settle(note, 'MISS', this.chart.durationMs);
    }
    this.positionMs = this.chart.durationMs;
    this.pressed.fill(false);
    this.status = 'ended';
    this.mix?.reset();
    this.contacts.clear();
    this.source?.disconnect();
    this.source = null;
    const accuracy = this.judged ? 100 * this.earned / this.judged : 0;
    const fullCombo = this.judged > 0 && this.counts.MISS === 0;
    const { grade, rarity } = getReward({ accuracy: accuracy / 100, fullCombo, difficulty: this.difficulty });
    this.onEnd({ score: this.score, maxCombo: this.maxCombo, accuracy, grade, rarity,
      fullCombo, counts: { ...this.counts }, mode: this.mode, difficulty: this.difficulty,
      duets: { total: this.duets.length, completed: this.duets.filter(({ vocal, drums }) =>
        vocal.judgment !== 'MISS' && drums.every(drum => drum.playedTogether)).length },
      edition: this.chart.edition });
  }
}
