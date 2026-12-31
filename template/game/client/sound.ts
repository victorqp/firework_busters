import type { Effect } from "./fireworks.ts";

/** Notes in half steps from A4. */
const pitch = (n: number) => 440 * 2 ** (n / 12);
/** Four bars of A minor, F, C, G: friendly, a little sneaky. Roots for the bass and chords for the pads and plucks. */
const CHORDS = [[-24, [-12, -9, -5, 0]], [-28, [-16, -12, -9, -4]], [-21, [-9, -5, -2, 3]], [-26, [-14, -10, -7, -2]]] as [number, number[]][];
const TUNE = [7, null, 3, null, 0, null, 3, 5, 3, null, 0, null, -4, null, 0, null, 7, null, 10, null, 7, null, 3, null, 5, null, 2, null, -2, null, 2, 3] as (number | null)[];

/** Music and effects. Everything is synthesised, so there is nothing to download and nobody's rights to clear. */
export class Sound {
  private ctx: BaseAudioContext | null = null;
  private out!: GainNode;
  private hall!: ConvolverNode;
  private tune!: GainNode;
  private noise!: AudioBuffer;
  private level = 0.75;
  private musical = true;
  private beat = 0;
  private next = 0;
  private timer = 0;
  /** 0 is a quiet stroll, 1 a chase; the music follows slowly. */
  private heat = 0;
  private wanted = 0;
  private lowered = 0;

