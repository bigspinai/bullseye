// Everything you hear, made in code. The door is on the left and the window on the right, placed with the
// browser's HRTF panner, so with headphones each has a direction. Every step either visitor takes has a sound.
//
// Nothing gets past the ceiling at the end of the chain: the curve cannot produce a sample above 0.482,
// which is -6.3 dBFS, whatever is fed into it.
import { gaussian, seededRandom } from '../_demo-app/shared/filters';
import type { Told } from './night';
import { AT_THE_EDGE, DAWN_AT, LAMP_AT, NEAREST, NIGHT_S, type Level } from './tuning';
import type { Side } from './zones';

export const CEILING = 0.5 * Math.tanh(2);
type Make = (random: () => number, rate: number) => Float32Array;

const seconds = (s: number, rate: number) => new Float32Array(Math.ceil(s * rate));
/** Add a struck, ringing sound: partials that die away. */
function ring(out: Float32Array, rate: number, at: number, partials: readonly (readonly [hz: number, gain: number, decayS: number])[], attackS = 0.0008) {
  const from = Math.floor(at * rate);
  for (const [hz, gain, decay] of partials) {
    const n = Math.min(out.length - from, Math.ceil(decay * 7 * rate));
    for (let i = Math.max(0, -from); i < n; i++) {
      const t = i / rate;
      out[from + i]! += gain * Math.min(1, t / attackS) * Math.exp(-t / decay) * Math.sin(2 * Math.PI * hz * t);
    }
  }
}
function normalise(out: Float32Array, peak: number): Float32Array {
  let top = 0;
  for (const v of out) top = Math.max(top, Math.abs(v));
  if (top > 0) for (let i = 0; i < out.length; i++) out[i]! *= peak / top;
  // No clicks at the ends.
  const n = Math.min(400, out.length >> 1);
  for (let i = 0; i < n; i++) out[out.length - 1 - i]! *= i / n;
  return out;
}

/** Set a sound by how loud its loudest tenth of a second is, so a creak and a tap at the same gain match. */
function even(out: Float32Array, rate: number, level = 0.13): Float32Array {
  const n = Math.floor(rate / 10);
  let loudest = 0;
  for (let from = 0; from < out.length; from += n >> 1) {
    let sum = 0;
    for (let i = from; i < Math.min(out.length, from + n); i++) sum += out[i]! ** 2;
    loudest = Math.max(loudest, Math.sqrt(sum / n));
  }
  let top = 0;
  for (const v of out) top = Math.max(top, Math.abs(v));
  return normalise(out, Math.min(1, (top * level) / (loudest || 1)));
}

/** The ring closing: a low, soft bell. The one kind sound of the night, so you know it worked. */
const release: Make = (_random, rate) => {
  const out = seconds(1.6, rate);
  ring(out, rate, 0, [[196, 0.6, 0.42], [294, 0.4, 0.34], [392, 0.22, 0.24], [587, 0.07, 0.14]], 0.012);
  return even(out, rate);
};

/** A floorboard: weight slipping in small jerks, each one setting the wood ringing. */
const creak: Make = (random, rate) => {
  const length = 0.45 + random() * 0.6;
  const out = seconds(length + 0.35, rate);
  const wood = [250 + random() * 90, 540 + random() * 160, 980 + random() * 260, 1650 + random() * 300];
  const rising = random() < 0.6;
  let t = 0.02;
  while (t < length) {
    const k = t / length;
    const swell = Math.sin(Math.PI * Math.min(1, k * 1.05)) ** 0.7;
    ring(out, rate, t, [[wood[0]!, 0.5 * swell, 0.02], [wood[1]!, 0.8 * swell, 0.014], [wood[2]!, 0.55 * swell, 0.008], [wood[3]!, 0.25 * swell, 0.005]]);
    t += (1 / (34 + (rising ? k : 1 - k) * 78)) * (0.8 + random() * 0.4);
  }
  ring(out, rate, 0.01, [[72, 1.6, 0.09], [118, 0.8, 0.05]], 0.006);
  return even(out, rate);
};

