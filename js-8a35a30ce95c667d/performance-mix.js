import { HitSound } from './hit-sound.js';

// The bank is indexed in source frames. Web Audio may decode it at a different
// rate, so convert to seconds before starting a source on the device.
export function attachSamples(notes, manifest, bank) {
  const rate = manifest?.sampleRate;
  const rows = manifest?.notes;
  if (![1,2].includes(manifest?.version) || !Number.isInteger(rate) || rate <= 0 ||
      !Array.isArray(rows) || rows.length !== notes.length) {
    throw new Error('鼓采样索引和谱面版本不匹配。');
  }
  const samples = new Map(), fingerCounts = new Map();
  for (const row of rows) {
    const { timeMs, lane, startFrame, frameCount, gain = 1 } = row;
    const key = timeMs + ':' + lane;
    if (samples.has(key) || !Number.isInteger(startFrame) || startFrame < 0 ||
        !Number.isInteger(frameCount) || frameCount <= 0 || !Number.isFinite(gain) ||
        gain < 0 || (startFrame + frameCount) / rate > bank.duration + 1 / bank.sampleRate) {
      throw new Error('鼓采样索引有误，请重新载入素材。');
    }
    // Only two hands playing the same recording share its level. A simultaneous
    // kick and snare each retain the level of their own instrument.
    const chord = timeMs + ':' + startFrame + ':' + frameCount;
    fingerCounts.set(chord, (fingerCounts.get(chord) || 0) + 1);
    const timed = manifest.version === 2;
    if (timed && (!['guide','accent'].includes(row.playback) ||
        !Number.isInteger(row.sourceFrame) || row.sourceFrame < 0)) {
      throw new Error('分轨定位信息有误，请重新载入素材。');
    }
    const songOffset = Number.isInteger(row.sourceFrame) ? row.sourceFrame / rate : timeMs / 1000;
    samples.set(key, { offset: startFrame / rate, duration: frameCount / rate, gain, chord,
      instrument: row.instrument, songOffset });
  }
  for (const note of notes) {
    const sample = samples.get(note.timeMs + ':' + note.lane);
    if (!sample) throw new Error('谱面中的音符缺少鼓采样。');
    const { offset, duration, gain, chord, instrument, songOffset } = sample;
    if (instrument) note.instrument = instrument;
    note.sample = { offset, duration, gain, fingers: fingerCounts.get(chord), songOffset };
  }
}

export class PerformanceMix {
  constructor(context) {
    this.context = context;
    this.voices = new Set();
    this.held = new Map();
    this.enabled = true;
    this.output = context.createGain();
    this.output.gain.value = 2;
    // Bound only the extra instrument sounds. Even a chord cannot attenuate
    // or clip the master, which has its own fixed-gain path to the destination.
    const peak = context.createWaveShaper();
    peak.curve = new Float32Array([-1, 0, 1]);
    const level = context.createGain();
    level.gain.value = .125;
    this.output.connect(peak).connect(level).connect(context.destination);
    const click = context.createGain();
    click.gain.value = .5;
    click.connect(this.output);
    this.hitSound = new HitSound(context, click);
  }

  setHitSoundEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.hitSound.setEnabled(this.enabled);
    if (!this.enabled) this.reset();
  }

  startVoice(note, when, elapsed) {
    const { offset, duration, gain: level, fingers } = note.sample;
    if (elapsed >= duration) return null;
    const ctx = this.context;
    const source = ctx.createBufferSource();
    source.buffer = this.bank;
    const gain = ctx.createGain();
    source.connect(gain);
    const volume = level / fingers;
    gain.gain.value = volume;
    // Resuming mid-wave needs a short attack. A fresh hit keeps its recorded attack.
    if (elapsed > 0) {
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(volume, when + .005);
    }
    const pan = note.type === 'slide' ? ctx.createStereoPanner?.() : null;
    if (pan) {
      pan.pan.value = this.slidePan(note, note.currentLane ?? note.lane);
      gain.connect(pan).connect(this.output);
    } else gain.connect(this.output);
    const voice = { source, gain, pan };
    this.voices.add(voice);
    if (note.type === 'hold' || note.type === 'slide') this.held.set(note.id, voice);
    source.onended = () => {
      this.voices.delete(voice);
      if (this.held.get(note.id) === voice) this.held.delete(note.id);
      source.disconnect();
      gain.disconnect();
      pan?.disconnect();
    };
    source.start(when, offset + elapsed, duration - elapsed);
    return voice;
  }

  hit(note, grade) {
    const sample = note.sample, now = this.context.currentTime;
    const vocalHold = note.type === 'hold' && note.instrument === 'vocals';
    if (!this.enabled || (!vocalHold && (grade ?? note.headGrade) === 'GOOD')) return now;
    if (grade) this.hitSound.play(note, grade, sample.fingers);
    const at = this.songStartTime + sample.songOffset;
    this.startVoice(note, Math.max(at, now), Math.max(0, now - at));
    return now;
  }

  slidePan(note, lane) {
    const direction = Math.sign(note.endLane - note.lane);
    return (lane === note.endLane ? direction : -direction) * .45;
  }

  move(note, lane) {
    this.held.get(note.id)?.pan?.pan.setTargetAtTime(this.slidePan(note, lane), this.context.currentTime, .024);
  }

  end(note) {
    const voice = this.held.get(note.id);
    if (!voice) return;
    this.held.delete(note.id);
    const now = this.context.currentTime;
    const level = voice.gain.gain;
    if (level.cancelAndHoldAtTime) level.cancelAndHoldAtTime(now);
    else {
      const current = level.value;
      level.cancelScheduledValues(now);
      level.setValueAtTime(current, now);
    }
    level.linearRampToValueAtTime(0, now + .014);
    voice.source.stop(now + .014);
  }

  reset() {
    this.hitSound.silence();
    for (const { source } of this.voices) {
      source.disconnect();
      source.stop();
    }
    this.voices.clear();
    this.held.clear();
  }
}
