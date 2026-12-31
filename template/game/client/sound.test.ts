import assert from "node:assert/strict";
import { test } from "node:test";

/** A stand-in for the browser's audio that is as strict as the real one, and counts what is going on. */
class Param {
  value = 0; private ok(v: number, t: number) { assert.ok(Number.isFinite(v) && Number.isFinite(t) && t >= 0, `value ${v} at ${t}`); }
  setValueAtTime(v: number, t: number) { this.ok(v, t); this.value = v; return this; }
  setTargetAtTime(v: number, t: number, k: number) { this.ok(v, t); assert.ok(k >= 0); return this; }
  exponentialRampToValueAtTime(v: number, t: number) { this.ok(v, t); assert.ok(v > 0, "an exponential ramp cannot reach zero"); assert.ok(this.value !== 0, "or start from it"); this.value = v; return this; }
  cancelScheduledValues(t: number) { this.ok(0, t); return this; }
}
const voices: { from: number; to: number }[] = [];
class Node { gain = new Param(); frequency = new Param(); Q = new Param(); pan = new Param(); threshold = new Param(); ratio = new Param(); attack = new Param(); release = new Param(); type = ""; buffer: unknown; loop = false; private at = -1;
  connect<T>(to: T) { assert.ok(to, "connected to nothing"); return to; }
  start(t: number) { assert.ok(Number.isFinite(t) && t >= 0); this.at = t; }
  stop(t: number) { assert.ok(this.at >= 0 && t > this.at, "stopped before it began"); voices.push({ from: this.at, to: t }); } }
class Context { currentTime = 1; sampleRate = 8000; destination = new Node(); state = "running";
  createBuffer(channels: number, length: number) { const data = Array.from({ length: channels }, () => new Float32Array(length)); return { getChannelData: (k: number) => data[k] }; }
  createGain() { return new Node(); } createOscillator() { return new Node(); } createBiquadFilter() { return new Node(); } createBufferSource() { return new Node(); } createConvolver() { return new Node(); } createStereoPanner() { return new Node(); } createDynamicsCompressor() { return new Node(); } }

const { Sound } = await import("./sound.ts");
const setup = () => { const s = new Sound(); s.build(new Context() as unknown as BaseAudioContext); voices.length = 0; return s; };
/** The most that sound at the same time. */
const busiest = () => Math.max(0, ...voices.map((v) => voices.filter((o) => o.from <= v.from && o.to > v.from).length));

test("every effect plays without an error, near and far", () => {
  for (let i = 0; i < 30; i++) {
    const s = setup();
    for (const far of [0, 60, 450, 5000]) { s.whistle(far, -1); for (const e of ["", "peony", "crackle", "willow", "comet"] as const) s.boom(far, 1, e, 1.25); }
    s.coin(); s.fanfare(); s.alarm(); s.busted(); s.bells(); s.whoosh(2); s.step(true); s.step(false);
    assert.ok(voices.length > 100);
  }
});
test("the music goes on, gets denser in a chase and can be turned off", () => {
  const calm = setup(); calm.play(21); const quiet = voices.length;
  const hot = setup(); hot.chase(true); hot.play(21);
  assert.ok(quiet > 60 && voices.length > quiet * 1.4, `${quiet} and ${voices.length} notes`);
  assert.ok(busiest() < 40);
  const off = setup(); off.music(false); off.play(21);
  assert.equal(voices.length, 0);
});
test("a large firework does not ask too much of a phone", () => {
  const s = setup();
  for (let i = 0; i < 4; i++) s.boom(80, 0, "crackle", 1);
  assert.ok(busiest() < 130, `${busiest()} sounds at once`);
});