/** Fingernails on glass: two to four, uneven. */
const taps: Make = (random, rate) => {
  const n = 2 + Math.floor(random() * 3);
  const out = seconds(n * 0.17 + 0.4, rate);
  let t = 0.01;
  for (let i = 0; i < n; i++) {
    const g = 0.6 + random() * 0.4;
    const f = 0.94 + random() * 0.12;
    ring(out, rate, t, [[2150 * f, g, 0.016], [3420 * f, g * 0.7, 0.011], [5300 * f, g * 0.45, 0.006], [410, g * 0.6, 0.02], [176, g * 0.7, 0.045]], 0.0003);
    t += 0.085 + random() * 0.11;
  }
  return even(out, rate);
};

/** Five fingers arriving on a wooden frame, one after another. */
const fingers: Make = (random, rate) => {
  const out = seconds(1.3, rate);
  for (let i = 0; i < 5; i++) {
    const at = 0.05 + i * 0.12 + random() * 0.03;
    ring(out, rate, at, [[330 + i * 24, 0.8, 0.03], [760 + random() * 120, 0.6, 0.016], [1900, 0.3, 0.006], [105, 0.9, 0.05]], 0.0005);
  }
  let low = 0;
  for (let i = Math.floor(0.62 * rate); i < 1.15 * rate; i++) {
    const k = (i / rate - 0.62) / 0.53;
    low += 0.22 * (gaussian(random) - low);
    out[i]! += low * 0.5 * Math.sin(Math.PI * k) * (0.5 + 0.5 * Math.sin(2 * Math.PI * 41 * (i / rate)));
  }
  return even(out, rate);
};

/** Two palms landing on a pane, then wet skin dragging down it. */
const palms: Make = (random, rate) => {
  const out = seconds(1.6, rate);
  for (const at of [0.03, 0.24]) ring(out, rate, at, [[92, 1.3, 0.08], [205, 0.9, 0.05], [1240, 0.2, 0.02], [2600, 0.12, 0.012]], 0.002);
  let phase = 0;
  for (let i = Math.floor(0.5 * rate); i < 1.35 * rate; i++) {
    const t = i / rate - 0.5;
    const hz = 620 + 340 * Math.sin(t * 5.1) + 60 * Math.sin(t * 47);
    phase += (2 * Math.PI * hz) / rate;
    out[i]! += 0.28 * Math.sin(Math.PI * Math.min(1, t / 0.85)) * (0.4 + 0.6 * Math.max(0, Math.sin(t * 58))) * (Math.sin(phase) + 0.4 * Math.sin(phase * 2.01));
  }
  return even(out, rate);
};

/** A long breath out, low and close to the wood. */
const breath: Make = (random, rate) => {
  const out = seconds(1.5, rate);
  let a = 0, b = 0;
  for (let i = 0; i < out.length; i++) {
    const k = i / out.length;
    const cut = 0.05 + 0.09 * Math.sin(Math.PI * k);
    a += cut * (gaussian(random) - a);
    b += cut * (a - b);
    out[i] = b * Math.sin(Math.PI * k) ** 1.4 * (0.82 + 0.18 * Math.sin((2 * Math.PI * 23 * i) / rate));
  }
  return even(out, rate);
};

/** A nail drawn along the pane. */
const scratch: Make = (random, rate) => {
  const out = seconds(0.9, rate);
  let last = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    const n = gaussian(random);
    const high = n - last;
    last = n;
    out[i] = high * 0.2 * Math.sin(Math.PI * Math.min(1, t / 0.9)) * (0.3 + 0.7 * Math.max(0, Math.sin(2 * Math.PI * (19 + 9 * t) * t)));
    out[i]! += 0.18 * Math.sin(2 * Math.PI * (2700 + 500 * Math.sin(t * 9)) * t) * Math.sin(Math.PI * Math.min(1, t / 0.9)) * Math.max(0, Math.sin(2 * Math.PI * 24 * t));
  }
  return even(out, rate);
};

const heart: Make = (_random, rate) => {
  const out = seconds(0.5, rate);
  for (const [at, g] of [[0, 1], [0.2, 0.7]] as const) {
    const from = Math.floor(at * rate);
    let phase = 0;
    for (let i = 0; i < 0.26 * rate; i++) {
      const t = i / rate;
      phase += (2 * Math.PI * (42 + 46 * Math.exp(-t / 0.03))) / rate;
      const env = Math.min(1, t / 0.006) * Math.exp(-t / 0.06);
      // The second partial is what small laptop speakers can actually play.
      out[from + i]! += g * env * (Math.sin(phase) + 0.45 * Math.sin(phase * 2.02) + 0.2 * Math.sin(phase * 3.1));
    }
  }
  return normalise(out, 1);
};