  mute(off: boolean) {
    this.level = off ? 0 : 0.75;
    if (this.ctx) this.out.gain.setTargetAtTime(this.level, this.ctx.currentTime, 0.05);
  }
  music(on: boolean) { this.musical = on; if (this.ctx) this.tune.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.3); }
  chase(on: boolean) { this.wanted = on ? 1 : 0; }

  /** Browsers only allow sound after a click or tap; call this from one. */
  unlock() {
    if (this.ctx) { if (this.ctx.state === "suspended") void (this.ctx as AudioContext).resume(); return; }
    if (typeof AudioContext === "undefined") return;
    const c = new AudioContext();
    this.build(c);
    this.timer = window.setInterval(() => { if (!document.hidden) this.play(c.currentTime + 0.35); }, 120);
    document.addEventListener("visibilitychange", () => { void (document.hidden ? c.suspend() : c.resume()); });
  }

  /** Set up everything on a context; also used to listen to it without loudspeakers. */
  build(c: BaseAudioContext) {
    this.ctx = c;
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -14; limiter.ratio.value = 7; limiter.attack.value = 0.003; limiter.release.value = 0.22;
    this.out = c.createGain(); this.out.gain.value = this.level;
    this.out.connect(limiter).connect(c.destination);
    const make = (seconds: number, fill: (t: number, k: number) => number, channels = 1) => {
      const b = c.createBuffer(channels, Math.ceil(c.sampleRate * seconds), c.sampleRate);
      for (let k = 0; k < channels; k++) { const d = b.getChannelData(k); for (let i = 0; i < d.length; i++) d[i] = fill(i / c.sampleRate, k); }
      return b;
    };
    this.noise = make(3, () => Math.random() * 2 - 1);
    // Echo of a street between houses: a few hard slaps from the fronts, then a long soft tail.
    const slaps = [0.061, 0.097, 0.143, 0.21, 0.29];
    this.hall = c.createConvolver();
    this.hall.buffer = make(3.2, (t, k) => (slaps.some((s) => Math.abs(t - s * (1 + k * 0.06)) < 0.0015) ? 0.9 * Math.exp(-t * 3) : 0) + (Math.random() * 2 - 1) * Math.exp(-t * 2.1) * 0.35, 2);
    const wet = c.createGain(); wet.gain.value = 0.5;
    this.hall.connect(wet).connect(this.out);
    this.tune = c.createGain(); this.tune.gain.value = this.musical ? 0.5 : 0;
    this.tune.connect(this.out);
    this.next = c.currentTime + 0.1;
  }

  private to(pan: number, echo: number): AudioNode {
    const c = this.ctx!, p = c.createStereoPanner();
    p.pan.value = Math.max(-0.9, Math.min(0.9, pan));
    p.connect(this.out);
    if (echo) { const g = c.createGain(); g.gain.value = echo; p.connect(g).connect(this.hall); }
    return p;
  }
  private hiss(at: number, length: number, volume: number, type: BiquadFilterType, from: number, to: number, into: AudioNode = this.out, attack = 0.002, q = 0.7) {
    const c = this.ctx!, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = this.noise; src.loop = true;
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(from, at);
    f.frequency.exponentialRampToValueAtTime(to, at + length);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + length);
    src.connect(f).connect(g).connect(into);
    src.start(at, Math.random() * 2);
    src.stop(at + length + 0.02);
  }
  private tone(at: number, length: number, volume: number, from: number, to: number, type: OscillatorType = "sine", into: AudioNode = this.out, attack = 0.012) {
    const c = this.ctx!, o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, at);
    if (to !== from) o.frequency.exponentialRampToValueAtTime(to, at + length);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + length);
    o.connect(g).connect(into);
    o.start(at);
    o.stop(at + length + 0.02);
  }

  /** Write the music up to a moment that is just ahead. */
  play(until: number) {
    if (!this.ctx) return;
    // After a pause, go on from now instead of catching up.
    if (this.next < this.ctx.currentTime - 0.2) this.next = this.ctx.currentTime + 0.05;
    while (this.next < until) {
      this.heat += (this.wanted - this.heat) * 0.12;
      const hot = this.heat, step = this.beat % 64, [root, chord] = CHORDS[Math.floor(step / 16)], s = step % 16, at = this.next, m = this.tune, long = 60 / (92 + hot * 40) / 4;
      if (this.musical && this.level) {
        if (s === 0) for (const n of chord) for (const d of [-4, 4]) this.tone(at, long * 17, 0.028, pitch(n) * 2 ** (d / 1200), pitch(n) * 2 ** (d / 1200), "triangle", m, long * 4);
        // Tiptoeing bass, driving on every eighth in a chase.
        if ([0, 6, 10].includes(s) || (hot > 0.5 && s % 2 === 0)) { const n = root + (s === 10 ? 7 : s === 6 ? 12 : 0); this.tone(at, long * 2.4, 0.2, pitch(n), pitch(n), "triangle", m, 0.008); this.tone(at, long * 1.3, 0.05, pitch(n + 12), pitch(n + 12), "square", m, 0.006); }
        // Plucks, and a tune in every other round.
        if (s % 4 === 2) { const n = chord[(this.beat >> 2) % 4] + 12; this.tone(at, 0.35, 0.05, pitch(n), pitch(n), "triangle", m, 0.004); }
        const t = this.beat % 128 >= 64 ? TUNE[(this.beat >> 1) % 32] : null;
        if (t !== null && s % 2 === 0) { this.tone(at, 0.9, 0.055, pitch(t), pitch(t), "sine", m, 0.006); this.tone(at, 0.4, 0.016, pitch(t) * 3, pitch(t) * 3, "sine", m, 0.003); }
        // Sleigh bells on the off beat, brushes, and drums when it gets hot.
        if (s % 4 === 2) this.hiss(at, 0.09, 0.05, "highpass", 7500, 9000, m);
        if (s % 2 === 0) this.hiss(at, 0.03, 0.016 + hot * 0.02, "highpass", 5000, 6000, m);
        if (hot > 0.35) { if (s % 8 === 0) this.tone(at, 0.2, 0.32 * hot, 130, 42, "sine", m, 0.003); if (s % 8 === 4) this.hiss(at, 0.13, 0.13 * hot, "bandpass", 1800, 1100, m); }
      }
      this.next += long;
      this.beat++;
    }
  }
  /** Step back for something louder. */
  private duck(seconds: number) {
    if (!this.ctx || !this.musical) return;
    const at = this.ctx.currentTime, g = this.tune.gain;
    this.lowered = Math.max(this.lowered, at + seconds);
    g.cancelScheduledValues(at); g.setTargetAtTime(0.12, at, 0.08); g.setTargetAtTime(0.5, this.lowered, 0.7);
  }

  /** A foot on the pavement; harder when running. */
  step(run: boolean) { if (this.ctx) { const at = this.ctx.currentTime; this.hiss(at, run ? 0.07 : 0.05, run ? 0.075 : 0.03, "bandpass", run ? 900 : 700, 260, this.out, 0.003, 0.9); this.tone(at, 0.06, run ? 0.07 : 0.025, 95, 55); } }

  /** Lift-off: a thud, then a shell that hisses and often screams on its way up. */
  whistle(metres = 60, pan = 0) {
    if (!this.ctx) return;
    const at = this.ctx.currentTime + Math.min(1.2, metres / 340), v = near(metres), to = this.to(pan, 0.35);
    this.duck(3.5);
    this.tone(at, 0.22, 0.5 * v, 110, 45, "sine", to, 0.003);
    this.hiss(at, 0.12, 0.5 * v, "lowpass", 1400, 200, to);
    this.hiss(at + 0.03, 1.1, 0.13 * v, "bandpass", 900, 2600, to, 0.15, 1.4);
    if (Math.random() < 0.6) {
      // The pitch wavers, which a plain tone does not.
      const c = this.ctx, o = c.createOscillator(), wob = c.createOscillator(), depth = c.createGain(), g = c.createGain(), from = 1300 + Math.random() * 500;
      o.type = "sawtooth"; o.frequency.setValueAtTime(from, at); o.frequency.exponentialRampToValueAtTime(from * 1.9, at + 0.75); o.frequency.exponentialRampToValueAtTime(from * 1.5, at + 1.15);
      wob.frequency.value = 23 + Math.random() * 12; depth.gain.value = 55; wob.connect(depth).connect(o.frequency);
      const soft = c.createBiquadFilter(); soft.type = "bandpass"; soft.frequency.value = 2300; soft.Q.value = 1.2;
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.055 * v, at + 0.2); g.gain.exponentialRampToValueAtTime(0.0001, at + 1.15);
      o.connect(soft).connect(g).connect(to); o.start(at); wob.start(at); o.stop(at + 1.2); wob.stop(at + 1.2);
    }
  }

  /**
   * The burst. A shock front with a sharp crack, a punch in the stomach, air rushing back and rumble between the
   * houses. Far away the crack is lost and it comes later than the light.
   */
  boom(metres: number, pan = 0, effect: Effect | "" = "", big = 1) {
    if (!this.ctx) return;
    const at = this.ctx.currentTime + Math.min(1.2, metres / 340), v = near(metres) * (0.8 + big * 0.25), dull = Math.min(1, metres / 500), to = this.to(pan, 0.9), k = 0.9 + Math.random() * 0.25;
    this.duck(3.5);
    this.hiss(at, 0.045, 1.1 * v * (1 - dull * 0.8), "highpass", 1500, 700, to, 0.0008);
    this.hiss(at, 0.32, 1.25 * v, "lowpass", 5200 - 4300 * dull, 160, to, 0.0015);
    this.tone(at, 0.55, 1.15 * v, 128 * k, 34, "sine", to, 0.002);
    this.tone(at, 0.2, 0.5 * v, 240 * k, 60, "triangle", to, 0.0015);
    this.hiss(at + 0.05, 1.9, 0.34 * v, "lowpass", 420, 65, to, 0.07);
    // Echo from the far side of the neighbourhood.
    const far = at + 0.42 + Math.random() * 0.25;
    this.hiss(far, 0.7, 0.2 * v, "lowpass", 700, 90, this.to(-pan * 0.8, 0.5), 0.02);
    this.tone(far, 0.5, 0.18 * v, 80, 36, "sine", to, 0.02);
    if (effect === "crackle") this.crackle(at + 0.35, 1.9, 90, v, pan);
    else if (effect === "willow" || effect === "palm" || effect === "comet") this.hiss(at + 0.25, 2.6, 0.09 * v, "highpass", 5200, 3000, to, 0.5);
    else if (Math.random() < 0.45) this.crackle(at + 0.5, 1.1, 26, v * 0.7, pan);
  }
  /** Hundreds of tiny shells, thinning out. */
  private crackle(at: number, seconds: number, count: number, v: number, pan: number) {
    const spots = [-0.35, 0, 0.35].map((d) => this.to(pan + d, 0.35));
    for (let i = 0; i < count; i++) {
      const t = at + (Math.random() ** 1.5) * seconds, loud = (0.1 + Math.random() * 0.3) * v;
      this.hiss(t, 0.012 + Math.random() * 0.03, loud, "bandpass", 2600 + Math.random() * 4200, 1700, spots[i % 3], 0.0006, 0.8);
    }
  }

  /** Rushing air for the dive from the map. */
  whoosh(seconds: number) {
    if (!this.ctx) return;
    const at = this.ctx.currentTime;
    this.hiss(at, seconds, 0.22, "bandpass", 300, 2600, this.out, 0.3);
    this.hiss(at + seconds * 0.8, 0.5, 0.25, "lowpass", 900, 80);
  }
  coin() { if (this.ctx) { const t = this.ctx.currentTime, to = this.to(0, 0.2); this.duck(0.8); [[0, 988], [0.08, 1319], [0.16, 1976]].forEach(([d, f]) => { this.tone(t + d, 0.5, 0.11, f, f, "triangle", to, 0.003); this.tone(t + d, 0.25, 0.03, f * 2.76, f * 2.76, "sine", to, 0.002); }); } }
  fanfare() { if (this.ctx) { this.duck(1.6); const to = this.to(0, 0.35); [[523, 0], [659, 0.12], [784, 0.24], [1047, 0.36]].forEach(([f, d], i) => { for (const [k, v] of [[1, 0.1], [1.005, 0.07], [2, 0.025]]) this.tone(this.ctx!.currentTime + d, i === 3 ? 0.9 : 0.18, v, f * k, f * k, "sawtooth", to, 0.01); }); } }
  /** A police whistle: a chase begins. */
  alarm() {
    if (!this.ctx) return;
    this.duck(1);
    const to = this.to(0, 0.45);
    for (const [d, long] of [[0, 0.16], [0.24, 0.42]]) for (let t = 0; t < long; t += 0.034) { const at = this.ctx.currentTime + d + t; this.tone(at, 0.04, 0.1, 2350, 2050, "square", to, 0.004); this.hiss(at, 0.03, 0.04, "bandpass", 2400, 2200, to, 0.003, 3); }
  }
  busted() { if (this.ctx) { this.duck(1.4); const to = this.to(0, 0.3); [392, 330, 262, 196].forEach((f, i) => { this.tone(this.ctx!.currentTime + i * 0.2, i === 3 ? 0.8 : 0.3, 0.11, f, f * 0.95, "sawtooth", to); this.tone(this.ctx!.currentTime + i * 0.2, 0.3, 0.14, f / 2, f / 2 * 0.95, "triangle", to); }); } }

  /** Church bells for the celebration. */
  bells() {
    if (!this.ctx) return;
    const to = this.to(0, 0.7);
    [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => {
      const at = this.ctx!.currentTime + 0.15 + i * 0.17;
      for (const [k, v, long] of [[0.5, 0.05, 2.2], [1, 0.09, 1.9], [1.19, 0.035, 1.3], [1.5, 0.03, 1.1], [2, 0.045, 1], [2.76, 0.02, 0.6]]) this.tone(at, long, v, f * k, f * k, "sine", to, 0.003);
    });
  }
}
/** Loud close by, never silent far off. */
const near = (metres: number) => Math.max(0.24, 1 / (1 + metres / 170));
