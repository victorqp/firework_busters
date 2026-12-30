/** All sounds are synthesised, so there is nothing to download. */
export class Sound {
  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private noise!: AudioBuffer;
  private level = 0.7;

  mute(off: boolean) {
    this.level = off ? 0 : 0.7;
    if (this.ctx) this.out.gain.value = this.level;
  }

  /** Browsers only allow sound after a click or tap; call this from one. */
  unlock() {
    if (this.ctx) return void this.ctx.resume();
    if (typeof AudioContext === "undefined") return;
    this.ctx = new AudioContext();
    const limiter = this.ctx.createDynamicsCompressor();
    this.out = this.ctx.createGain();
    this.out.gain.value = this.level;
    this.out.connect(limiter).connect(this.ctx.destination);
    this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  private hiss(at: number, length: number, volume: number, type: BiquadFilterType, from: number, to: number) {
    const c = this.ctx!, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = this.noise;
    f.type = type;
    f.frequency.setValueAtTime(from, at);
    f.frequency.exponentialRampToValueAtTime(to, at + length);
    g.gain.setValueAtTime(volume, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + length);
    src.connect(f).connect(g).connect(this.out);
    src.start(at, Math.random());
    src.stop(at + length);
  }

  private tone(at: number, length: number, volume: number, from: number, to: number, type: OscillatorType = "sine") {
    const c = this.ctx!, o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, at);
    o.frequency.exponentialRampToValueAtTime(to, at + length);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(volume, at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, at + length);
    o.connect(g).connect(this.out);
    o.start(at);
    o.stop(at + length);
  }

  whistle(volume = 1) {
    if (this.ctx) this.tone(this.ctx.currentTime, 1.1, 0.05 * volume, 700, 2300);
  }

  /** Rushing air for the dive from the map. */
  whoosh(seconds: number) {
    if (!this.ctx) return;
    const at = this.ctx.currentTime;
    this.hiss(at, seconds, 0.22, "bandpass", 300, 2600);
    this.hiss(at + seconds * 0.8, 0.5, 0.25, "lowpass", 900, 80);
  }

  /** A burst: far away it is quieter and duller, but never silent. */
  boom(metres: number) {
    if (!this.ctx) return;
    const at = this.ctx.currentTime + Math.min(0.6, metres / 340), v = Math.max(0.22, 1 / (1 + metres / 160));
    this.tone(at, 0.7, 0.9 * v, 120, 32);
    this.hiss(at, 0.9, 0.8 * v, "lowpass", 400 + 3000 * v, 90);
    for (let i = 0; i < 14; i++) this.hiss(at + 0.5 + Math.random() * 1.1, 0.05, 0.16 * v * Math.random(), "highpass", 2500, 5000);
  }

  coin() { if (this.ctx) { const t = this.ctx.currentTime; this.tone(t, 0.12, 0.12, 988, 988, "square"); this.tone(t + 0.09, 0.4, 0.12, 1319, 1319, "square"); } }
  fanfare() { if (this.ctx) [523, 523, 523, 784].forEach((f, i) => this.tone(this.ctx!.currentTime + i * 0.13, i === 3 ? 0.7 : 0.14, 0.12, f, f, "triangle")); }
  /** Two quick rising calls: a chase begins. */
  alarm() { if (this.ctx) [0, 0.26].forEach((d) => this.tone(this.ctx!.currentTime + d, 0.2, 0.14, 520, 1040, "square")); }
  busted() { if (this.ctx) [392, 330, 262].forEach((f, i) => this.tone(this.ctx!.currentTime + i * 0.2, 0.32, 0.13, f, f * 0.94, "sawtooth")); }

  /** Short run of bells for the celebration. */
  bells() {
    if (!this.ctx) return;
    [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => {
      const at = this.ctx!.currentTime + 0.15 + i * 0.14;
      this.tone(at, 1.3, 0.11, f, f);
      this.tone(at, 0.7, 0.04, f * 2.76, f * 2.76);
    });
  }
}