/** One bird's phrase: a few quick swoops. */
const bird: Make = (random, rate) => {
  const n = 2 + Math.floor(random() * 5);
  const out = seconds(n * 0.16 + 0.3, rate);
  const base = 2300 + random() * 1700;
  for (let k = 0; k < n; k++) {
    const from = Math.floor((k * (0.1 + random() * 0.05)) * rate);
    const length = 0.05 + random() * 0.08;
    const up = random() < 0.5 ? 1 : -1;
    let phase = 0;
    for (let i = 0; i < length * rate && from + i < out.length; i++) {
      const u = i / (length * rate);
      phase += (2 * Math.PI * (base + up * 900 * (u - 0.5) + 130 * Math.sin(u * 44))) / rate;
      out[from + i]! += Math.sin(Math.PI * u) ** 1.5 * Math.sin(phase);
    }
  }
  return normalise(out, 1);
};

const rainNoise: Make = (random, rate) => {
  const out = seconds(5, rate);
  let low = 0, high = 0;
  for (let i = 0; i < out.length; i++) {
    const n = gaussian(random);
    low += 0.38 * (n - low);
    high += 0.045 * (low - high);
    out[i] = low - high;
  }
  return loopable(normalise(out, 1), rate);
};
const patter: Make = (random, rate) => {
  const out = seconds(6, rate);
  for (let i = 0; i < 230; i++) {
    const g = 0.15 + random() ** 3;
    ring(out, rate, random() * 5.9, [[900 + random() * 2600, g * 0.5, 0.004], [260 + random() * 200, g * 0.4, 0.01]], 0.0004);
  }
  return loopable(normalise(out, 1), rate);
};
const rumble: Make = (random, rate) => {
  const out = seconds(6, rate);
  let a = 0, b = 0;
  for (let i = 0; i < out.length; i++) {
    a += 0.012 * (gaussian(random) - a);
    b += 0.02 * (a - b);
    out[i] = b;
  }
  return loopable(normalise(out, 1), rate);
};
/** Cross-fade the end into the beginning so a loop has no seam. */
function loopable(out: Float32Array, rate: number): Float32Array {
  const n = Math.floor(0.4 * rate);
  const body = out.slice(0, out.length - n);
  for (let i = 0; i < n; i++) {
    const k = i / n;
    body[i] = body[i]! * Math.sqrt(k) + out[body.length + i]! * Math.sqrt(1 - k);
  }
  return body;
}

export interface Mood { t: number; threat: number; paused: boolean; phase: 'title' | 'night' | 'lost' | 'survived' | 'replay' }

export class Sound {
  private readonly bus: GainNode;
  /** Everything except the ending's own sounds, so a lost night can fall silent at once. */
  private readonly scene: GainNode;
  private readonly out: Record<Side, AudioNode>;
  private readonly level: (name: 'rain' | 'patter' | 'room' | 'hum' | 'low' | 'mid' | 'high' | 'warm') => AudioParam;
  private readonly bank = new Map<string, AudioBuffer[]>();
  private readonly random = seededRandom(99);
  private nextHeart = 0;
  private nextBird = 0;
  private running: AudioScheduledSourceNode[] = [];
  private readonly gentle: boolean;
  beats = 0;

