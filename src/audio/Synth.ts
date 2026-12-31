import type { Mix } from './mix';

/** Seconds for a continuous sound to follow a change; hides the steps between frames. */
const GLIDE = 0.07;
/** Share of the loudness for engines and wind; the rest is room for touchdowns and warnings. */
const BACKGROUND = 0.45;

/**
 * All sounds of the simulator, generated from oscillators and noise; there are no recordings.
 * Works with any audio context, so that checks can render it to a buffer.
 */
export class Synth {
  /** Final volume, 0..1. */
  readonly master: GainNode;
  /** Continuous sounds; closed while the flight is paused. */
  private readonly running: GainNode;
  /** Single events and warnings, not muffled by the cabin. */
  private readonly direct: GainNode;
  private readonly cabin: BiquadFilterNode;
  private readonly noise: AudioBuffer;
  private readonly piston: { gain: GainNode; tone: BiquadFilterNode; oscillators: OscillatorNode[] };
  private readonly whine: { gain: GainNode; oscillators: OscillatorNode[] };
  private readonly blast: { gain: GainNode; filter: BiquadFilterNode };
  private readonly wind: { gain: GainNode; filter: BiquadFilterNode };
  private readonly roll: { gain: GainNode; filter: BiquadFilterNode };
  private readonly horn: GainNode;
  private readonly shaker: GainNode;

  constructor(readonly ctx: BaseAudioContext) {
    this.master = this.gain(0);
    // Catches the rare moment when everything is loud at once.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -9;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.2;
    limiter.connect(this.master).connect(ctx.destination);
    this.running = this.gain(0, limiter);
    this.direct = this.gain(1, limiter);
    this.cabin = this.filter('lowpass', 16000, 0.5);
    this.cabin.connect(this.running);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const samples = this.noise.getChannelData(0);
    let seed = 1;
    for (let i = 0; i < samples.length; i++) {
      seed = (seed * 16807) % 2147483647;
      samples[i] = (seed / 2147483647) * 2 - 1;
    }

    this.piston = this.createPiston();
    this.whine = this.createWhine();
    this.blast = this.createNoise('lowpass', 200, 0.4, 0);
    this.wind = this.createNoise('bandpass', 400, 0.55, 0.9);
    this.roll = this.createNoise('lowpass', 120, 1.2, 1.7);
    this.horn = this.createHorn();
    this.shaker = this.createShaker();
  }

  private gain(value: number, to?: AudioNode): GainNode {
    const node = this.ctx.createGain();
    node.gain.value = value;
    if (to) node.connect(to);
    return node;
  }

  private filter(type: BiquadFilterType, hz: number, q: number): BiquadFilterNode {
    const node = this.ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = hz;
    node.Q.value = q;
    return node;
  }

  private oscillator(type: OscillatorType, hz: number, cents = 0): OscillatorNode {
    const node = this.ctx.createOscillator();
    node.type = type;
    node.frequency.value = hz;
    node.detune.value = cents;
    node.start();
    return node;
  }

  private loop(offset: number): AudioBufferSourceNode {
    const node = this.ctx.createBufferSource();
    node.buffer = this.noise;
    node.loop = true;
    node.start(0, offset);
    return node;
  }

  /** `offset` starts each sound elsewhere in the same noise, so that they do not add up. */
  private createNoise(type: BiquadFilterType, hz: number, q: number, offset: number) {
    const gain = this.gain(0, this.cabin);
    const filter = this.filter(type, hz, q);
    this.loop(offset).connect(filter).connect(gain);
    return { gain, filter };
  }

  /** One full engine cycle is the base tone; every fourth harmonic is a cylinder firing. */
  private createPiston() {
    const real = new Float32Array(49), imag = new Float32Array(49);
    // The first two are too low to hear and would only use up loudness.
    for (let i = 3; i < 49; i++) {
      const strength = i % 4 === 0 ? 1 : i % 2 === 0 ? 0.3 : 0.16;
      // Scattered phases avoid one sharp peak per cycle.
      const phase = i * i * 0.7;
      real[i] = (strength * Math.cos(phase)) / i ** 0.6;
      imag[i] = (strength * Math.sin(phase)) / i ** 0.6;
    }
    const wave = this.ctx.createPeriodicWave(real, imag);
    const gain = this.gain(0, this.cabin);
    const tone = this.filter('lowpass', 400, 0.7);
    tone.connect(this.filter('highpass', 45, 0.7)).connect(gain);
    const oscillators = [0, 9].map((cents) => {
      const o = this.oscillator('sine', 5, cents);
      o.setPeriodicWave(wave);
      o.connect(tone);
      return o;
    });
    return { gain, tone, oscillators };
  }

  /** Two engines never turn at exactly the same speed, which gives the slow beat of a real jet. */
  private createWhine() {
    const gain = this.gain(0, this.cabin);
    const oscillators = [-3, 4].map((cents) => this.oscillator('triangle', 400, cents));
    for (const o of oscillators) o.connect(gain);
    return { gain, oscillators };
  }

