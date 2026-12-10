// A short pitched rim and a shared noise burst give each accepted key a physical attack.
export class HitSound {
  constructor(context, output) {
    this.context = context;
    this.output = output;
    this.enabled = true;
    this.active = new Set();
    if (!output || !context.createOscillator || !context.createBuffer) return;
    const rate = context.sampleRate;
    this.noise = context.createBuffer(1, Math.ceil(.045 * rate), rate);
    const pcm = this.noise.getChannelData(0);
    let seed = 30719, previous = 0;
    for (let i = 0; i < pcm.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const value = seed / 2147483648 - 1;
      const time = i / rate;
      // Differentiate white noise for a crisp stick sound, then bake its envelope.
      pcm[i] = (value - previous) * .50 * Math.min(1, time / .0015) * Math.exp(-time / .009);
      previous = value;
    }
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled) this.silence();
  }

  play(note, grade, chordSize) {
    const drums = note.instrument === 'drums';
    if (!this.enabled || !this.noise || (grade !== 'PERFECT' && grade !== 'GREAT') ||
        (!drums && note.instrument !== 'kick' && note.instrument !== 'snare')) return null;
    const ctx = this.context, rim = ctx.createOscillator(), noise = ctx.createBufferSource();
    const toneGain = ctx.createGain(), noiseGain = ctx.createGain(), level = ctx.createGain();
    const kick = note.instrument === 'kick';
    noise.buffer = this.noise;
    rim.type = 'triangle';
    const duration = kick ? .050 : .043;
    rim.connect(toneGain).connect(level);
    noise.connect(noiseGain).connect(level);
    level.connect(this.output);
    // Identical chord timestamps share the single-head amplitude budget.
    level.gain.value = (grade === 'PERFECT' ? 1 : .75) * (drums ? .55 : 1) / Math.max(1, chordSize || 1);
    noiseGain.gain.value = kick ? .23 : .41;
    const at = ctx.currentTime;
    rim.frequency.setValueAtTime(kick ? 910 : 1570, at);
    rim.frequency.exponentialRampToValueAtTime(kick ? 430 : 870, at + .022);
    toneGain.gain.setValueAtTime(.0001, at);
    toneGain.gain.linearRampToValueAtTime(kick ? .40 : .34, at + .0014);
    toneGain.gain.exponentialRampToValueAtTime(.0001, at + duration);
    const voice = {rim, noise, level};
    this.active.add(voice);
    let remaining = 2;
    const ended = () => {
      if (--remaining) return;
      this.active.delete(voice);
      rim.disconnect(); toneGain.disconnect(); noise.disconnect(); noiseGain.disconnect(); level.disconnect();
    };
    rim.onended = ended;
    noise.onended = ended;
    rim.start(at); noise.start(at);
    rim.stop(at + duration + .001);
    return at;
  }

  silence() {
    const now = this.context.currentTime;
    for (const {rim, noise, level} of this.active) {
      level.gain.setTargetAtTime(0, now, .001);
      rim.stop(now + .004);
      noise.stop(now + .004);
    }
  }
}