  constructor(readonly ctx: BaseAudioContext, readonly intensity: Level) {
    this.gentle = intensity === 'gentle';
    const ceiling = ctx.createWaveShaper();
    const curve = new Float32Array(4097);
    for (let i = 0; i < curve.length; i++) curve[i] = 0.5 * Math.tanh(((i - 2048) / 2048) * 2);
    ceiling.curve = curve;
    const press = ctx.createDynamicsCompressor();
    press.threshold.value = -20;
    press.ratio.value = 5;
    press.attack.value = 0.004;
    press.release.value = 0.2;
    // The browser's compressor adds make-up gain of its own; this takes it back off.
    const trim = ctx.createGain();
    trim.gain.value = 0.62;
    this.bus = ctx.createGain();
    this.bus.connect(press).connect(trim).connect(ceiling).connect(ctx.destination);
    this.scene = ctx.createGain();
    this.scene.connect(this.bus);

    const place = (x: number, y: number, z: number) => {
      const p = ctx.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'linear';
      p.rolloffFactor = 0;
      p.positionX.value = x;
      p.positionY.value = y;
      p.positionZ.value = z;
      return p;
    };
    const door = place(-2.4, 0, -1.3);
    const window = place(2.4, 0.3, -1.2);
    door.connect(this.scene);
    window.connect(this.scene);
    // The corridor answers back a little.
    const hall = ctx.createConvolver();
    const impulse = ctx.createBuffer(2, Math.floor(1.1 * ctx.sampleRate), ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const data = impulse.getChannelData(c);
      let low = 0;
      for (let i = 0; i < data.length; i++) {
        low += 0.2 * (gaussian(this.random) - low);
        data[i] = low * Math.exp(-i / (0.22 * ctx.sampleRate)) * 0.09;
      }
    }
    hall.normalize = false;
    hall.buffer = impulse;
    const doorIn = ctx.createGain();
    doorIn.connect(door);
    doorIn.connect(hall).connect(door);
    this.out = { door: doorIn, window };

    for (const [name, make, n] of [
      ['creak', creak, 6], ['taps', taps, 6], ['fingers', fingers, 1], ['palms', palms, 1], ['breath', breath, 2], ['scratch', scratch, 2],
      ['heart', heart, 1], ['release', release, 1], ['bird', bird, 7], ['rain', rainNoise, 1], ['patter', patter, 1], ['rumble', rumble, 1],
    ] as const) {
      this.bank.set(name, Array.from({ length: n }, () => {
        const data = make(this.random, ctx.sampleRate);
        const buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
        buffer.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
        return buffer;
      }));
    }

    const gains = new Map<string, GainNode>();
    const stem = (name: string, to: AudioNode, value = 0) => {
      const g = ctx.createGain();
      g.gain.value = value;
      g.connect(to);
      gains.set(name, g);
      return g;
    };
    const loop = (name: string, to: AudioNode, rate = 1) => {
      const source = ctx.createBufferSource();
      source.buffer = this.bank.get(name)![0]!;
      source.loop = true;
      source.playbackRate.value = rate;
      source.connect(to);
      source.start();
      this.running.push(source);
    };
    loop('rain', stem('rain', this.scene));
    loop('patter', stem('patter', window));
    loop('rumble', stem('room', this.scene));
    const tone = (hz: number, type: OscillatorType, to: AudioNode, gain: number, detune = 0) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = hz;
      o.detune.value = detune;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g).connect(to);
      o.start();
      this.running.push(o);
      return o;
    };
    const hum = stem('hum', this.scene);
    tone(100, 'sine', hum, 0.6);
    tone(200, 'sine', hum, 0.35);
    // The score, in layers that arrive with the threat: a fifth, then a cluster, then something bowed and high.
    const low = stem('low', this.scene);
    tone(55, 'sine', low, 0.5);
    tone(110, 'triangle', low, 0.22, 5);
    tone(82.4, 'sine', low, 0.4, -6);
    const midFilter = ctx.createBiquadFilter();
    midFilter.type = 'lowpass';
    midFilter.frequency.value = 520;
    midFilter.connect(stem('mid', this.scene));
    for (const [hz, d] of [[110, 3], [116.5, -7], [155.6, 4], [164.8, -4]] as const) tone(hz, 'sawtooth', midFilter, 0.16, d);
    const high = stem('high', this.scene);
    const shiver = tone(6.3, 'sine', ctx.createGain(), 0);
    const depth = ctx.createGain();
    depth.gain.value = 9;
    shiver.connect(depth);
    for (const hz of [1108, 1174, 1661]) depth.connect(tone(hz, 'sine', high, 0.22).detune);
    const warm = stem('warm', this.scene);
    for (const [hz, g] of [[110, 0.3], [220, 0.25], [277.2, 0.16], [329.6, 0.16], [440, 0.07]] as const) tone(hz, 'triangle', warm, g, 3);
    this.level = name => gains.get(name)!.gain;
  }

  private play(name: string, to: AudioNode, gain: number, when: number, options: { rate?: number; lowpass?: number } = {}): void {
    const list = this.bank.get(name)!;
    const source = this.ctx.createBufferSource();
    source.buffer = list[Math.floor(this.random() * list.length)]!;
    source.playbackRate.value = options.rate ?? 1;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    let node: AudioNode = source;
    if (options.lowpass) {
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = options.lowpass;
      node = node.connect(f);
    }
    node.connect(g).connect(to);
    source.start(when);
    source.onended = () => g.disconnect();
  }

  /** Something happened: make its sound, from its side, louder and clearer the nearer it is. */
  tell(e: Told, when = this.ctx.currentTime): void {
    const soft = this.gentle ? 0.55 : 1;
    const muffle = this.gentle ? { lowpass: 1400 } : {};
    if ('side' in e) {
      const to = this.out[e.side];
      // A tap is over in a moment and the panner takes the edge off it, so the window needs more to match a creak.
      const side = e.side === 'door' ? 0.75 : 3.2;
      const place = 'place' in e ? e.place : 0;
      const nearness = 0.2 + 0.8 * Math.min(1, place / AT_THE_EDGE);
      const far = { lowpass: this.gentle ? 1200 : 900 + 5200 * nearness };
      const rate = 0.92 + this.random() * 0.16;
      const door = e.side === 'door';
      switch (e.kind) {
        case 'advance': this.play(door ? 'creak' : 'taps', to, 0.95 * side * nearness * soft, when, { ...far, rate }); break;
        case 'stir': this.play(door ? 'creak' : 'taps', to, 0.3 * side * nearness * soft, when, { ...far, rate: rate * 1.12 }); break;
        case 'back': this.play(door ? 'creak' : 'taps', to, 0.25 * side * soft, when, { lowpass: 700, rate: rate * 0.86 }); break;
        case 'driven': this.play('release', to, 0.5 * soft, when); break;
        case 'arrive': this.play(door ? 'creak' : 'taps', to, 0.6 * side * soft, when, { lowpass: door ? 900 : 2600, rate: 0.85 }); break;
        case 'bold': this.play(door ? 'breath' : 'scratch', to, (door ? 1.1 : 0.5) * (0.45 + 0.55 * nearness) * soft, when, muffle); break;
        case 'signature': this.play(door ? 'fingers' : 'palms', to, 1.4 * soft, when + 0.05, muffle); break;
        case 'entered': this.enter(e.side, when); break;
      }
    } else if (e.kind === 'beat' && e.beat === 'lamp') this.play('taps', this.scene, 0.3, when, { lowpass: 2400, rate: 0.6 });
  }

  /** It is in: everything stops. A second of nothing, then one breath beside your ear. */
  private enter(side: Side, when: number): void {
    this.scene.gain.cancelScheduledValues(when);
    this.scene.gain.setTargetAtTime(0, when, 0.05);
    if (this.gentle) return;
    const ear = this.ctx.createPanner();
    ear.panningModel = 'HRTF';
    ear.rolloffFactor = 0;
    ear.positionX.value = side === 'door' ? -0.5 : 0.5;
    ear.positionZ.value = 0.12;
    ear.connect(this.bus);
    this.play('breath', ear, 1.3, when + 1.35, { rate: 0.8 });
    this.play('breath', ear, 0.9, when + 4.1, { rate: 0.72 });
  }

  /** Called every frame. Slow things only: levels, the heartbeat, the birds. */
  mood(m: Mood, now = this.ctx.currentTime): void {
    const soft = this.gentle ? 0.6 : 1;
    const on = m.phase === 'night' ? 1 : m.phase === 'title' ? 0.6 : 0;
    const morning = m.phase === 'survived' || (m.phase === 'replay' && m.t >= NIGHT_S);
    const dawn = m.t < DAWN_AT ? 0 : Math.min(1, (m.t - DAWN_AT) / (NIGHT_S - DAWN_AT));
    const threat = on ? m.threat : 0;
    const above = (from: number, to: number) => Math.min(1, Math.max(0, (threat - from) / (to - from)));
    const set = (name: Parameters<Sound['level']>[0], v: number, s = 0.4) => this.level(name).setTargetAtTime(v, now, s);
    const duck = m.paused ? 0.25 : 1;
    if (m.phase !== 'lost' && !(m.phase === 'replay' && !morning)) {
      set('rain', morning ? 0 : 0.055 * (1 - 0.8 * dawn) * duck, 0.8);
      set('patter', morning ? 0 : 0.09 * (1 - 0.9 * dawn) * duck, 0.8);
      set('room', (morning ? 0.04 : 0.17) * duck);
      set('hum', on && m.t < LAMP_AT + 0.3 ? 0.012 * duck : 0, 0.05);
      set('low', 0.17 * above(0.08, 0.6) * soft * (1 - 0.5 * dawn) * duck, 0.9);
      set('mid', 0.11 * above(0.38, 0.85) * soft * (1 - 0.6 * dawn) * duck, 0.7);
      set('high', this.gentle ? 0 : 0.02 * above(0.68, 1) * (1 - 0.7 * dawn) * duck, 0.5);
      set('warm', morning ? 0.075 : 0.05 * dawn * dawn, 1.5);
    }
    if (m.phase === 'night' && threat > 0.45 && !m.paused) {
      if (this.nextHeart < now) this.nextHeart = now + 0.05;
      while (this.nextHeart < now + 0.12) {
        this.play('heart', this.scene, (0.2 + 0.3 * above(0.45, 1)) * soft, this.nextHeart);
        this.beats++;
        this.nextHeart += 60 / (58 + 56 * above(0.45, 1));
      }
    }
    if ((dawn > 0.25 && m.phase === 'night') || morning) {
      if (this.nextBird < now) {
        const k = morning ? 1 : dawn;
        this.play('bird', this.random() < 0.75 ? this.out.window : this.scene, (0.03 + 0.08 * this.random()) * k, now + 0.02, { rate: 0.85 + this.random() * 0.35 });
        this.nextBird = now + (0.3 + this.random() * 1.5) / (0.4 + 0.8 * k);
      }
    }
  }

  stop(): void {
    this.scene.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
    this.bus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
    for (const node of this.running) node.stop(this.ctx.currentTime + 0.8);
    this.running = [];
  }
}