  /** Reed horn of a light aircraft: a nasal, slightly wavering tone. */
  private createHorn() {
    const gate = this.gain(0, this.direct);
    const tone = this.filter('bandpass', 1300, 0.8);
    tone.connect(gate);
    const reed = this.oscillator('sawtooth', 430);
    reed.connect(tone);
    const waver = this.gain(6, undefined);
    waver.connect(reed.frequency);
    this.oscillator('sine', 7).connect(waver);
    return gate;
  }

  /** Stick shaker of an airliner: a hard rattle about twenty times per second. */
  private createShaker() {
    const gate = this.gain(0, this.direct);
    const beat = this.gain(0.5, gate);
    this.oscillator('square', 21).connect(this.gain(0.5)).connect(beat.gain);
    this.loop(2.3).connect(this.filter('bandpass', 950, 1.4)).connect(beat);
    this.oscillator('square', 84).connect(this.gain(0.25)).connect(beat);
    return gate;
  }

  private glide(param: AudioParam, value: number, seconds = GLIDE) {
    param.setTargetAtTime(value, this.ctx.currentTime, seconds);
  }

  set volume(v: number) {
    // Loudness is felt on a curve, so half the slider sounds about half as loud.
    this.glide(this.master.gain, v * v, 0.03);
  }

  set active(on: boolean) {
    this.glide(this.running.gain, on ? BACKGROUND : 0, 0.08);
  }

  apply(m: Mix) {
    for (const o of this.piston.oscillators) this.glide(o.frequency, m.pistonHz / 4);
    this.glide(this.piston.gain.gain, m.piston);
    this.glide(this.piston.tone.frequency, m.pistonCutoff);
    for (const o of this.whine.oscillators) this.glide(o.frequency, m.whineHz);
    this.glide(this.whine.gain.gain, m.whine);
    // A lower corner lets less noise through; make up for it.
    this.glide(this.blast.gain.gain, m.blast * Math.sqrt(2400 / m.blastHz));
    this.glide(this.blast.filter.frequency, m.blastHz);
    this.glide(this.wind.gain.gain, m.wind);
    this.glide(this.wind.filter.frequency, m.windHz);
    this.glide(this.roll.gain.gain, m.roll * 3);
    this.glide(this.roll.filter.frequency, m.rollHz);
    this.glide(this.cabin.frequency, m.cabinCutoff);
  }

  setStall(on: boolean, airliner: boolean) {
    this.glide(this.horn.gain, on && !airliner ? 0.42 : 0, 0.015);
    this.glide(this.shaker.gain, on && airliner ? 0.6 : 0, 0.015);
  }

  /** Noise that starts at once and fades; returns nothing because it cleans up after itself. */
  private burst(type: BiquadFilterType, from: number, to: number, q: number, level: number, seconds: number, delay = 0) {
    const t = this.ctx.currentTime + delay;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const filter = this.filter(type, from, q);
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + seconds);
    this.play(source, filter, level, seconds, t);
  }

  private thump(from: number, to: number, level: number, seconds: number) {
    const t = this.ctx.currentTime;
    const source = this.ctx.createOscillator();
    source.frequency.setValueAtTime(from, t);
    source.frequency.exponentialRampToValueAtTime(to, t + seconds * 0.7);
    this.play(source, null, level, seconds, t);
  }

  private play(source: AudioScheduledSourceNode, filter: BiquadFilterNode | null, level: number, seconds: number, t: number) {
    const envelope = this.gain(0, this.direct);
    envelope.gain.setValueAtTime(0.0001, t);
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), t + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    if (filter) source.connect(filter).connect(envelope);
    else source.connect(envelope);
    source.onended = () => envelope.disconnect();
    source.start(t);
    source.stop(t + seconds + 0.02);
  }

  /** Tyres spinning up, and the weight coming down. `strength` and `speed` are 0..1. */
  touchdown(strength: number, speed: number, heavy: boolean) {
    const chirp = (0.15 + 0.4 * strength) * speed;
    if (chirp > 0.02) {
      const pitch = heavy ? 1100 : 1700;
      this.burst('bandpass', pitch, pitch * 0.7, 4, chirp * 1.6, 0.2);
      this.burst('bandpass', pitch * 1.12, pitch * 0.75, 4, chirp * 1.2, 0.18, 0.05);
    }
    const weight = 0.1 + 0.9 * strength;
    this.thump(heavy ? 70 : 105, heavy ? 34 : 50, weight, heavy ? 0.45 : 0.25);
    this.burst('lowpass', 420, 120, 0.7, weight * 0.9, heavy ? 0.4 : 0.22);
  }

  crash() {
    this.thump(80, 28, 0.9, 0.9);
    this.burst('lowpass', 2600, 90, 0.6, 1, 1.8);
    this.burst('bandpass', 3200, 1400, 2, 0.4, 0.5, 0.04);
    this.burst('bandpass', 2300, 900, 3, 0.25, 0.6, 0.25);
  }
}