/**
 * The loudest the scene can be, measured: everything at once, at full threat, rendered faster than real time.
 * Returns the highest sample and the level of the loudest tenth of a second, in dBFS. Developer aid, used by the scenario.
 */
export async function measureLoudest(level: Level): Promise<{ peakDb: number; rmsDb: number; left: number; right: number }> {
  const ctx = new OfflineAudioContext(2, 48000 * 8, 48000);
  const sound = new Sound(ctx, level);
  sound.mood({ t: LAMP_AT + 15, threat: 1, paused: false, phase: 'night' }, 0);
  for (let i = 0; i < 10; i++) {
    const when = 0.4 + i * 0.7;
    for (const side of ['door', 'window'] as const) {
      sound.tell({ kind: 'signature', side, t: LAMP_AT + 15 }, when);
      sound.tell({ kind: 'advance', side, place: NEAREST, blink: false, t: LAMP_AT + 15 }, when);
      sound.tell({ kind: 'bold', side, place: NEAREST, t: LAMP_AT + 15 }, when);
    }
    sound.mood({ t: LAMP_AT + 15, threat: 1, paused: false, phase: 'night' }, when);
  }
  const rendered = await ctx.startRendering();
  return loudness(rendered);
}

/** One tell on its own from each side, to check that left is left and right is right. */
export async function measureSides(): Promise<Record<Side, { left: number; right: number }>> {
  const out = {} as Record<Side, { left: number; right: number }>;
  for (const side of ['door', 'window'] as const) {
    const ctx = new OfflineAudioContext(2, 48000 * 2, 48000);
    const sound = new Sound(ctx, 'standard');
    sound.tell({ kind: 'advance', side, place: 15, blink: false, t: 30 }, 0.1);
    const { left, right } = loudness(await ctx.startRendering());
    out[side] = { left, right };
  }
  return out;
}

function loudness(buffer: AudioBuffer) {
  let peak = 0;
  // The loudest tenth of a second in each ear.
  const n = Math.floor(buffer.sampleRate / 10);
  const power = [0, 1].map(c => {
    const data = buffer.getChannelData(c);
    let loudest = 0;
    for (let from = 0; from + n <= data.length; from += n >> 1) {
      let sum = 0;
      for (let i = from; i < from + n; i++) {
        peak = Math.max(peak, Math.abs(data[i]!));
        sum += data[i]! ** 2;
      }
      loudest = Math.max(loudest, sum / n);
    }
    return loudest;
  });
  const db = (v: number) => 20 * Math.log10(Math.max(1e-6, v));
  return { peakDb: db(peak), rmsDb: db(Math.sqrt((power[0]! + power[1]!) / 2)), left: db(Math.sqrt(power[0]!)), right: db(Math.sqrt(power[1]!)) };
}
